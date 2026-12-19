"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AuthFrame, FieldShell, Notice, PrimaryButton, SwissInput, SwissLink } from "@/components/auth/auth-ui";
import { AuthError, cognito, cognitoConfig } from "@/lib/auth/cognito";
import { rememberPendingEmail } from "@/lib/auth/session";

export default function ForgotPasswordPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cfg = cognitoConfig();
    if (!cfg) return;
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Enter your email address.");
    setBusy(true);
    try {
      const address = email.trim().toLowerCase();
      // Cognito answers the same way whether or not the account exists.
      await cognito.forgotPassword(cfg, address);
      rememberPendingEmail(address);
      router.push("/reset-password/");
    } catch (err) {
      setError((err as AuthError).message);
      setBusy(false);
    }
  };

  return (
    <AuthFrame
      title="Reset your password"
      lead="If there's a Fog Mode account for this email, we'll send it a code to set a new password."
      footer={
        <>
          Remembered it? <SwissLink href="/login/">Sign in</SwissLink>.
        </>
      }
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-5">
        <FieldShell id="email" label="Email">
          <SwissInput id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </FieldShell>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <PrimaryButton busy={busy}>Send the code</PrimaryButton>
      </form>
    </AuthFrame>
  );
}
