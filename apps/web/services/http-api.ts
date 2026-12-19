import type { AccountProfile, AlertRecord, Journey, NotificationCategoryPrefs, RecoveryResult } from "@fog-mode/shared";
import { idToken, signOut } from "@/lib/auth/session";

export type AccountView = AccountProfile & { emailAlertsAvailable: boolean };
import type { JourneyInput } from "@/lib/journey-schema";
import type { AlertQuery, ChatMessage, JourneyDetail, JourneySummary, RefreshResult, SimulationResult, TrainLookup } from "@/types/api";
import type { DisclosureContext } from "@fog-mode/shared";
import { ApiError, type FogModeApi } from "./api";

/**
 * Client for the Phase 3 API Gateway endpoints. The routes match the API
 * contract in docs/api.md. Responses use the envelope { data } or
 * { error: { message, fieldErrors? } }.
 */
export class HttpApi implements FogModeApi {
  readonly mode = "live" as const;
  readonly supportsSimulation = false;

  constructor(private readonly baseUrl: string) {}

  /**
   * Every call carries the signed-in user's Cognito ID token. API Gateway
   * verifies it before the backend runs; the backend takes the user's id and
   * email only from that verified token.
   */
  private async request<T>(path: string, init?: RequestInit, retried = false): Promise<T> {
    const token = await idToken(retried);
    if (!token) throw new ApiError("Sign in to continue.", 401);
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl.replace(/\/$/, "")}${path}`, {
        ...init,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...(init?.headers ?? {}) },
      });
    } catch {
      throw new ApiError("Can't reach Fog Mode right now. Check your connection and try again.", 0);
    }
    // An expired or revoked token: refresh once, then give up and sign out.
    if (res.status === 401 && !retried) return this.request<T>(path, init, true);
    if (res.status === 401) {
      await signOut();
      throw new ApiError("Your session ended. Sign in again.", 401);
    }
    const body = (await res.json().catch(() => ({}))) as {
      data?: T;
      error?: { message?: string; fieldErrors?: Record<string, string> };
    };
    if (!res.ok) {
      throw new ApiError(body.error?.message ?? `Request failed (${res.status})`, res.status, body.error?.fieldErrors);
    }
    return body.data as T;
  }

  getAccount() {
    return this.request<AccountView>("/me");
  }
  savePreferences(prefs: NotificationCategoryPrefs) {
    return this.request<AccountView>("/me/preferences", { method: "PUT", body: JSON.stringify(prefs) });
  }
  enableEmailAlerts() {
    return this.request<AccountView>("/me/email-alerts", { method: "POST", body: JSON.stringify({ consent: true }) });
  }
  disableEmailAlerts() {
    return this.request<AccountView>("/me/email-alerts", { method: "DELETE" });
  }
  async sendTestEmail() {
    await this.request<{ queued: boolean }>("/me/email-alerts/test", { method: "POST" });
  }

  listJourneys() {
    return this.request<JourneySummary[]>("/journeys");
  }
  getJourney(id: string) {
    return this.request<JourneyDetail>(`/journeys/${encodeURIComponent(id)}`);
  }
  createJourney(input: JourneyInput) {
    return this.request<Journey>("/journeys", { method: "POST", body: JSON.stringify(input) });
  }
  updateJourney(id: string, input: JourneyInput) {
    return this.request<Journey>(`/journeys/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(input) });
  }
  cancelJourney(id: string) {
    return this.request<Journey>(`/journeys/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify({ status: "CANCELLED" }),
    });
  }
  async deleteJourney(id: string) {
    await this.request<void>(`/journeys/${encodeURIComponent(id)}`, { method: "DELETE" });
  }
  async listAlerts(query?: AlertQuery): Promise<AlertRecord[]> {
    if (query?.journeyId) {
      return this.request<AlertRecord[]>(`/journeys/${encodeURIComponent(query.journeyId)}/alerts`);
    }
    const journeys = await this.listJourneys();
    const all = await Promise.all(journeys.map((j) => this.listAlerts({ journeyId: j.journey.id })));
    return all.flat().filter((a) => query?.includeSuppressed || a.alertStatus === "SENT");
  }
  async markAlertsRead(ids?: string[]) {
    await this.request<void>("/alerts/read", { method: "POST", body: JSON.stringify({ alertIds: ids ?? "ALL" }) });
  }
  async chat(journeyId: string, message: string, context?: DisclosureContext) {
    const reply = await this.request<ChatMessage>("/ai/chat", { method: "POST", body: JSON.stringify({ journeyId, message, ...(context ? { context } : {}) }) });
    return { ...reply, source: "ai" as const };
  }
  refreshJourney(id: string) {
    // The backend answers within its own 15 s limit; this stops the button ever spinning forever.
    return this.request<RefreshResult>(`/journeys/${encodeURIComponent(id)}/refresh`, { method: "POST", signal: AbortSignal.timeout(30_000) });
  }
  getAlternatives(id: string) {
    return this.request<{ result: RecoveryResult | null }>(`/journeys/${encodeURIComponent(id)}/alternatives`);
  }
  findAlternatives(id: string) {
    // Up to 4 RailRadar calls on the server, within API Gateway's 30 s limit.
    return this.request<{ result: RecoveryResult }>(`/journeys/${encodeURIComponent(id)}/alternatives`, { method: "POST", signal: AbortSignal.timeout(35_000) });
  }
  lookupTrain(trainNumber: string) {
    return this.request<TrainLookup>(`/trains/${encodeURIComponent(trainNumber)}`);
  }
  async simulate(): Promise<SimulationResult> {
    throw new ApiError("Simulation is only available with demo data.", 400);
  }
  async monitoringTick() {
    // The backend dispatcher runs on EventBridge Scheduler; nothing to do here.
  }
  async resetDemo() {
    throw new ApiError("Demo reset is only available with demo data.", 400);
  }
}
