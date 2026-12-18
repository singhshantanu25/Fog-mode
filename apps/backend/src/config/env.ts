/**
 * Runtime configuration. Each handler asks only for the variables it needs,
 * so a missing value fails fast with a clear message instead of a confusing
 * error deep inside an AWS call. No secret values live in environment
 * variables: only the *names* of Parameter Store SecureString parameters.
 */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export function requireEnv(name: string, env: NodeJS.ProcessEnv = process.env): string {
  const value = env[name]?.trim();
  if (!value) throw new ConfigError(`Missing required environment variable ${name}`);
  return value;
}

export function optionalEnv(name: string, fallback: string, env: NodeJS.ProcessEnv = process.env): string {
  return env[name]?.trim() || fallback;
}

export type RailProviderName = "railradar" | "mock";
export type NotificationsMode = "disabled" | "sns";

export function railProviderName(env: NodeJS.ProcessEnv = process.env): RailProviderName {
  const v = requireEnv("RAIL_PROVIDER", env);
  if (v !== "railradar" && v !== "mock") throw new ConfigError(`RAIL_PROVIDER must be "railradar" or "mock", got "${v}"`);
  return v;
}

/**
 * Notifications stay off until the owner approves a test send. "disabled"
 * records the alert and marks delivery as DISABLED without calling SNS.
 */
export function notificationsMode(env: NodeJS.ProcessEnv = process.env): NotificationsMode {
  const v = optionalEnv("NOTIFICATIONS_MODE", "disabled", env);
  if (v !== "disabled" && v !== "sns") throw new ConfigError(`NOTIFICATIONS_MODE must be "disabled" or "sns", got "${v}"`);
  return v;
}

export function monitorShards(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(optionalEnv("MONITOR_SHARDS", "4", env));
  if (!Number.isInteger(n) || n < 1 || n > 32) throw new ConfigError("MONITOR_SHARDS must be an integer from 1 to 32");
  return n;
}
