"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AuthFrame, FieldShell, Notice, PrimaryButton, QuietButton, SwissInput, SwissLink } from "@/components/auth/auth-ui";
import { AuthError, cognito, cognitoConfig } from "@/lib/auth/cognito";
import { pendingEmail, rememberPendingEmail } from "@/lib/auth/session";

const RESEND_WAIT_S = 60;

function VerifyForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; expired?: boolean } | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [wait, setWait] = useState(params.get("sent") ? RESEND_WAIT_S : 0);

  useEffect(() => setEmail(pendingEmail()), []);
  useEffect(() => {
    if (wait <= 0) return;
    const t = window.setTimeout(() => setWait((w) => w - 1), 1000);
    return () => window.clearTimeout(t);
  }, [wait]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cfg = cognitoConfig();
    if (!cfg) return;
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError({ message: "Enter the email address you signed up with." });
    if (!/^\d{6}$/.test(code.trim())) return setError({ message: "Enter the 6-digit code from the email." });
    setBusy(true);
    try {
      await cognito.confirmSignUp(cfg, email.trim().toLowerCase(), code.trim());
      router.replace("/login/?verified=1");
    } catch (err) {
      const a = err as AuthError;
      if (a.code === "NotAuthorizedException" && /verified/.test(a.message)) return router.replace("/login/?verified=1");
      setError({ message: a.message, expired: a.code === "ExpiredCodeException" || a.code === "CodeMismatchException" });
      setBusy(false);
    }
  };

  const resend = async () => {
    const cfg = cognitoConfig();
    if (!cfg || wait > 0) return;
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError({ message: "Enter the email address you signed up with." });
    try {
      rememberPendingEmail(email);
      await cognito.resendCode(cfg, email.trim().toLowerCase());
      setInfo("We've sent a new code. Codes from earlier emails no longer work.");
      setWait(RESEND_WAIT_S);
    } catch (err) {
      setError({ message: (err as AuthError).message });
    }
  };

  return (
    <AuthFrame
      title="Verify your email"
      lead="Enter the 6-digit code from the email titled “Your Fog Mode verification code”. It comes from no-reply@verificationemail.com, so check spam too."
      footer={
        <>
          Wrong address? <SwissLink href="/signup/">Sign up again</SwissLink>. Already verified? <SwissLink href="/login/">Sign in</SwissLink>.
        </>
      }
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-5">
        {info ? <Notice>{info}</Notice> : null}
        <FieldShell id="email" label="Email">
          <SwissInput id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </FieldShell>
        <FieldShell id="code" label="Verification code">
          <SwissInput
            id="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            className="font-mono text-xl tracking-[0.4em]"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          />
        </FieldShell>
        {error ? <Notice tone="error">{error.message}</Notice> : null}
        <PrimaryButton busy={busy}>Verify email</PrimaryButton>
        <QuietButton onClick={resend} disabled={wait > 0}>
          {wait > 0 ? `Send a new code in ${wait} s` : error?.expired ? "Send a new code" : "Didn't get it? Send a new code"}
        </QuietButton>
      </form>
    </AuthFrame>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense>
      <VerifyForm />
    </Suspense>
  );
}
