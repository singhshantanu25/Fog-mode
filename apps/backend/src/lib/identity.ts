import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { HttpError } from "./http";

/**
 * The signed-in person, as API Gateway's JWT authorizer verified them.
 *
 * API Gateway checks the Cognito ID token (signature, issuer, audience and
 * expiry) before the Lambda runs and passes the verified claims along. The
 * Lambda never reads a user id or email from the request body or headers:
 * these claims are the only source of who the caller is.
 */
export interface Identity {
  /** Cognito `sub`: stable, never reused. Journeys are owned by this. */
  userId: string;
  email: string;
  emailVerified: boolean;
  name: string;
  /** E.164, if the account has one. */
  phone?: string;
  phoneVerified: boolean;
}

type JwtContext = { authorizer?: { jwt?: { claims?: Record<string, string | number | boolean | string[]> } } };

const truthy = (v: unknown) => v === true || v === "true";

export function identityFrom(event: APIGatewayProxyEventV2): Identity {
  const claims = (event.requestContext as unknown as JwtContext).authorizer?.jwt?.claims;
  const sub = claims?.sub;
  if (!claims || typeof sub !== "string" || !sub) throw new HttpError(401, "Sign in to continue.");
  // Only ID tokens carry the profile; an access token has token_use "access".
  if (claims.token_use !== undefined && claims.token_use !== "id") throw new HttpError(401, "Sign in to continue.");
  const phone = typeof claims.phone_number === "string" && claims.phone_number ? claims.phone_number : undefined;
  return {
    userId: sub,
    email: typeof claims.email === "string" ? claims.email.toLowerCase() : "",
    emailVerified: truthy(claims.email_verified),
    name: typeof claims.name === "string" ? claims.name : "",
    phone,
    phoneVerified: truthy(claims.phone_number_verified),
  };
}

/** Personal features need a verified email, never an unverified one. */
export function requireVerified(id: Identity): Identity {
  if (!id.emailVerified || !id.email) throw new HttpError(403, "Verify your email address to use Fog Mode's personal features.");
  return id;
}
