import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";

/**
 * Reads API keys from AWS Secrets Manager. The secrets are created by the
 * account owner in the console as JSON with one key, "apiKey", e.g.
 *   fog-mode/railradar/api-key  ->  {"apiKey":"rg_..."}
 * Values are cached per Lambda container for five minutes and are never logged.
 */
export interface SecretReader {
  apiKey(secretName: string): Promise<string>;
}

const TTL_MS = 5 * 60_000;

export class SecretsManagerReader implements SecretReader {
  private cache = new Map<string, { value: string; at: number }>();
  constructor(private readonly client = new SecretsManagerClient({})) {}

  async apiKey(secretName: string): Promise<string> {
    const hit = this.cache.get(secretName);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
    const res = await this.client.send(new GetSecretValueCommand({ SecretId: secretName }));
    const value = parseApiKeySecret(secretName, res.SecretString);
    this.cache.set(secretName, { value, at: Date.now() });
    return value;
  }
}

export function parseApiKeySecret(secretName: string, secretString: string | undefined): string {
  if (!secretString) throw new Error(`Secret ${secretName} has no string value`);
  let key: unknown;
  try {
    key = (JSON.parse(secretString) as { apiKey?: unknown }).apiKey;
  } catch {
    throw new Error(`Secret ${secretName} must be JSON like {"apiKey":"..."}`);
  }
  if (typeof key !== "string" || key.trim().length < 8) {
    throw new Error(`Secret ${secretName} has no usable "apiKey" value`);
  }
  return key.trim();
}
