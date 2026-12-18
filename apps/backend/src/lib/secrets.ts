import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

/**
 * Reads API keys from AWS Systems Manager Parameter Store. The account owner
 * creates each key in the console as a **SecureString** parameter (standard
 * tier, default aws/ssm key), which costs nothing, e.g.
 *   /fog-mode/railradar/api-key  ->  rg_...
 * The value may be the bare key or JSON like {"apiKey":"..."}.
 * Values are cached per Lambda container for five minutes and are never logged.
 */
export interface SecretReader {
  apiKey(parameterName: string): Promise<string>;
}

const TTL_MS = 5 * 60_000;

export class ParameterStoreReader implements SecretReader {
  private cache = new Map<string, { value: string; at: number }>();
  constructor(private readonly client = new SSMClient({})) {}

  async apiKey(parameterName: string): Promise<string> {
    const hit = this.cache.get(parameterName);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
    const res = await this.client.send(new GetParameterCommand({ Name: parameterName, WithDecryption: true }));
    if (res.Parameter?.Type !== "SecureString") {
      throw new Error(`Parameter ${parameterName} must be a SecureString so the key is stored encrypted`);
    }
    const value = parseApiKeySecret(parameterName, res.Parameter.Value);
    this.cache.set(parameterName, { value, at: Date.now() });
    return value;
  }
}

/** Accepts the bare key, or JSON with an "apiKey" field. */
export function parseApiKeySecret(name: string, raw: string | undefined): string {
  const text = raw?.trim();
  if (!text) throw new Error(`${name} has no value`);
  let key: unknown = text;
  if (text.startsWith("{")) {
    try {
      key = (JSON.parse(text) as { apiKey?: unknown }).apiKey;
    } catch {
      throw new Error(`${name} looks like JSON but doesn't parse`);
    }
  }
  if (typeof key !== "string" || key.trim().length < 8 || /\s/.test(key.trim())) {
    throw new Error(`${name} has no usable API key`);
  }
  return key.trim();
}
