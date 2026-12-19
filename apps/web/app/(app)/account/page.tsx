"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, BadgeCheck, CircleDashed, Loader2, LogOut, Mail, MailCheck, Phone, Send } from "lucide-react";
import { CATEGORY_TEXT, NOTIFICATION_CATEGORIES, maskPhone, toE164, type NotificationCategoryPrefs } from "@fog-mode/shared";
import { PageHeader } from "@/components/layout/app-shell";
import { DIAL_CODES } from "@/components/auth/auth-ui";
import { useSignOut } from "@/components/auth/user-menu";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Label, Switch } from "@/components/ui/form-controls";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { useAccount, useDisableEmailAlerts, useEnableEmailAlerts, useSavePreferences, useSendTestEmail } from "@/hooks/use-account";
import { AuthError, cognito, cognitoConfig } from "@/lib/auth/cognito";
import { accessToken, refreshTokens } from "@/lib/auth/session";
import { useSession } from "@/lib/auth/use-session";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { AccountView } from "@/services/http-api";

function Status({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold", ok ? "bg-clear-tint text-clear" : "bg-muted text-muted-foreground")}>
      {ok ? <BadgeCheck className="size-3.5" aria-hidden /> : <CircleDashed className="size-3.5" aria-hidden />}
      {children}
    </span>
  );
}

function Panel({ title, children, id, anchor }: { title: string; children: React.ReactNode; id?: string; anchor?: string }) {
  return (
    <section id={anchor} aria-labelledby={id} className="panel scroll-mt-20 p-5 sm:p-6">
      <h2 id={id} className="text-base font-bold">
        {title}
      </h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

async function withAccess<T>(fn: (token: string) => Promise<T>): Promise<T> {
  const cfg = cognitoConfig();
  const token = await accessToken();
  if (!cfg || !token) throw new AuthError("Sign in again to change your details.", "NotAuthorizedException");
  return fn(token);
}

/** Name and phone change straight away; an email change waits for the code sent to the new address. */
function ProfilePanel({ me }: { me: AccountView }) {
  const [editing, setEditing] = useState<null | "name" | "phone" | "email">(null);
  const [name, setName] = useState(me.fullName);
  const [dial, setDial] = useState(me.phone?.startsWith("+91") || !me.phone ? "+91" : DIAL_CODES.find((d) => me.phone!.startsWith(d.code))?.code ?? "+91");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [awaitingCode, setAwaitingCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [showPhone, setShowPhone] = useState(false);
  const account = useAccount();

  const finish = async (message: string) => {
    await refreshTokens(); // new ID token with the changed details
    await account.refetch();
    setEditing(null);
    setAwaitingCode(false);
    setDone(message);
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveName = () =>
    run(async () => {
      if (name.trim().length < 2) throw new Error("Enter your full name.");
      await withAccess((t) => cognito.updateAttributes(cognitoConfig()!, t, { name: name.trim() }));
      await finish("Name updated.");
    });
  const savePhone = () =>
    run(async () => {
      const e164 = toE164(dial, phone);
      if (!e164) throw new Error(dial === "+91" ? "Enter a 10-digit mobile number." : "Enter the number without the country code.");
      await withAccess((t) => cognito.updateAttributes(cognitoConfig()!, t, { phone_number: e164 }));
      await finish("Phone number updated. It stays unverified: SMS isn't set up.");
    });
  const startEmail = () =>
    run(async () => {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) throw new Error("Enter a valid email address.");
      await withAccess((t) => cognito.updateAttributes(cognitoConfig()!, t, { email: email.trim().toLowerCase() }));
      setAwaitingCode(true);
    });
  const confirmEmail = () =>
    run(async () => {
      if (!/^\d{6}$/.test(code.trim())) throw new Error("Enter the 6-digit code sent to the new address.");
      await withAccess((t) => cognito.verifyAttribute(cognitoConfig()!, t, "email", code.trim()));
      await finish("Email changed. Turn email alerts on again to receive them at the new address.");
    });

  const row = "flex flex-col gap-2 border-b border-border py-4 first:pt-0 last:border-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between";
  return (
    <Panel title="Your details" id="details-title">
      {done ? <p role="status" className="mb-3 rounded-lg bg-clear-tint px-3 py-2 text-sm text-clear">{done}</p> : null}
      {error ? <p role="alert" className="mb-3 rounded-lg bg-critical-tint px-3 py-2 text-sm text-critical">{error}</p> : null}
      <div className={row}>
        <div className="min-w-0">
          <p className="text-xs font-semibold text-muted-foreground">Full name</p>
          {editing === "name" ? (
            <Input className="mt-1 h-11" value={name} onChange={(e) => setName(e.target.value)} aria-label="Full name" autoComplete="name" />
          ) : (
            <p className="mt-0.5 break-words font-semibold">{me.fullName || "Not set"}</p>
          )}
        </div>
        {editing === "name" ? (
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
            <Button onClick={saveName} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : null}Save</Button>
          </div>
        ) : (
          <Button variant="secondary" size="sm" onClick={() => setEditing("name")}>Change</Button>
        )}
      </div>

      <div className={row}>
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-xs font-semibold text-muted-foreground">
            Email <Status ok={me.emailVerified}>{me.emailVerified ? "Verified" : "Not verified"}</Status>
          </p>
          <p className="mt-0.5 break-all font-semibold">{me.email}</p>
          {editing === "email" ? (
            <div className="mt-2 flex flex-col gap-2">
              {!awaitingCode ? (
                <Input className="h-11" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="New email address" aria-label="New email address" autoComplete="email" />
              ) : (
                <>
                  <p className="text-sm text-muted-foreground">We sent a 6-digit code to {email}. Your current address stays in use until you enter it.</p>
                  <Input className="h-11 font-mono tracking-[0.3em]" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} aria-label="Code sent to the new address" autoComplete="one-time-code" />
                </>
              )}
            </div>
          ) : null}
        </div>
        {editing === "email" ? (
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => { setEditing(null); setAwaitingCode(false); }}>Cancel</Button>
            <Button onClick={awaitingCode ? confirmEmail : startEmail} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : null}{awaitingCode ? "Verify" : "Send code"}</Button>
          </div>
        ) : (
          <Button variant="secondary" size="sm" onClick={() => setEditing("email")}>Change</Button>
        )}
      </div>

      <div className={row}>
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-xs font-semibold text-muted-foreground">
            Mobile number <Status ok={me.phoneVerified}>{me.phoneVerified ? "Verified" : "Not verified"}</Status>
          </p>
          {editing === "phone" ? (
            <div className="mt-1 flex gap-2">
              <select aria-label="Country code" value={dial} onChange={(e) => setDial(e.target.value)} className="h-11 w-24 shrink-0 cursor-pointer rounded-lg border border-input bg-white px-2 text-sm">
                {DIAL_CODES.map((d) => <option key={d.code} value={d.code}>{d.code} {d.country}</option>)}
              </select>
              <Input className="h-11" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} aria-label="Mobile number" autoComplete="tel-national" />
            </div>
          ) : me.phone ? (
            <p className="mt-0.5 font-mono font-semibold tabular">
              {showPhone ? me.phone : maskPhone(me.phone)}{" "}
              <button type="button" className="ml-1 cursor-pointer text-xs font-sans font-semibold text-link underline underline-offset-2" onClick={() => setShowPhone((v) => !v)}>
                {showPhone ? "Hide" : "Show"}
              </button>
            </p>
          ) : (
            <p className="mt-0.5 text-muted-foreground">Not set</p>
          )}
          <p className="mt-1 text-xs text-muted-foreground">Kept on your account for SMS alerts later. Verifying it needs SMS, which costs money and isn&apos;t set up, so Fog Mode doesn&apos;t text you.</p>
        </div>
        {editing === "phone" ? (
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
            <Button onClick={savePhone} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : null}Save</Button>
          </div>
        ) : (
          <Button variant="secondary" size="sm" onClick={() => setEditing("phone")}>Change</Button>
        )}
      </div>
    </Panel>
  );
}

function EmailAlertsPanel({ me }: { me: AccountView }) {
  const [consent, setConsent] = useState(false);
  const enable = useEnableEmailAlerts();
  const disable = useDisableEmailAlerts();
  const test = useSendTestEmail();
  const a = me.emailAlerts;
  const err = (enable.error ?? disable.error ?? test.error) as Error | null;

  if (!me.emailAlertsAvailable) {
    return (
      <Panel title="Email alerts" id="alerts-title">
        <p className="text-sm text-muted-foreground">Email alerts are switched off on the server right now. Your journeys are still watched, and alerts show in the Alert centre.</p>
      </Panel>
    );
  }

  const consentBox = (
    <label className="flex cursor-pointer items-start gap-3 text-sm">
      <Checkbox checked={consent} onCheckedChange={(v) => setConsent(v === true)} className="mt-0.5" aria-describedby="consent-text" />
      <span id="consent-text">
        Email me journey alerts for my connections at <span className="font-semibold">{me.email}</span>, as chosen below. No marketing. I can turn them off here or with the unsubscribe link in any alert.
      </span>
    </label>
  );

  return (
    <Panel title="Email alerts" id="alerts-title">
      <ol className="mb-5 grid gap-2 text-sm sm:grid-cols-2">
        <li className="flex items-center gap-2 rounded-lg border border-border px-3 py-2">
          <Status ok={me.emailVerified}>Step 1</Status> Email verified with your account
        </li>
        <li className="flex items-center gap-2 rounded-lg border border-border px-3 py-2">
          <Status ok={a.status === "CONFIRMED"}>Step 2</Status> Alert emails confirmed with AWS
        </li>
      </ol>

      {a.status === "CONFIRMED" ? (
        <div className="flex flex-col gap-4">
          <p className="flex items-start gap-2 text-sm">
            <MailCheck className="mt-0.5 size-4 shrink-0 text-clear" aria-hidden />
            <span>Email alerts are on. They go to {a.sentTo}, and only to you.</span>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => test.mutate()} disabled={test.isPending}>
              {test.isPending ? <Loader2 className="animate-spin" /> : <Send />} Send a test email
            </Button>
            <Button variant="ghost" onClick={() => disable.mutate()} disabled={disable.isPending}>Turn off email alerts</Button>
          </div>
          {a.lastTest ? (
            <p className="text-sm text-muted-foreground" role="status">
              {a.lastTest.status === "QUEUED" && <>Test requested {formatRelative(a.lastTest.at)}. Sending now.</>}
              {a.lastTest.status === "PUBLISHED" && (
                <>Test handed to AWS {formatRelative(a.lastTest.at)} (message {a.lastTest.messageId?.slice(0, 8)}). Look for &ldquo;Fog Mode - Email Notification Test&rdquo; in your inbox or spam. AWS accepting it isn&apos;t proof it arrived, so tell us if it doesn&apos;t.</>
              )}
              {(a.lastTest.status === "FAILED" || a.lastTest.status === "SKIPPED") && <>The last test wasn&apos;t sent: {a.lastTest.detail}</>}
            </p>
          ) : null}
        </div>
      ) : a.status === "PENDING_CONFIRMATION" ? (
        <div className="flex flex-col gap-3">
          <p className="flex items-start gap-2 text-sm">
            <Mail className="mt-0.5 size-4 shrink-0 text-volt" aria-hidden />
            <span>
              One more step. Open the email from <span className="font-semibold">Fog Mode (no-reply@sns.amazonaws.com)</span> titled &ldquo;AWS Notification - Subscription Confirmation&rdquo; and click <span className="font-semibold">Confirm subscription</span>. Check spam too. This page updates by itself once you have.
            </span>
          </p>
          <p className="text-xs text-muted-foreground">The link works for 3 days. Until you click it, Fog Mode can&apos;t email you.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => enable.mutate()} disabled={enable.isPending}>Send the confirmation email again</Button>
            <Button variant="ghost" onClick={() => disable.mutate()} disabled={disable.isPending}>Cancel</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {a.status === "EXPIRED_OR_REMOVED" ? (
            <p className="flex items-start gap-2 text-sm"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-risk" aria-hidden /> Your alert emails stopped: the subscription was unsubscribed from an email link, or wasn&apos;t confirmed within 3 days.</p>
          ) : a.status === "EMAIL_CHANGED" ? (
            <p className="flex items-start gap-2 text-sm"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-risk" aria-hidden /> Your email address changed, so alerts are paused. Turn them on again for {me.email}.</p>
          ) : (
            <p className="text-sm text-muted-foreground">Alerts always show in the Alert centre. Turn on email to get them when the app isn&apos;t open. AWS will email you a link to confirm first.</p>
          )}
          {consentBox}
          <div>
            <Button onClick={() => enable.mutate()} disabled={!consent || !me.emailVerified || enable.isPending}>
              {enable.isPending ? <Loader2 className="animate-spin" /> : <Mail />} Turn on email alerts
            </Button>
          </div>
        </div>
      )}
      {err ? <p role="alert" className="mt-3 text-sm text-critical">{err.message}</p> : null}
    </Panel>
  );
}

function PreferencesPanel({ me }: { me: AccountView }) {
  const save = useSavePreferences();
  const [prefs, setPrefs] = useState<NotificationCategoryPrefs>(me.preferences);
  const toggle = (key: keyof NotificationCategoryPrefs, on: boolean) => {
    const next = { ...prefs, [key]: on };
    setPrefs(next);
    save.mutate(next, { onError: () => setPrefs(prefs) });
  };
  return (
    <Panel title="What to email you about" id="prefs-title" anchor="notifications">
      <p className="mb-4 text-sm text-muted-foreground">These apply to email. Every alert still appears in the Alert centre.</p>
      <ul className="flex flex-col divide-y divide-border">
        {NOTIFICATION_CATEGORIES.map((c) => (
          <li key={c} className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0">
              <Label htmlFor={`pref-${c}`}>{CATEGORY_TEXT[c].label}</Label>
              <p className="mt-0.5 text-sm text-muted-foreground">{CATEGORY_TEXT[c].detail}</p>
            </div>
            <Switch id={`pref-${c}`} checked={prefs[c]} onCheckedChange={(v) => toggle(c, v)} />
          </li>
        ))}
      </ul>
      {save.isError ? <p role="alert" className="mt-3 text-sm text-critical">{(save.error as Error).message}</p> : null}
    </Panel>
  );
}

export default function AccountPage() {
  const account = useAccount();
  const doSignOut = useSignOut();
  const session = useSession();
  const me = account.data;
  const signedOut = session.status === "signedOut";
  return (
    <>
      <PageHeader
        title="Account and alerts"
        description="Your sign-in details and where Fog Mode emails your journey alerts."
        actions={
          signedOut ? null : (
            <Button variant="secondary" onClick={() => void doSignOut()}>
              <LogOut /> Sign out
            </Button>
          )
        }
      />
      {signedOut ? (
        <section className="panel flex flex-col items-start gap-3 p-6 sm:max-w-xl">
          <span className="grid size-10 place-items-center rounded-full bg-volt/10 text-volt">
            <Mail className="size-5" aria-hidden />
          </span>
          <h2 className="text-lg font-bold">Sign in to get email alerts</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            You&apos;re looking at the demo journey. Create a free account to watch your own trains and get an email when a connection is at risk.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link href="/signup/">Create account</Link>
            </Button>
            <Button asChild variant="secondary">
              <Link href="/login/">Sign in</Link>
            </Button>
          </div>
        </section>
      ) : account.isPending ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-64 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      ) : account.isError || !me ? (
        <p role="alert" className="rounded-xl border border-lamp-red/35 bg-critical-tint px-4 py-3 text-sm text-critical">
          Your account couldn&apos;t be loaded. {(account.error as Error | null)?.message}
        </p>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <div className="flex flex-col gap-4">
            <EmailAlertsPanel me={me} />
            <PreferencesPanel me={me} />
          </div>
          <ProfilePanel me={me} />
        </div>
      )}
      <p className="mt-6 flex items-center gap-2 text-xs text-muted-foreground">
        <Phone className="size-3.5" aria-hidden /> SMS alerts aren&apos;t available yet. Email is the only alert channel.
      </p>
      {me ? (
        <p className="mt-2 text-xs text-muted-foreground">
          Account ID <span className="select-all font-mono">{me.userId}</span>
        </p>
      ) : null}
    </>
  );
}
