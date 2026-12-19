import { AuthError, cognito, cognitoConfig, decodeIdToken, type IdClaims, type Tokens } from "./cognito";

/**
 * The browser's sign-in session.
 *
 * Tokens are kept in localStorage so a reload or a new tab stays signed in
 * (Cognito refresh tokens last 30 days here). The ID token is sent to the
 * Fog Mode API, which verifies it; nothing in the browser is trusted for
 * who the user is. Signing out revokes the refresh token at Cognito and
 * clears the stored tokens.
 */

const KEY = "fogmode.session.v1";
const REFRESH_EARLY_MS = 2 * 60_000;

export interface SessionUser {
  userId: string;
  email: string;
  emailVerified: boolean;
  name: string;
  phone?: string;
  phoneVerified: boolean;
}

type Listener = () => void;
const listeners = new Set<Listener>();
let tokens: Tokens | null = null;
let loaded = false;
let refreshing: Promise<Tokens | null> | null = null;

function load(): Tokens | null {
  if (loaded) return tokens;
  loaded = true;
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(KEY);
    tokens = raw ? (JSON.parse(raw) as Tokens) : null;
  } catch {
    tokens = null;
  }
  return tokens;
}

function store(next: Tokens | null) {
  tokens = next;
  loaded = true;
  try {
    if (next) window.localStorage.setItem(KEY, JSON.stringify(next));
    else window.localStorage.removeItem(KEY);
  } catch {
    // Private mode without storage: the session lasts until the tab closes.
  }
  listeners.forEach((l) => l());
}

export function subscribeSession(l: Listener): () => void {
  listeners.add(l);
  // Another tab signed in or out.
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      loaded = false;
      load();
      l();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

function userFrom(claims: IdClaims | null): SessionUser | null {
  if (!claims?.sub) return null;
  return {
    userId: claims.sub,
    email: claims.email,
    emailVerified: claims.email_verified === true || String(claims.email_verified) === "true",
    name: claims.name ?? "",
    phone: claims.phone_number,
    phoneVerified: claims.phone_number_verified === true || String(claims.phone_number_verified) === "true",
  };
}

let cachedUser: { token: string; user: SessionUser | null } | null = null;
/** The signed-in user, from the stored ID token (display only). */
export function currentUser(): SessionUser | null {
  const t = load();
  if (!t) return null;
  if (cachedUser?.token !== t.idToken) cachedUser = { token: t.idToken, user: userFrom(decodeIdToken(t.idToken)) };
  return cachedUser.user;
}

export function hasSession(): boolean {
  return Boolean(load());
}

export async function signIn(email: string, password: string): Promise<SessionUser> {
  const cfg = cognitoConfig();
  if (!cfg) throw new AuthError("Sign-in isn't set up on this site.", "NotConfigured");
  const t = await cognito.signIn(cfg, email.trim().toLowerCase(), password);
  store(t);
  return currentUser()!;
}

/** A fresh ID token for the API, refreshing it first if it's about to expire. */
export async function idToken(force = false): Promise<string | null> {
  const t = load();
  if (!t) return null;
  if (!force && t.expiresAt - Date.now() > REFRESH_EARLY_MS) return t.idToken;
  const fresh = await refreshTokens();
  return fresh?.idToken ?? null;
}

export async function accessToken(): Promise<string | null> {
  const t = load();
  if (!t) return null;
  if (t.expiresAt - Date.now() > REFRESH_EARLY_MS) return t.accessToken;
  return (await refreshTokens())?.accessToken ?? null;
}

/** Gets new tokens (after an email change, or near expiry). One refresh at a time. */
export function refreshTokens(): Promise<Tokens | null> {
  const cfg = cognitoConfig();
  const t = load();
  if (!cfg || !t) return Promise.resolve(null);
  refreshing ??= cognito
    .refresh(cfg, t.refreshToken)
    .then((next) => {
      store(next);
      return next;
    })
    .catch((e: unknown) => {
      // Only a rejected refresh token ends the session; a network blip doesn't.
      if (e instanceof AuthError && e.code === "NotAuthorizedException") store(null);
      return null;
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export async function signOut(): Promise<void> {
  const cfg = cognitoConfig();
  const t = load();
  store(null);
  if (cfg && t) await cognito.revoke(cfg, t.refreshToken).catch(() => undefined);
}

/** The address a sign-up or reset is in progress for, between pages. Not a secret. */
const PENDING = "fogmode.pendingEmail";
export function rememberPendingEmail(email: string) {
  try {
    window.sessionStorage.setItem(PENDING, email.trim().toLowerCase());
  } catch {
    /* ignore */
  }
}
export function pendingEmail(): string {
  try {
    return window.sessionStorage.getItem(PENDING) ?? "";
  } catch {
    return "";
  }
}
