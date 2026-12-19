import type { AlertRecord, Journey } from "@fog-mode/shared";
import type { JourneyInput } from "@/lib/journey-schema";
import type { AlertQuery, ChatMessage, JourneyDetail, JourneySummary, SimulationResult, TrainLookup } from "@/types/api";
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

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl.replace(/\/$/, "")}${path}`, {
        ...init,
        headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
      });
    } catch {
      throw new ApiError("Can't reach Fog Mode right now. Check your connection and try again.", 0);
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
  async chat(journeyId: string, message: string) {
    const reply = await this.request<ChatMessage>("/ai/chat", { method: "POST", body: JSON.stringify({ journeyId, message }) });
    return { ...reply, source: "ai" as const };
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
