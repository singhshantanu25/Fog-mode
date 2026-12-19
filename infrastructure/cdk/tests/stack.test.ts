import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { beforeAll, describe, expect, it } from "vitest";
import { readConfig } from "../lib/config";
import { CAPACITY, FogModeStack, type FogModeConfig } from "../lib/fog-mode-stack";

const base: Record<string, unknown> = {
  notificationsMode: "disabled",
  railProvider: "railradar",
  railApiBaseUrl: "https://api.railradar.in",
  railApiKeyParameterName: "/fog-mode/railradar/api-key",
  geminiApiKeyParameterName: "/fog-mode/gemini/api-key",
  alertsTopicName: "FogModeAlerts",
  allowedOrigins: "http://localhost:3000",
  monitorShards: "4",
};

function synth(over: Record<string, unknown> = {}) {
  const app = new App();
  const config: FogModeConfig = readConfig((k) => ({ ...base, ...over })[k]);
  // Synth with a fixed, made-up account so ARNs are concrete; nothing is deployed.
  const stack = new FogModeStack(app, "FogModeTest", { env: { account: "111111111111", region: "ap-south-1" }, config });
  return Template.fromStack(stack);
}

function policiesFor(t: Template, functionName: string): unknown[] {
  const fns = t.findResources("AWS::Lambda::Function", { Properties: { FunctionName: functionName } });
  const roleRef = (Object.values(fns)[0] as { Properties: { Role: { "Fn::GetAtt": [string] } } }).Properties.Role["Fn::GetAtt"][0];
  const policies = t.findResources("AWS::IAM::Policy", { Properties: { Roles: [{ Ref: roleRef }] } });
  return Object.values(policies).flatMap((p) => (p as { Properties: { PolicyDocument: { Statement: unknown[] } } }).Properties.PolicyDocument.Statement);
}

describe("FogModeStack (notifications disabled, the default)", () => {
  let t: Template;
  beforeAll(() => {
    t = synth();
  });

  it("creates five tables with the expected keys and TTL", () => {
    t.resourceCountIs("AWS::DynamoDB::Table", 5);
    t.hasResourceProperties("AWS::DynamoDB::Table", { TableName: "FogMode-Users", KeySchema: [{ AttributeName: "userId", KeyType: "HASH" }] });
    t.hasResourceProperties("AWS::DynamoDB::Table", {
      TableName: "FogMode-Journeys",
      KeySchema: [{ AttributeName: "journeyId", KeyType: "HASH" }],
      TimeToLiveSpecification: { AttributeName: "expiresAt", Enabled: true },
      GlobalSecondaryIndexes: Match.arrayWith([
        Match.objectLike({ IndexName: "byOwner", Projection: { ProjectionType: "ALL" } }),
        Match.objectLike({
          IndexName: "dueForCheck",
          KeySchema: [
            { AttributeName: "monitorBucket", KeyType: "HASH" },
            { AttributeName: "nextCheckAt", KeyType: "RANGE" },
          ],
          Projection: { ProjectionType: "KEYS_ONLY" },
        }),
      ]),
    });
    for (const [name, pk] of [["FogMode-TrainObservations", "runKey"], ["FogMode-AlertLedger", "journeyId"], ["FogMode-StationTransfers", "stationCode"]]) {
      t.hasResourceProperties("AWS::DynamoDB::Table", {
        TableName: name,
        KeySchema: [{ AttributeName: pk, KeyType: "HASH" }, { AttributeName: "sk", KeyType: "RANGE" }],
      });
    }
  });

  it("keeps DynamoDB inside the always-free 25 read and 25 write units", () => {
    const tables = Object.values(t.findResources("AWS::DynamoDB::Table")) as {
      Properties: {
        BillingMode?: string;
        ProvisionedThroughput: { ReadCapacityUnits: number; WriteCapacityUnits: number };
        GlobalSecondaryIndexes?: { ProvisionedThroughput: { ReadCapacityUnits: number; WriteCapacityUnits: number } }[];
      };
    }[];
    let read = 0;
    let write = 0;
    for (const tb of tables) {
      expect(tb.Properties.BillingMode ?? "PROVISIONED").toBe("PROVISIONED");
      read += tb.Properties.ProvisionedThroughput.ReadCapacityUnits;
      write += tb.Properties.ProvisionedThroughput.WriteCapacityUnits;
      for (const g of tb.Properties.GlobalSecondaryIndexes ?? []) {
        read += g.ProvisionedThroughput.ReadCapacityUnits;
        write += g.ProvisionedThroughput.WriteCapacityUnits;
      }
    }
    expect(read).toBe(Object.values(CAPACITY).reduce((a, b) => a + b, 0));
    expect(read).toBeLessThanOrEqual(25);
    expect(write).toBeLessThanOrEqual(25);
    t.resourceCountIs("AWS::ApplicationAutoScaling::ScalableTarget", 0);
  });

  it("stays within the 10 free CloudWatch alarms and creates no paid secrets", () => {
    expect(Object.keys(t.findResources("AWS::CloudWatch::Alarm")).length).toBeLessThanOrEqual(10);
    t.resourceCountIs("AWS::SecretsManager::Secret", 0);
    t.resourceCountIs("AWS::SSM::Parameter", 0);
  });

  it("runs six arm64 Node 22 functions", () => {
    t.resourceCountIs("AWS::Lambda::Function", 6);
    const fns = Object.values(t.findResources("AWS::Lambda::Function")) as { Properties: { Runtime: string; Architectures: string[] } }[];
    for (const f of fns) {
      expect(f.Properties.Runtime).toBe("nodejs22.x");
      expect(f.Properties.Architectures).toEqual(["arm64"]);
    }
  });

  it("does not create an SNS topic or a subscription", () => {
    t.resourceCountIs("AWS::SNS::Topic", 0);
    t.resourceCountIs("AWS::SNS::Subscription", 0);
    t.hasResourceProperties("AWS::Lambda::Function", {
      FunctionName: "fog-mode-send-notification",
      Environment: { Variables: Match.objectLike({ NOTIFICATIONS_MODE: "disabled", ALERTS_TOPIC_ARN: Match.absent() }) },
    });
    expect(JSON.stringify(policiesFor(t, "fog-mode-send-notification"))).not.toContain("sns:Publish");
  });

  it("never deploys the mock rail provider", () => {
    t.hasResourceProperties("AWS::Lambda::Function", {
      FunctionName: "fog-mode-fetch-train-status",
      Environment: { Variables: Match.objectLike({ RAIL_PROVIDER: "railradar", RAIL_API_BASE_URL: "https://api.railradar.in" }) },
    });
    expect(() => synth({ railProvider: "mock" })).toThrow(/railradar/);
  });

  it("routes each event type to one worker on the custom bus", () => {
    t.hasResourceProperties("AWS::Events::EventBus", { Name: "FogModeEventBus" });
    t.hasResourceProperties("AWS::Events::Rule", {
      EventPattern: { source: [{ prefix: "fog-mode." }], "detail-type": ["TrainStatusCheckRequested"] },
    });
    t.hasResourceProperties("AWS::Events::Rule", {
      EventPattern: { "detail-type": ["JourneyCreated", "JourneyUpdated", "TrainStatusUpdated", "TrainStatusUnavailable"] },
    });
    t.hasResourceProperties("AWS::Events::Rule", { EventPattern: { "detail-type": ["NotificationRequested", "TestNotificationRequested"] } });
  });

  it("schedules the dispatcher every 2 minutes", () => {
    t.hasResourceProperties("AWS::Scheduler::Schedule", { ScheduleExpression: "rate(2 minutes)", State: "ENABLED" });
  });

  it("exposes exactly the documented routes, throttled, with CORS limited to listed origins", () => {
    const routes = Object.values(t.findResources("AWS::ApiGatewayV2::Route")).map((r) => (r as { Properties: { RouteKey: string } }).Properties.RouteKey).sort();
    expect(routes).toEqual([
      "DELETE /journeys/{journeyId}",
      "GET /connections",
      "GET /journeys",
      "GET /journeys/{journeyId}",
      "GET /journeys/{journeyId}/alerts",
      "GET /journeys/{journeyId}/alternatives",
      "GET /journeys/{journeyId}/history",
      "GET /journeys/{journeyId}/risk",
      "GET /me",
      "GET /trains/{trainNumber}",
      "POST /ai/chat",
      "POST /alerts/read",
      "POST /journeys",
      "POST /journeys/{journeyId}/alternatives",
      "POST /journeys/{journeyId}/refresh",
      "POST /me/email-alerts",
      "POST /me/email-alerts/test",
      "PUT /journeys/{journeyId}",
      "PUT /me/preferences",
      "DELETE /me/email-alerts",
    ].sort());
    t.hasResourceProperties("AWS::ApiGatewayV2::Stage", {
      StageName: "$default",
      DefaultRouteSettings: { ThrottlingRateLimit: 10, ThrottlingBurstLimit: 20 },
    });
    t.hasResourceProperties("AWS::ApiGatewayV2::Api", { CorsConfiguration: Match.objectLike({ AllowOrigins: ["http://localhost:3000"] }) });
    expect(() => synth({ allowedOrigins: "*" })).toThrow(/real origins/);
    expect(() => synth({ railApiKeyParameterName: "fog-mode/x" })).toThrow(/start with/);
  });

  it("gives each function only the access its code uses", () => {
    const fetch = JSON.stringify(policiesFor(t, "fog-mode-fetch-train-status"));
    expect(fetch).toContain("parameter/fog-mode/railradar/api-key");
    expect(fetch).not.toContain("secretsmanager");
    expect(fetch).not.toContain("gemini");
    expect(fetch).not.toMatch(/Journeys|AlertLedger/);

    const ai = JSON.stringify(policiesFor(t, "fog-mode-ai-chat"));
    expect(ai).toContain("parameter/fog-mode/gemini/api-key");
    expect(ai).not.toContain("railradar");
    expect(ai).not.toContain("dynamodb:PutItem");
    expect(ai).not.toContain("events:PutEvents");

    const dispatch = JSON.stringify(policiesFor(t, "fog-mode-dispatch"));
    // The dispatcher reads the train-run registry and quota state (TrainObservations), never keys or alerts.
    expect(dispatch).not.toMatch(/ssm:|AlertLedger/);
    expect(dispatch).toMatch(/TrainObservations/);

    for (const f of ["fog-mode-api", "fog-mode-dispatch", "fog-mode-fetch-train-status", "fog-mode-evaluate-connection", "fog-mode-send-notification", "fog-mode-ai-chat"]) {
      const all = JSON.stringify(policiesFor(t, f));
      expect(all).not.toContain('"Action":"*"');
      expect(all).not.toContain("dynamodb:Scan\",\"dynamodb:*");
    }
  });

  it("keeps secrets out of function environments", () => {
    const fns = Object.values(t.findResources("AWS::Lambda::Function")) as { Properties: { Environment: { Variables: Record<string, unknown> } } }[];
    for (const f of fns) {
      for (const k of Object.keys(f.Properties.Environment.Variables)) expect(k).not.toMatch(/KEY$|TOKEN|PASSWORD/);
    }
  });

  it("sends failed async work to a dead-letter queue and alarms on it", () => {
    t.resourceCountIs("AWS::SQS::Queue", 1);
    t.hasResourceProperties("AWS::CloudWatch::Alarm", { AlarmName: "fog-mode-dead-letters" });
    t.resourceCountIs("AWS::Lambda::EventInvokeConfig", 4);
    t.hasResourceProperties("AWS::Events::Rule", {
      Targets: [Match.objectLike({ DeadLetterConfig: Match.objectLike({ Arn: Match.anyValue() }), RetryPolicy: Match.objectLike({ MaximumRetryAttempts: 4 }) })],
    });
  });

  it("keeps illustrative station layouts off and adds no engine overrides by default", () => {
    const fns = Object.values(t.findResources("AWS::Lambda::Function")) as { Properties: { Environment: { Variables: Record<string, unknown> } } }[];
    for (const f of fns) {
      expect(f.Properties.Environment.Variables.ALLOW_ILLUSTRATIVE_LAYOUTS).toBe("false");
      expect(f.Properties.Environment.Variables.ENGINE_CONFIG_OVERRIDES).toBeUndefined();
    }
  });

  it("passes checked engine overrides through when given", () => {
    const o = synth({ engineConfigOverrides: '{"risk":{"clearMinBuffer":20}}' });
    o.hasResourceProperties("AWS::Lambda::Function", {
      FunctionName: "fog-mode-evaluate-connection",
      Environment: { Variables: Match.objectLike({ ENGINE_CONFIG_OVERRIDES: '{"risk":{"clearMinBuffer":20}}' }) },
    });
  });

  it("leaves the Gemini model unset until one is chosen", () => {
    t.hasResourceProperties("AWS::Lambda::Function", {
      FunctionName: "fog-mode-ai-chat",
      Environment: { Variables: Match.objectLike({ GEMINI_MODEL: Match.absent() }) },
    });
  });
});

describe("FogModeStack with SNS email turned on", () => {
  it("creates one per-user alerts topic, with no subscriptions of its own, and limits who may touch it", () => {
    const t = synth({ notificationsMode: "sns", geminiModel: "a-model-id" });
    t.resourceCountIs("AWS::SNS::Topic", 1);
    t.hasResourceProperties("AWS::SNS::Topic", { TopicName: "FogMode-UserAlerts", DisplayName: "Fog Mode" });
    // Subscriptions are made per user at runtime, each with its own filter.
    t.resourceCountIs("AWS::SNS::Subscription", 0);
    t.hasResourceProperties("AWS::Lambda::Function", {
      FunctionName: "fog-mode-send-notification",
      Environment: { Variables: Match.objectLike({ NOTIFICATIONS_MODE: "sns", ALERTS_TOPIC_ARN: Match.anyValue(), USERS_TABLE: Match.anyValue() }) },
    });
    const notify = JSON.stringify(policiesFor(t, "fog-mode-send-notification"));
    expect(notify).toContain("sns:Publish");
    expect(notify).toContain("sns:GetSubscriptionAttributes");
    expect(notify).not.toContain("sns:Subscribe");
    const api = JSON.stringify(policiesFor(t, "fog-mode-api"));
    expect(api).toContain("sns:Subscribe");
    expect(api).toContain("sns:Unsubscribe");
    expect(api).not.toContain("sns:Publish");
    // IAM checks these subscription actions against the topic ARN itself, so
    // a grant on "<topic>:*" alone is denied (seen live on 19 Dec).
    const subscriptionStatements = (fn: string) =>
      (policiesFor(t, fn) as { Action: string | string[]; Resource: unknown }[]).filter((st) =>
        ([] as string[]).concat(st.Action).includes("sns:GetSubscriptionAttributes"),
      );
    for (const fn of ["fog-mode-api", "fog-mode-send-notification"]) {
      const statements = subscriptionStatements(fn);
      expect(statements).toHaveLength(1);
      // The topic ARN itself (a Ref) and every subscription under it ("<topic>:*").
      const resources = statements[0]!.Resource as unknown[];
      expect(resources).toHaveLength(2);
      expect(resources[0]).toEqual({ Ref: expect.stringMatching(/UserAlerts/) });
      expect(JSON.stringify(resources[1])).toContain(":*");
    }
    for (const f of ["fog-mode-evaluate-connection", "fog-mode-ai-chat", "fog-mode-dispatch", "fog-mode-fetch-train-status"]) {
      expect(JSON.stringify(policiesFor(t, f))).not.toMatch(/sns:/);
    }
    t.hasResourceProperties("AWS::Lambda::Function", {
      FunctionName: "fog-mode-ai-chat",
      Environment: { Variables: Match.objectLike({ GEMINI_MODEL: "a-model-id" }) },
    });
  });

  it("protects every route with a Cognito JWT check for the web client", () => {
    const t = synth();
    t.hasResourceProperties("AWS::ApiGatewayV2::Authorizer", {
      AuthorizerType: "JWT",
      IdentitySource: ["$request.header.Authorization"],
      JwtConfiguration: Match.objectLike({ Audience: [Match.anyValue()] }),
    });
    for (const r of Object.values(t.findResources("AWS::ApiGatewayV2::Route"))) {
      expect((r as { Properties: { AuthorizationType: string } }).Properties.AuthorizationType).toBe("JWT");
    }
    t.hasResourceProperties("AWS::ApiGatewayV2::Api", { CorsConfiguration: Match.objectLike({ AllowHeaders: ["content-type", "authorization"] }) });
  });

  it("sets up a free Cognito pool: email sign-in, email codes, no SMS", () => {
    const t = synth();
    t.hasResourceProperties("AWS::Cognito::UserPool", {
      UserPoolTier: "LITE",
      UsernameAttributes: ["email"],
      AutoVerifiedAttributes: ["email"],
      MfaConfiguration: "OFF",
      EmailConfiguration: { EmailSendingAccount: "COGNITO_DEFAULT" },
      UserAttributeUpdateSettings: { AttributesRequireVerificationBeforeUpdate: ["email"] },
      DeletionProtection: "ACTIVE",
    });
    const pool = JSON.stringify(t.findResources("AWS::Cognito::UserPool"));
    expect(pool).not.toContain("SmsConfiguration");
    t.resourceCountIs("AWS::IAM::Role", Object.keys(t.findResources("AWS::Lambda::Function")).length + 1);
    t.hasResourceProperties("AWS::Cognito::UserPoolClient", {
      GenerateSecret: false,
      ExplicitAuthFlows: Match.arrayWith(["ALLOW_USER_PASSWORD_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]),
      PreventUserExistenceErrors: "ENABLED",
      EnableTokenRevocation: true,
    });
  });
});

describe("v17 quota-aware monitoring adds no billable resources", () => {
  it("keeps five tables, one queue, one schedule, and passes polling overrides through", () => {
    const t = synth({ railPollingPolicy: '{"firstTrain":{"near":10}}' });
    t.resourceCountIs("AWS::DynamoDB::Table", 5);
    t.resourceCountIs("AWS::SQS::Queue", 1);
    t.resourceCountIs("AWS::Scheduler::Schedule", 1);
    t.hasResourceProperties("AWS::Lambda::Function", {
      FunctionName: "fog-mode-dispatch",
      Environment: { Variables: Match.objectLike({ RAIL_POLLING_POLICY: '{"firstTrain":{"near":10}}' }) },
    });
    expect(() => synth({ railPollingPolicy: "{not json" })).toThrow(/railPollingPolicy must be JSON/);
  });
});
