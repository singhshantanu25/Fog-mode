"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AuthFrame, FieldShell, Notice, PasswordInput, PrimaryButton, SwissInput, SwissLink } from "@/components/auth/auth-ui";
import { AuthError, cognito, cognitoConfig, passwordProblem } from "@/lib/auth/cognito";
import { pendingEmail } from "@/lib/auth/session";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; expired?: boolean } | null>(null);
  useEffect(() => setEmail(pendingEmail()), []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cfg = cognitoConfig();
    if (!cfg) return;
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError({ message: "Enter your email address." });
    if (!/^\d{6}$/.test(code.trim())) return setError({ message: "Enter the 6-digit code from the email." });
    const pw = passwordProblem(password);
    if (pw) return setError({ message: pw });
    setBusy(true);
    try {
      await cognito.confirmForgotPassword(cfg, email.trim().toLowerCase(), code.trim(), password);
      router.replace("/login/?reset=1");
    } catch (err) {
      const a = err as AuthError;
      setError({ message: a.message, expired: a.code === "ExpiredCodeException" });
      setBusy(false);
    }
  };

  return (
    <AuthFrame
      title="Choose a new password"
      lead="Enter the code from the reset email and your new password. The code works once, for one hour."
      footer={
        <>
          No code, or it expired? <SwissLink href="/forgot-password/">Send a new one</SwissLink>.
        </>
      }
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-5">
        <FieldShell id="email" label="Email">
          <SwissInput id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </FieldShell>
        <FieldShell id="code" label="Code from the email">
          <SwissInput id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="font-mono text-xl tracking-[0.4em]" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
        </FieldShell>
        <FieldShell id="password" label="New password" hint="At least 8 characters, with an uppercase letter, a lowercase letter and a number.">
          <PasswordInput id="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </FieldShell>
        {error ? <Notice tone="error">{error.message}</Notice> : null}
        <PrimaryButton busy={busy}>Set new password</PrimaryButton>
      </form>
    </AuthFrame>
  );
}
