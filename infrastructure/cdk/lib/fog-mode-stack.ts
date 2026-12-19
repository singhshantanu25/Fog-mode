import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  Annotations,
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
} from "aws-cdk-lib";
import { CorsHttpMethod, HttpApi, HttpMethod, HttpStage } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpJwtAuthorizer } from "aws-cdk-lib/aws-apigatewayv2-authorizers";
import {
  AccountRecovery,
  ClientAttributes,
  FeaturePlan,
  Mfa,
  UserPool,
  UserPoolEmail,
  VerificationEmailStyle,
} from "aws-cdk-lib/aws-cognito";
import { PolicyStatement } from "aws-cdk-lib/aws-iam";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import { Alarm, ComparisonOperator, TreatMissingData } from "aws-cdk-lib/aws-cloudwatch";
import { AttributeType, BillingMode, ProjectionType, Table } from "aws-cdk-lib/aws-dynamodb";
import { EventBus, Match, Rule } from "aws-cdk-lib/aws-events";
import { LambdaFunction } from "aws-cdk-lib/aws-events-targets";
import { Architecture, Runtime } from "aws-cdk-lib/aws-lambda";
import { NodejsFunction, OutputFormat } from "aws-cdk-lib/aws-lambda-nodejs";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import { Schedule, ScheduleExpression } from "aws-cdk-lib/aws-scheduler";
import { LambdaInvoke } from "aws-cdk-lib/aws-scheduler-targets";
import { Topic } from "aws-cdk-lib/aws-sns";
import { StringParameter } from "aws-cdk-lib/aws-ssm";
import { Queue, QueueEncryption } from "aws-cdk-lib/aws-sqs";
import type { Construct } from "constructs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");
const handlerDir = path.join(repoRoot, "apps/backend/src/handlers");

export interface FogModeConfig {
  /** JSON threshold overrides for the risk and alert engine (ENGINE_CONFIG_OVERRIDES). */
  engineConfigOverrides?: string;
  /**
   * Use the bundled illustrative station layouts for live journeys. Off by
   * default: their walking times are invented, so live journeys use only
   * surveyed layouts from the StationTransfers table, or the conservative default.
   */
  allowIllustrativeLayouts: boolean;
  /**
   * "disabled" never publishes. "sns" creates the per-user alerts topic and
   * lets signed-in users subscribe their verified email to it (each
   * subscription filtered to that user's own messages).
   */
  notificationsMode: "disabled" | "sns";
  /** "railradar" for live data. "mock" exists only for local tests and is refused here. */
  railProvider: "railradar";
  railApiBaseUrl: string;
  /**
   * SecureString parameters she creates by hand in Parameter Store (free, unlike
   * Secrets Manager). The stack only references them by name.
   */
  railApiKeyParameterName: string;
  geminiApiKeyParameterName: string;
  /** Gemini model id. Left unset until she picks one; the assistant then answers 502 "not configured". */
  geminiModel?: string;
  /**
   * Name of the old hand-made topic from before sign-in. No longer used:
   * a shared topic without per-user filters would send everyone's alerts to
   * every subscriber. Kept so older cdk.json files still parse.
   */
  alertsTopicName: string;
  /** Topic the stack creates for per-user alerts (notificationsMode "sns"). */
  userAlertsTopicName: string;
  allowedOrigins: string[];
  monitorShards: number;
  /** Optional JSON overrides for the adaptive RailRadar polling policy (RAIL_POLLING_POLICY). */
  railPollingPolicy?: string;
}

export interface FogModeStackProps extends StackProps {
  config: FogModeConfig;
}

/** Event types each worker listens for. Producers set source "fog-mode.<service>". */
/** Read and write units per table and index; the totals must stay at or under 25 each. */
export const CAPACITY = {
  journeys: 3,
  journeysByOwner: 2,
  journeysDueForCheck: 3,
  observations: 4,
  alerts: 3,
  transfers: 1,
  users: 2,
} as const;

const ROUTES = {
  "fetch-train-status": ["TrainStatusCheckRequested"],
  "evaluate-connection": ["JourneyCreated", "JourneyUpdated", "TrainStatusUpdated", "TrainStatusUnavailable"],
  "send-notification": ["NotificationRequested", "TestNotificationRequested"],
} as const;

export class FogModeStack extends Stack {
  readonly api: HttpApi;

  constructor(scope: Construct, id: string, props: FogModeStackProps) {
    super(scope, id, props);
    const cfg = props.config;

    // ---------------------------------------------------------------- data
    // Provisioned capacity kept inside DynamoDB's always-free 25 read and 25
    // write units per region (18 of each are used here, see CAPACITY), so the
    // tables cost nothing. No auto scaling: it would add CloudWatch alarms.
    // Every routine read is a key lookup or an index query.
    const journeys = new Table(this, "Journeys", {
      tableName: "FogMode-Journeys",
      partitionKey: { name: "journeyId", type: AttributeType.STRING },
      billingMode: BillingMode.PROVISIONED,
      readCapacity: CAPACITY.journeys,
      writeCapacity: CAPACITY.journeys,
      timeToLiveAttribute: "expiresAt",
      removalPolicy: RemovalPolicy.DESTROY,
    });
    journeys.addGlobalSecondaryIndex({
      indexName: "byOwner",
      partitionKey: { name: "ownerId", type: AttributeType.STRING },
      sortKey: { name: "createdAt", type: AttributeType.STRING },
      projectionType: ProjectionType.ALL,
      readCapacity: CAPACITY.journeysByOwner,
      writeCapacity: CAPACITY.journeysByOwner,
    });
    // Sparse: only journeys being monitored carry monitorBucket, so the
    // dispatcher's query never touches finished or cancelled journeys.
    journeys.addGlobalSecondaryIndex({
      indexName: "dueForCheck",
      partitionKey: { name: "monitorBucket", type: AttributeType.STRING },
      sortKey: { name: "nextCheckAt", type: AttributeType.STRING },
      projectionType: ProjectionType.KEYS_ONLY,
      readCapacity: CAPACITY.journeysDueForCheck,
      writeCapacity: CAPACITY.journeysDueForCheck,
    });

    const observations = new Table(this, "TrainObservations", {
      tableName: "FogMode-TrainObservations",
      partitionKey: { name: "runKey", type: AttributeType.STRING },
      sortKey: { name: "sk", type: AttributeType.STRING },
      billingMode: BillingMode.PROVISIONED,
      readCapacity: CAPACITY.observations,
      writeCapacity: CAPACITY.observations,
      timeToLiveAttribute: "expiresAt",
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const alerts = new Table(this, "AlertLedger", {
      tableName: "FogMode-AlertLedger",
      partitionKey: { name: "journeyId", type: AttributeType.STRING },
      sortKey: { name: "sk", type: AttributeType.STRING },
      billingMode: BillingMode.PROVISIONED,
      readCapacity: CAPACITY.alerts,
      writeCapacity: CAPACITY.alerts,
      timeToLiveAttribute: "expiresAt",
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const transfers = new Table(this, "StationTransfers", {
      tableName: "FogMode-StationTransfers",
      partitionKey: { name: "stationCode", type: AttributeType.STRING },
      sortKey: { name: "sk", type: AttributeType.STRING },
      billingMode: BillingMode.PROVISIONED,
      readCapacity: CAPACITY.transfers,
      writeCapacity: CAPACITY.transfers,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // Notification preferences and the SNS subscription per signed-in user.
    // Email and phone stay in Cognito; see apps/backend/src/repositories/users.ts.
    const users = new Table(this, "Users", {
      tableName: "FogMode-Users",
      partitionKey: { name: "userId", type: AttributeType.STRING },
      billingMode: BillingMode.PROVISIONED,
      readCapacity: CAPACITY.users,
      writeCapacity: CAPACITY.users,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    // ------------------------------------------------------------- sign-in
    // Cognito Lite: 10,000 monthly active users free, with no end date.
    // Verification and reset codes go out with Cognito's own email sender
    // (50 a day, no SES set-up). No SMS: phone numbers are stored but not
    // verified, because SMS costs money and India needs DLT registration.
    const userPool = new UserPool(this, "UserPool", {
      userPoolName: "fog-mode-users",
      featurePlan: FeaturePlan.LITE,
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      signInCaseSensitive: false,
      autoVerify: { email: true },
      // An email change only takes effect once the new address is verified.
      keepOriginal: { email: true },
      standardAttributes: {
        fullname: { required: true, mutable: true },
        email: { required: true, mutable: true },
        phoneNumber: { required: false, mutable: true },
      },
      passwordPolicy: { minLength: 8, requireLowercase: true, requireUppercase: true, requireDigits: true, requireSymbols: false, tempPasswordValidity: Duration.days(3) },
      accountRecovery: AccountRecovery.EMAIL_ONLY,
      email: UserPoolEmail.withCognito(),
      userVerification: {
        emailStyle: VerificationEmailStyle.CODE,
        emailSubject: "Your Fog Mode verification code",
        emailBody: "Your Fog Mode verification code is {####}. Enter it on the Fog Mode verification page. If you didn't sign up, ignore this email.",
      },
      mfa: Mfa.OFF,
      enableSmsRole: false,
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    const webClient = userPool.addClient("WebClient", {
      userPoolClientName: "fog-mode-web",
      generateSecret: false,
      authFlows: { userPassword: true },
      // "Email or password is wrong" either way, so sign-in can't reveal who has an account.
      preventUserExistenceErrors: true,
      disableOAuth: true,
      enableTokenRevocation: true,
      idTokenValidity: Duration.hours(1),
      accessTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.days(30),
      readAttributes: new ClientAttributes().withStandardAttributes({ email: true, emailVerified: true, fullname: true, phoneNumber: true, phoneNumberVerified: true }),
      writeAttributes: new ClientAttributes().withStandardAttributes({ email: true, fullname: true, phoneNumber: true }),
    });

    // -------------------------------------------------- events and secrets
    const bus = new EventBus(this, "Bus", { eventBusName: "FogModeEventBus" });

    const dlq = new Queue(this, "DeadLetters", {
      queueName: "FogMode-DeadLetters",
      retentionPeriod: Duration.days(14),
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
    });

    const railKey = StringParameter.fromSecureStringParameterAttributes(this, "RailKey", { parameterName: cfg.railApiKeyParameterName });
    const geminiKey = StringParameter.fromSecureStringParameterAttributes(this, "GeminiKey", { parameterName: cfg.geminiApiKeyParameterName });
    // One topic; every subscription carries a filter policy for its own
    // user, and every message a userId attribute, so SNS delivers each alert
    // to its owner's confirmed address only.
    const topic =
      cfg.notificationsMode === "sns"
        ? new Topic(this, "UserAlerts", { topicName: cfg.userAlertsTopicName, displayName: "Fog Mode", enforceSSL: true })
        : undefined;
    // IAM checks GetSubscriptionAttributes and Unsubscribe against the TOPIC
    // ARN (the only SNS resource type), not the subscription ARN, so both forms
    // are granted. The ":*" form alone was denied in the live account.
    const subscriptionArns = topic ? [topic.topicArn, `${topic.topicArn}:*`] : undefined;

    const baseEnv: Record<string, string> = {
      JOURNEYS_TABLE: journeys.tableName,
      OBSERVATIONS_TABLE: observations.tableName,
      ALERTS_TABLE: alerts.tableName,
      TRANSFERS_TABLE: transfers.tableName,
      USERS_TABLE: users.tableName,
      EVENT_BUS_NAME: bus.eventBusName,
      OWNER_ID: "public",
      MONITOR_SHARDS: String(cfg.monitorShards),
      LOG_LEVEL: "info",
      NODE_OPTIONS: "--enable-source-maps",
      ALLOW_ILLUSTRATIVE_LAYOUTS: String(cfg.allowIllustrativeLayouts),
      ...(cfg.engineConfigOverrides ? { ENGINE_CONFIG_OVERRIDES: cfg.engineConfigOverrides } : {}),
      ...(cfg.railPollingPolicy ? { RAIL_POLLING_POLICY: cfg.railPollingPolicy } : {}),
    };

    const fn = (name: string, file: string, opts: { timeout: number; env?: Record<string, string>; async?: boolean }) => {
      const logGroup = new LogGroup(this, `${name}Logs`, {
        logGroupName: `/aws/lambda/fog-mode-${file}`,
        retention: RetentionDays.TWO_WEEKS,
        removalPolicy: RemovalPolicy.DESTROY,
      });
      const f = new NodejsFunction(this, name, {
        functionName: `fog-mode-${file}`,
        entry: path.join(handlerDir, `${file}.ts`),
        handler: "handler",
        runtime: Runtime.NODEJS_22_X,
        architecture: Architecture.ARM_64,
        memorySize: 256,
        timeout: Duration.seconds(opts.timeout),
        logGroup,
        environment: { ...baseEnv, ...opts.env },
        projectRoot: repoRoot,
        depsLockFilePath: path.join(repoRoot, "package-lock.json"),
        bundling: {
          format: OutputFormat.CJS,
          target: "node22",
          minify: true,
          sourceMap: true,
          // Bundle the AWS SDK too, so the deployed code runs the exact versions the tests ran.
          externalModules: [],
        },
        ...(opts.async ? { deadLetterQueue: dlq, retryAttempts: 2, maxEventAge: Duration.hours(1) } : {}),
      });
      new Alarm(this, `${name}Errors`, {
        alarmName: `fog-mode-${file}-errors`,
        metric: f.metricErrors({ period: Duration.minutes(5) }),
        threshold: 1,
        evaluationPeriods: 1,
        comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: TreatMissingData.NOT_BREACHING,
      });
      return f;
    };

    // ------------------------------------------------------------ functions
    const railEnv = {
      RAIL_PROVIDER: cfg.railProvider,
      RAIL_API_BASE_URL: cfg.railApiBaseUrl,
      RAIL_API_KEY_PARAMETER: cfg.railApiKeyParameterName,
    };
    // Polling policy overrides are read by everything that plans polls or shows the next check.
    // The journey API looks up timetables (train identification, station
    // suggestions, checks on save), so it reads the RailRadar key too.
    const snsEnv = { NOTIFICATIONS_MODE: cfg.notificationsMode, ...(topic ? { ALERTS_TOPIC_ARN: topic.topicArn } : {}) };
    // 29 s: a passenger's "Find alternatives" can make up to 4 RailRadar calls;
    // API Gateway's own limit is 30 s.
    const journeyApi = fn("JourneyApi", "api", { timeout: 29, env: { ...railEnv, ...snsEnv } });
    const assistant = fn("AiAssistant", "ai-chat", {
      timeout: 30,
      env: {
        GEMINI_API_KEY_PARAMETER: cfg.geminiApiKeyParameterName,
        ...(cfg.geminiModel ? { GEMINI_MODEL: cfg.geminiModel } : {}),
      },
    });
    const dispatcher = fn("Dispatcher", "dispatch", { timeout: 60, async: true });
    const fetchStatus = fn("FetchTrainStatus", "fetch-train-status", {
      timeout: 20,
      async: true,
      env: railEnv,
    });
    // Connection recovery runs here when an evaluation leaves a connection at
    // risk, so it reads the RailRadar key (route search and live checks).
    const evaluate = fn("EvaluateConnection", "evaluate-connection", { timeout: 45, async: true, env: railEnv });
    const notify = fn("SendNotification", "send-notification", {
      timeout: 15,
      async: true,
      env: snsEnv,
    });

    // -------------------------------------------- least-privilege grants
    // Each function gets only the tables and actions its code calls.
    journeys.grantReadWriteData(journeyApi);
    alerts.grantReadWriteData(journeyApi);
    // Read/write: the timetable cache and the provider call tally live in this table.
    observations.grantReadWriteData(journeyApi);
    railKey.grantRead(journeyApi);
    transfers.grantReadData(journeyApi);
    bus.grantPutEventsTo(journeyApi);
    users.grantReadWriteData(journeyApi);
    if (topic && subscriptionArns) {
      // Subscribe a signed-in user's verified email (with their filter), read
      // its confirmation state, and unsubscribe it. Nothing else on SNS.
      journeyApi.addToRolePolicy(new PolicyStatement({ actions: ["sns:Subscribe"], resources: [topic.topicArn] }));
      journeyApi.addToRolePolicy(new PolicyStatement({ actions: ["sns:GetSubscriptionAttributes", "sns:Unsubscribe"], resources: subscriptionArns }));
    }

    journeys.grantReadData(assistant);
    observations.grantReadData(assistant);
    transfers.grantReadData(assistant);
    geminiKey.grantRead(assistant);

    journeys.grantReadWriteData(dispatcher);
    // The train-run registry and the quota state live in the observations table.
    observations.grantReadWriteData(dispatcher);
    bus.grantPutEventsTo(dispatcher);

    observations.grantReadWriteData(fetchStatus);
    railKey.grantRead(fetchStatus);
    bus.grantPutEventsTo(fetchStatus);

    journeys.grantReadWriteData(evaluate);
    alerts.grantReadWriteData(evaluate);
    // Reads observations and the shared train-run state; deletes a finished journey's run watchers.
    observations.grantReadWriteData(evaluate);
    transfers.grantReadData(evaluate);
    railKey.grantRead(evaluate);
    bus.grantPutEventsTo(evaluate);

    journeys.grantReadData(notify);
    alerts.grantReadWriteData(notify);
    bus.grantPutEventsTo(notify);
    users.grantReadWriteData(notify);
    topic?.grantPublish(notify);
    if (subscriptionArns) {
      notify.addToRolePolicy(new PolicyStatement({ actions: ["sns:GetSubscriptionAttributes"], resources: subscriptionArns }));
    }

    // --------------------------------------------------------- event rules
    const targets = { "fetch-train-status": fetchStatus, "evaluate-connection": evaluate, "send-notification": notify };
    for (const [file, types] of Object.entries(ROUTES) as [keyof typeof ROUTES, readonly string[]][]) {
      new Rule(this, `Route-${file}`, {
        ruleName: `fog-mode-${file}`,
        eventBus: bus,
        eventPattern: { source: Match.prefix("fog-mode."), detailType: [...types] },
        targets: [
          new LambdaFunction(targets[file], { deadLetterQueue: dlq, retryAttempts: 4, maxEventAge: Duration.hours(1) }),
        ],
      });
    }

    // Every 2 minutes the dispatcher queries only the journeys that are due.
    new Schedule(this, "DispatchSchedule", {
      scheduleName: "fog-mode-dispatch",
      description: "Starts a monitoring pass over journeys whose next check is due",
      schedule: ScheduleExpression.rate(Duration.minutes(2)),
      target: new LambdaInvoke(dispatcher, { retryAttempts: 0, deadLetterQueue: dlq }),
    });

    new Alarm(this, "DeadLetterAlarm", {
      alarmName: "fog-mode-dead-letters",
      metric: dlq.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5) }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    });

    // ------------------------------------------------------------- HTTP API
    // Every route needs a valid Cognito ID token for this app's client:
    // API Gateway checks its signature, issuer, audience and expiry before
    // any Lambda runs, and passes the verified claims to it. CORS preflight
    // (OPTIONS) is answered by API Gateway itself.
    const authorizer = new HttpJwtAuthorizer("CognitoAuthorizer", `https://cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}`, {
      authorizerName: "fog-mode-cognito",
      jwtAudience: [webClient.userPoolClientId],
      identitySource: ["$request.header.Authorization"],
    });
    this.api = new HttpApi(this, "Api", {
      apiName: "fog-mode-api",
      createDefaultStage: false,
      defaultAuthorizer: authorizer,
      corsPreflight: {
        allowOrigins: cfg.allowedOrigins,
        allowMethods: [CorsHttpMethod.GET, CorsHttpMethod.POST, CorsHttpMethod.PUT, CorsHttpMethod.DELETE],
        allowHeaders: ["content-type", "authorization"],
        maxAge: Duration.hours(1),
      },
    });
    new HttpStage(this, "DefaultStage", {
      httpApi: this.api,
      stageName: "$default",
      autoDeploy: true,
      throttle: { rateLimit: 10, burstLimit: 20 },
    });

    const journeyIntegration = new HttpLambdaIntegration("JourneyIntegration", journeyApi);
    const route = (method: HttpMethod, p: string, integration = journeyIntegration) =>
      this.api.addRoutes({ path: p, methods: [method], integration });
    route(HttpMethod.POST, "/journeys");
    route(HttpMethod.GET, "/journeys");
    route(HttpMethod.GET, "/journeys/{journeyId}");
    route(HttpMethod.PUT, "/journeys/{journeyId}");
    route(HttpMethod.DELETE, "/journeys/{journeyId}");
    route(HttpMethod.GET, "/journeys/{journeyId}/risk");
    route(HttpMethod.POST, "/journeys/{journeyId}/refresh");
    route(HttpMethod.GET, "/journeys/{journeyId}/alerts");
    route(HttpMethod.GET, "/journeys/{journeyId}/history");
    route(HttpMethod.GET, "/journeys/{journeyId}/alternatives");
    route(HttpMethod.POST, "/journeys/{journeyId}/alternatives");
    route(HttpMethod.POST, "/alerts/read");
    route(HttpMethod.GET, "/trains/{trainNumber}");
    route(HttpMethod.GET, "/connections");
    route(HttpMethod.GET, "/me");
    route(HttpMethod.PUT, "/me/preferences");
    route(HttpMethod.POST, "/me/email-alerts");
    route(HttpMethod.DELETE, "/me/email-alerts");
    route(HttpMethod.POST, "/me/email-alerts/test");
    route(HttpMethod.POST, "/ai/chat", new HttpLambdaIntegration("AssistantIntegration", assistant));

    // ---------------------------------------------------------------- notes
    if (!cfg.geminiModel) {
      Annotations.of(assistant).addWarningV2(
        "fog-mode:gemini-model",
        "No geminiModel context set: the assistant route will answer 502 until a model id is chosen.",
      );
    }
    if (cfg.notificationsMode === "disabled") {
      Annotations.of(notify).addInfo("Notifications are disabled: alerts are stored with deliveryStatus DISABLED and nothing is published.");
    }
    if (topic) new CfnOutput(this, "UserAlertsTopicArn", { value: topic.topicArn });

    new CfnOutput(this, "ApiUrl", { value: this.api.apiEndpoint, description: "Set NEXT_PUBLIC_API_BASE_URL to this" });
    new CfnOutput(this, "UserPoolId", { value: userPool.userPoolId, description: "Set NEXT_PUBLIC_COGNITO_USER_POOL_ID to this" });
    new CfnOutput(this, "UserPoolClientId", { value: webClient.userPoolClientId, description: "Set NEXT_PUBLIC_COGNITO_CLIENT_ID to this" });
    new CfnOutput(this, "EventBusName", { value: bus.eventBusName });
    new CfnOutput(this, "DeadLetterQueueUrl", { value: dlq.queueUrl });
  }
}
