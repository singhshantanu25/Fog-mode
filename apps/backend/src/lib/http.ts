import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";

/**
 * Response envelope shared with apps/web/services/http-api.ts:
 *   success  -> { data }
 *   failure  -> { error: { message, fieldErrors? } }
 * CORS headers are added by API Gateway (corsPreflight), not here.
 */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly fieldErrors?: Record<string, string>,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export function ok(data: unknown, status = 200): APIGatewayProxyStructuredResultV2 {
  if (status === 204) return { statusCode: 204, headers: { "cache-control": "no-store" } };
  return {
    statusCode: status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
    body: JSON.stringify({ data }),
  };
}

export function fail(err: HttpError): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode: err.status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
    body: JSON.stringify({ error: { message: err.message, ...(err.fieldErrors ? { fieldErrors: err.fieldErrors } : {}) } }),
  };
}

export const MAX_BODY_BYTES = 16 * 1024;

export function jsonBody(event: APIGatewayProxyEventV2): unknown {
  if (!event.body) throw new HttpError(400, "The request needs a JSON body.");
  const raw = event.isBase64Encoded ? Buffer.from(event.body, "base64").toString("utf8") : event.body;
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) throw new HttpError(400, "The request body is too large.");
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, "The request body isn't valid JSON.");
  }
}

export function zodFieldErrors(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues) {
    const key = i.path.map(String).join(".") || "_";
    out[key] ??= i.message;
  }
  return out;
}
