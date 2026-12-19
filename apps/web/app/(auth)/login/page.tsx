"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AuthFrame, FieldShell, Notice, PasswordInput, PrimaryButton, QuietButton, SwissInput, SwissLink } from "@/components/auth/auth-ui";
import { AuthError, cognito, cognitoConfig } from "@/lib/auth/cognito";
import { safeNext } from "@/lib/auth/next-path";
import { rememberPendingEmail, signIn } from "@/lib/auth/session";
import { useSession } from "@/lib/auth/use-session";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; unconfirmed?: boolean } | null>(null);
  const configured = Boolean(cognitoConfig());
  const session = useSession();
  // Already signed in (another tab, or a return visit): straight on.
  useEffect(() => {
    if (session.status === "signedIn" && !busy) router.replace(safeNext(params.get("next")));
  }, [session.status, busy, router, params]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError({ message: "Enter your email address." });
    if (!password) return setError({ message: "Enter your password." });
    setBusy(true);
    try {
      await signIn(email, password);
      router.replace(safeNext(params.get("next")));
    } catch (err) {
      const a = err as AuthError;
      setError({ message: a.message, unconfirmed: a.code === "UserNotConfirmedException" });
      setBusy(false);
    }
  };

  const verifyNow = async () => {
    const cfg = cognitoConfig();
    rememberPendingEmail(email);
    if (cfg) await cognito.resendCode(cfg, email.trim().toLowerCase()).catch(() => undefined);
    router.push("/verify-email/?sent=1");
  };

  return (
    <AuthFrame
      title="Sign in"
      lead="Your journeys, live connection checks and alerts are tied to your account."
      footer={
        <>
          New to Fog Mode? <SwissLink href="/signup/">Create an account</SwissLink>. Just looking? <SwissLink href="/demo/">See the demo journey</SwissLink>.
        </>
      }
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-5">
        {params.get("verified") ? <Notice tone="ok">Your email is verified. Sign in to continue.</Notice> : null}
        {params.get("reset") ? <Notice tone="ok">Your password is changed. Sign in with the new one.</Notice> : null}
        {!configured ? <Notice tone="error">Sign-in isn&apos;t set up on this copy of the site.</Notice> : null}
        <FieldShell id="email" label="Email">
          <SwissInput id="email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </FieldShell>
        <FieldShell id="password" label="Password" hint={<SwissLink href="/forgot-password/">Forgot your password?</SwissLink>}>
          <PasswordInput id="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </FieldShell>
        {error ? (
          <div className="flex flex-col gap-3">
            <Notice tone="error">{error.message}</Notice>
            {error.unconfirmed ? <QuietButton onClick={verifyNow}>Send a new code and verify</QuietButton> : null}
          </div>
        ) : null}
        <PrimaryButton busy={busy} disabled={!configured}>
          Sign in
        </PrimaryButton>
      </form>
    </AuthFrame>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
