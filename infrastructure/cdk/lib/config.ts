import type { FogModeConfig } from "./fog-mode-stack";

type Ctx = (key: string) => unknown;

function parameterName(name: string): string {
  if (!/^\/[A-Za-z0-9_.\-\/]+$/.test(name)) throw new Error(`Parameter names must start with "/", got "${name}"`);
  return name;
}

/** Reads stack settings from CDK context (cdk.json or `-c key=value`), and refuses unsafe values. */
export function readConfig(ctx: Ctx): FogModeConfig {
  const str = (key: string, fallback?: string): string => {
    const v = ctx(key);
    if (v === undefined || v === null || v === "") {
      if (fallback !== undefined) return fallback;
      throw new Error(`Missing CDK context "${key}". Set it in cdk.json or pass -c ${key}=...`);
    }
    return String(v);
  };

  const notificationsMode = str("notificationsMode", "disabled");
  if (notificationsMode !== "disabled" && notificationsMode !== "sns") {
    throw new Error(`notificationsMode must be "disabled" or "sns", got "${notificationsMode}"`);
  }
  const railProvider = str("railProvider", "railradar");
  if (railProvider !== "railradar") {
    // The mock provider exists for local tests only and is never deployed.
    throw new Error(`railProvider must be "railradar" in a deployed stack, got "${railProvider}"`);
  }
  const railApiBaseUrl = str("railApiBaseUrl");
  if (!/^https:\/\//.test(railApiBaseUrl)) throw new Error("railApiBaseUrl must be an https URL");

  const shards = Number(str("monitorShards", "4"));
  if (!Number.isInteger(shards) || shards < 1 || shards > 32) throw new Error("monitorShards must be 1-32");

  const origins = str("allowedOrigins")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  if (origins.includes("*")) throw new Error('allowedOrigins must list real origins, not "*"');

  const geminiModel = ctx("geminiModel");
  // Optional engine threshold overrides, as JSON. The Lambdas validate the
  // values at start-up; here we only refuse text that isn't JSON at all.
  const overridesRaw = ctx("engineConfigOverrides");
  const engineConfigOverrides =
    overridesRaw === undefined || overridesRaw === null || overridesRaw === ""
      ? undefined
      : typeof overridesRaw === "string" ? overridesRaw : JSON.stringify(overridesRaw);
  if (engineConfigOverrides) {
    try {
      JSON.parse(engineConfigOverrides);
    } catch {
      throw new Error("engineConfigOverrides must be JSON");
    }
  }
  const allowIllustrativeLayouts = String(ctx("allowIllustrativeLayouts") ?? "false") === "true";
  // Optional adaptive polling overrides (JSON), validated by the Lambdas at start-up.
  const pollingRaw = ctx("railPollingPolicy");
  const railPollingPolicy =
    pollingRaw === undefined || pollingRaw === null || pollingRaw === "" ? undefined : typeof pollingRaw === "string" ? pollingRaw : JSON.stringify(pollingRaw);
  if (railPollingPolicy) {
    try {
      JSON.parse(railPollingPolicy);
    } catch {
      throw new Error("railPollingPolicy must be JSON");
    }
  }
  return {
    railPollingPolicy,
    engineConfigOverrides,
    allowIllustrativeLayouts,
    notificationsMode,
    railProvider,
    railApiBaseUrl,
    railApiKeyParameterName: parameterName(str("railApiKeyParameterName")),
    geminiApiKeyParameterName: parameterName(str("geminiApiKeyParameterName")),
    geminiModel: geminiModel ? String(geminiModel) : undefined,
    alertsTopicName: str("alertsTopicName", "FogModeAlerts"),
    userAlertsTopicName: str("userAlertsTopicName", "FogMode-UserAlerts"),
    allowedOrigins: origins,
    monitorShards: shards,
  };
}
