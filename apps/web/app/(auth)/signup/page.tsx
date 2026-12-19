"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toE164 } from "@fog-mode/shared";
import { AuthFrame, DIAL_CODES, FieldShell, Notice, PasswordInput, PrimaryButton, SWISS, SwissInput, SwissLink } from "@/components/auth/auth-ui";
import { AuthError, cognito, cognitoConfig, passwordProblem } from "@/lib/auth/cognito";
import { rememberPendingEmail } from "@/lib/auth/session";

type Errors = Partial<Record<"name" | "email" | "phone" | "password" | "form", string>>;

export default function SignupPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [dial, setDial] = useState("+91");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const configured = Boolean(cognitoConfig());

  const validate = (): { e164?: string } | null => {
    const next: Errors = {};
    if (name.trim().length < 2) next.name = "Enter your full name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) next.email = "Enter a valid email address, like name@example.com.";
    // Optional while text alerts are off: only check it when something was typed.
    const typed = phone.trim() !== "";
    const e164 = typed ? toE164(dial, phone) : undefined;
    if (typed && !e164) next.phone = dial === "+91" ? "Enter your 10-digit mobile number, or leave it empty." : "Enter the phone number without the country code, or leave it empty.";
    const pw = passwordProblem(password);
    if (pw) next.password = pw;
    setErrors(next);
    return Object.keys(next).length ? null : { e164: e164 ?? undefined };
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = validate();
    const cfg = cognitoConfig();
    if (!ok || !cfg) return;
    setBusy(true);
    try {
      const address = email.trim().toLowerCase();
      await cognito.signUp(cfg, { email: address, password, name: name.trim(), phone: ok.e164 });
      rememberPendingEmail(address);
      router.push("/verify-email/?sent=1");
    } catch (err) {
      const a = err as AuthError;
      const field = a.code === "UsernameExistsException" ? "email" : a.code === "InvalidPasswordException" ? "password" : "form";
      setErrors({ [field]: a.message });
      setBusy(false);
    }
  };

  const rules = [
    ["8 or more characters", password.length >= 8],
    ["An uppercase letter", /[A-Z]/.test(password)],
    ["A lowercase letter", /[a-z]/.test(password)],
    ["A number", /\d/.test(password)],
  ] as const;

  return (
    <AuthFrame
      title="Create your account"
      lead="We'll email you a code to verify your address. Journey alerts go only to this verified email, and only once you turn them on."
      footer={
        <>
          Already have an account? <SwissLink href="/login/">Sign in</SwissLink>.
        </>
      }
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-5">
        {!configured ? <Notice tone="error">Sign-up isn&apos;t set up on this copy of the site.</Notice> : null}
        <FieldShell id="name" label="Full name" error={errors.name}>
          <SwissInput id="name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} invalid={Boolean(errors.name)} aria-describedby={errors.name ? "name-error" : undefined} />
        </FieldShell>
        <FieldShell id="email" label="Email" error={errors.email} hint="Your sign-in, and where alerts go.">
          <SwissInput id="email" type="email" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} invalid={Boolean(errors.email)} aria-describedby={errors.email ? "email-error" : "email-hint"} />
        </FieldShell>
        <FieldShell id="phone" label="Mobile number (optional)" error={errors.phone} hint="You can leave this empty. SMS alerts aren't available yet, so we don't text you.">
          <div className="flex gap-2">
            <select
              aria-label="Country code"
              value={dial}
              onChange={(e) => setDial(e.target.value)}
              className="h-11 w-[6.5rem] shrink-0 cursor-pointer rounded-lg border bg-white px-2 text-[0.98rem] outline-none focus-visible:shadow-[0_0_0_3px_rgb(211_38_30/0.15)]"
              style={{ borderColor: SWISS.line, color: SWISS.ink }}
            >
              {DIAL_CODES.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.code} {d.country}
                </option>
              ))}
            </select>
            <SwissInput id="phone" type="tel" inputMode="tel" autoComplete="tel-national" placeholder={dial === "+91" ? "98765 43210" : ""} value={phone} onChange={(e) => setPhone(e.target.value)} invalid={Boolean(errors.phone)} aria-describedby={errors.phone ? "phone-error" : "phone-hint"} />
          </div>
        </FieldShell>
        <FieldShell id="password" label="Password" error={errors.password}>
          <PasswordInput id="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} invalid={Boolean(errors.password)} aria-describedby="password-rules" />
          <ul id="password-rules" className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1 text-sm" style={{ color: SWISS.muted }}>
            {rules.map(([label, met]) => (
              <li key={label} className="flex items-center gap-2">
                <span aria-hidden className="inline-block size-2 rounded-full" style={{ background: met ? "#1d7a4b" : SWISS.line }} />
                <span style={{ color: met ? SWISS.ink : SWISS.muted }}>{label}</span>
                <span className="sr-only">{met ? "done" : "not yet"}</span>
              </li>
            ))}
          </ul>
        </FieldShell>
        {errors.form ? <Notice tone="error">{errors.form}</Notice> : null}
        <p className="text-sm leading-relaxed" style={{ color: SWISS.muted }}>
          We use your email for sign-in codes and, only if you turn them on, journey alerts. No marketing emails.
        </p>
        <PrimaryButton busy={busy} disabled={!configured}>
          Create account
        </PrimaryButton>
      </form>
    </AuthFrame>
  );
}
