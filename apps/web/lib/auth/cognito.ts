/**
 * Amazon Cognito user pool API, called straight from the browser over HTTPS.
 *
 * These are Cognito's public (unauthenticated) operations, documented at
 * https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/
 * They take the app client id, which is public by design: the web client has
 * no secret. Requests go to cognito-idp.<region>.amazonaws.com with the AWS
 * JSON protocol (X-Amz-Target names the operation). No AWS keys are involved.
 */

export interface CognitoConfig {
  region: string;
  userPoolId: string;
  clientId: string;
}

export function cognitoConfig(): CognitoConfig | null {
  const userPoolId = process.env.NEXT_PUBLIC_COGNITO_USER_POOL_ID?.trim();
  const clientId = process.env.NEXT_PUBLIC_COGNITO_CLIENT_ID?.trim();
  if (!userPoolId || !clientId) return null;
  const region = userPoolId.split("_")[0]!;
  return { region, userPoolId, clientId };
}

export class AuthError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

/** Plain-language messages for Cognito's error codes. */
export function friendlyMessage(code: string, raw: string, op: string): string {
  switch (code) {
    case "NotAuthorizedException":
      if (/refresh token/i.test(raw) || /revoked/i.test(raw)) return "Your session ended. Sign in again.";
      if (/attempts exceeded/i.test(raw)) return "Too many sign-in attempts. Wait a few minutes, or reset your password.";
      if (op === "ConfirmSignUp" && /status/i.test(raw)) return "This account is already verified. Sign in.";
      return "Email or password is wrong.";
    case "UserNotFoundException":
      return "Email or password is wrong.";
    case "UserNotConfirmedException":
      return "Verify your email address first. We can send the code again.";
    case "UsernameExistsException":
      return "There's already an account with this email. Sign in, or reset your password if you've forgotten it.";
    case "InvalidPasswordException":
      return "Use at least 8 characters with an uppercase letter, a lowercase letter and a number.";
    case "CodeMismatchException":
      return "That code isn't right. Check the latest email from Fog Mode and try again.";
    case "ExpiredCodeException":
      return "That code has expired or was already used. Ask for a new one.";
    case "LimitExceededException":
    case "TooManyRequestsException":
    case "TooManyFailedAttemptsException":
      return "Too many attempts. Wait a few minutes and try again.";
    case "CodeDeliveryFailureException":
      return "We couldn't send the code. Check the email address, or try again in a few minutes.";
    case "AliasExistsException":
      return "Another account already uses this email address.";
    case "InvalidParameterException":
      if (/phone/i.test(raw)) return "Enter the phone number with its country code, like +91 98765 43210.";
      if (/email/i.test(raw)) return "Enter a valid email address.";
      return "Some details aren't valid. Check them and try again.";
    default:
      return "Something went wrong with sign-in. Try again in a moment.";
  }
}

async function call<T>(cfg: CognitoConfig, op: string, body: Record<string, unknown>): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`https://cognito-idp.${cfg.region}.amazonaws.com/`, {
      method: "POST",
      headers: { "Content-Type": "application/x-amz-json-1.1", "X-Amz-Target": `AWSCognitoIdentityProviderService.${op}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw new AuthError("Can't reach the sign-in service. Check your connection and try again.", "NetworkError");
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const type = String(json.__type ?? json.code ?? "Unknown").split("#").pop()!;
    const raw = String(json.message ?? json.Message ?? "");
    throw new AuthError(friendlyMessage(type, raw, op), type);
  }
  return json as T;
}

export interface Tokens {
  idToken: string;
  accessToken: string;
  refreshToken: string;
  /** Epoch ms when the ID and access tokens expire. */
  expiresAt: number;
}

interface AuthResult {
  AuthenticationResult?: { IdToken: string; AccessToken: string; RefreshToken?: string; ExpiresIn: number };
  ChallengeName?: string;
}

export const cognito = {
  signUp(cfg: CognitoConfig, input: { email: string; password: string; name: string; phone?: string }) {
    const attrs = [
      { Name: "email", Value: input.email },
      { Name: "name", Value: input.name },
      ...(input.phone ? [{ Name: "phone_number", Value: input.phone }] : []),
    ];
    return call<{ UserConfirmed: boolean; CodeDeliveryDetails?: { Destination?: string } }>(cfg, "SignUp", {
      ClientId: cfg.clientId,
      Username: input.email,
      Password: input.password,
      UserAttributes: attrs,
    });
  },
  confirmSignUp(cfg: CognitoConfig, email: string, code: string) {
    return call(cfg, "ConfirmSignUp", { ClientId: cfg.clientId, Username: email, ConfirmationCode: code });
  },
  resendCode(cfg: CognitoConfig, email: string) {
    return call(cfg, "ResendConfirmationCode", { ClientId: cfg.clientId, Username: email });
  },
  async signIn(cfg: CognitoConfig, email: string, password: string): Promise<Tokens> {
    const r = await call<AuthResult>(cfg, "InitiateAuth", {
      AuthFlow: "USER_PASSWORD_AUTH",
      ClientId: cfg.clientId,
      AuthParameters: { USERNAME: email, PASSWORD: password },
    });
    const a = r.AuthenticationResult;
    if (!a?.RefreshToken) throw new AuthError(`Sign-in needs a step Fog Mode doesn't support (${r.ChallengeName ?? "unknown"}).`, "Challenge");
    return { idToken: a.IdToken, accessToken: a.AccessToken, refreshToken: a.RefreshToken, expiresAt: Date.now() + a.ExpiresIn * 1000 };
  },
  async refresh(cfg: CognitoConfig, refreshToken: string): Promise<Tokens> {
    const r = await call<AuthResult>(cfg, "InitiateAuth", {
      AuthFlow: "REFRESH_TOKEN_AUTH",
      ClientId: cfg.clientId,
      AuthParameters: { REFRESH_TOKEN: refreshToken },
    });
    const a = r.AuthenticationResult;
    if (!a) throw new AuthError("Your session ended. Sign in again.", "NotAuthorizedException");
    return { idToken: a.IdToken, accessToken: a.AccessToken, refreshToken: a.RefreshToken ?? refreshToken, expiresAt: Date.now() + a.ExpiresIn * 1000 };
  },
  forgotPassword(cfg: CognitoConfig, email: string) {
    return call(cfg, "ForgotPassword", { ClientId: cfg.clientId, Username: email });
  },
  confirmForgotPassword(cfg: CognitoConfig, email: string, code: string, password: string) {
    return call(cfg, "ConfirmForgotPassword", { ClientId: cfg.clientId, Username: email, ConfirmationCode: code, Password: password });
  },
  /** Ends the refresh token, so it can't make new tokens. */
  revoke(cfg: CognitoConfig, refreshToken: string) {
    return call(cfg, "RevokeToken", { ClientId: cfg.clientId, Token: refreshToken });
  },
  updateAttributes(cfg: CognitoConfig, accessToken: string, attrs: Record<string, string>) {
    return call<{ CodeDeliveryDetailsList?: { AttributeName: string; Destination: string }[] }>(cfg, "UpdateUserAttributes", {
      AccessToken: accessToken,
      UserAttributes: Object.entries(attrs).map(([Name, Value]) => ({ Name, Value })),
    });
  },
  verifyAttribute(cfg: CognitoConfig, accessToken: string, attribute: string, code: string) {
    return call(cfg, "VerifyUserAttribute", { AccessToken: accessToken, AttributeName: attribute, Code: code });
  },
  resendAttributeCode(cfg: CognitoConfig, accessToken: string, attribute: string) {
    return call(cfg, "GetUserAttributeVerificationCode", { AccessToken: accessToken, AttributeName: attribute });
  },
};

/** Claims from the ID token. Read for display only: the server verifies the token itself. */
export interface IdClaims {
  sub: string;
  email: string;
  email_verified?: boolean;
  name?: string;
  phone_number?: string;
  phone_number_verified?: boolean;
  exp: number;
}

export function decodeIdToken(token: string): IdClaims | null {
  try {
    const part = token.split(".")[1]!;
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    const bytes = Uint8Array.from(json, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as IdClaims;
  } catch {
    return null;
  }
}

/** Password rule, matching the user pool's policy. */
export function passwordProblem(p: string): string | null {
  if (p.length < 8) return "Use at least 8 characters.";
  if (!/[a-z]/.test(p)) return "Add a lowercase letter.";
  if (!/[A-Z]/.test(p)) return "Add an uppercase letter.";
  if (!/\d/.test(p)) return "Add a number.";
  return null;
}
