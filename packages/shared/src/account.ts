import type { AlertType, RiskState } from "./types";

/**
 * Account and notification-preference model. The signed-in identity
 * (Cognito) is the only source of a user's email and phone number: a journey
 * never carries its own notification address.
 */

export const NOTIFICATION_CATEGORIES = ["connectionRisk", "critical", "trainDelay", "disruption", "recovery"] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];
export type NotificationCategoryPrefs = Record<NotificationCategory, boolean>;

export const CATEGORY_TEXT: Record<NotificationCategory, { label: string; detail: string }> = {
  connectionRisk: {
    label: "Connection risk",
    detail: "When a connection moves to Watch or At risk, a platform changes, live data goes quiet, or monitoring starts.",
  },
  critical: { label: "Critical journey alerts", detail: "When the connection is unlikely to work and you should look at later trains." },
  trainDelay: { label: "Train delays", detail: "When a delay to either train changes your spare time at the change." },
  disruption: { label: "Cancellations and diversions", detail: "When either train is cancelled, skips your change station, or the connecting train has left." },
  recovery: { label: "Back on track", detail: "When a connection that was at risk recovers." },
};

/** Everything on by default: a passenger who turns on email alerts wants them. */
export const DEFAULT_CATEGORY_PREFS: NotificationCategoryPrefs = {
  connectionRisk: true,
  critical: true,
  trainDelay: true,
  disruption: true,
  recovery: true,
};

const DISRUPTION_KINDS = ["FIRST_CANCELLED", "FIRST_SKIPS_STATION", "SECOND_CANCELLED", "SECOND_SKIPS_STATION", "SECOND_DEPARTED"];

/** Which preference decides whether an alert may be emailed. */
export function alertCategory(alert: { alertType: AlertType; riskState: RiskState; deduplicationKey: string }): NotificationCategory {
  switch (alert.alertType) {
    case "CONNECTION_INFEASIBLE": {
      const extra = alert.deduplicationKey.split(":").pop() ?? "";
      return DISRUPTION_KINDS.includes(extra) ? "disruption" : "critical";
    }
    case "RISK_ESCALATED":
      return alert.riskState === "CRITICAL" ? "critical" : "connectionRisk";
    case "TRAIN_DELAYED":
      return "trainDelay";
    case "CONNECTION_RECOVERED":
      return "recovery";
    // Sent only while the connection is at risk or critical, so it follows the
    // "critical" choice; a new category would be off for every existing account.
    case "ALTERNATIVE_AVAILABLE":
      return "critical";
    case "MONITORING_STARTED":
    case "PLATFORM_CHANGED":
    case "DATA_STALE":
      return "connectionRisk";
  }
}

/** State of the per-user SNS email subscription, tracked apart from Cognito's email verification. */
export type EmailAlertStatus = "OFF" | "PENDING_CONFIRMATION" | "CONFIRMED" | "EXPIRED_OR_REMOVED" | "EMAIL_CHANGED";

export interface AccountProfile {
  userId: string;
  fullName: string;
  email: string;
  emailVerified: boolean;
  /** E.164, from the account. */
  phone?: string;
  phoneVerified: boolean;
  preferences: NotificationCategoryPrefs;
  emailAlerts: {
    status: EmailAlertStatus;
    /** Masked address the subscription was made for. */
    sentTo?: string;
    consentAt?: string;
    lastTest?: { at: string; status: "QUEUED" | "PUBLISHED" | "FAILED" | "SKIPPED"; messageId?: string; detail?: string };
  };
  createdAt: string;
}

/** E.164: "+", country code, then the number, 8 to 15 digits in all. */
export function isE164(phone: string): boolean {
  return /^\+[1-9]\d{7,14}$/.test(phone);
}

/** Builds E.164 from a dialling code ("+91") and what the person typed. */
export function toE164(dialCode: string, national: string): string | null {
  const code = dialCode.replace(/[^\d]/g, "");
  let digits = national.replace(/[^\d]/g, "");
  if (!code) return null;
  if (digits.startsWith(code) && digits.length > 10) digits = digits.slice(code.length);
  digits = digits.replace(/^0+/, "");
  const full = `+${code}${digits}`;
  if (!isE164(full)) return null;
  if (code === "91" && !/^[6-9]\d{9}$/.test(digits)) return null;
  return full;
}

/** "ab•••@example.com": enough to recognise, not enough to copy. */
export function maskEmail(email: string): string {
  const [user, domain] = email.split("@");
  if (!user || !domain) return "•••";
  return `${user.slice(0, Math.min(2, user.length))}•••@${domain}`;
}

/** "+91 •••••• 3210" */
export function maskPhone(phone: string): string {
  if (phone.length < 6) return "•••";
  return `${phone.slice(0, phone.length > 12 ? 3 : 2)} •••••• ${phone.slice(-4)}`;
}
