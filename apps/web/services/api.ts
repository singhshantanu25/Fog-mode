import { isDemoRoute } from "./demo/demo-journey";
import type { AlertRecord, DisclosureContext, Journey, RecoveryResult } from "@fog-mode/shared";
import type { JourneyInput } from "@/lib/journey-schema";
import type {
  AlertQuery,
  ChatMessage,
  JourneyDetail,
  JourneySummary,
  RefreshResult,
  SimulationAction,
  SimulationResult,
  SimulationSource,
  TrainLookup,
} from "@/types/api";

/**
 * The single seam between UI and data. Components only talk to this
 * interface, so swapping the demo layer for API Gateway is a config change.
 */
export interface FogModeApi {
  readonly mode: "demo" | "live";
  readonly supportsSimulation: boolean;
  listJourneys(): Promise<JourneySummary[]>;
  getJourney(id: string): Promise<JourneyDetail>;
  createJourney(input: JourneyInput): Promise<Journey>;
  updateJourney(id: string, input: JourneyInput): Promise<Journey>;
  cancelJourney(id: string): Promise<Journey>;
  deleteJourney(id: string): Promise<void>;
  listAlerts(query?: AlertQuery): Promise<AlertRecord[]>;
  /** Mark alerts as read; with no ids, every unread alert. */
  markAlertsRead(ids?: string[]): Promise<void>;
  chat(journeyId: string, message: string, context?: DisclosureContext): Promise<ChatMessage>;
  /** Ask for a fresh railway update now, if the quota allows. */
  refreshJourney(id: string): Promise<RefreshResult>;
  /** The stored result of the last alternative-connection search. Never calls RailRadar. */
  getAlternatives(id: string): Promise<{ result: RecoveryResult | null }>;
  /** "Find alternatives": a search, approved by the backend's quota manager. */
  findAlternatives(id: string): Promise<{ result: RecoveryResult }>;
  /** Identify a train from RailRadar's timetable, through the backend. */
  lookupTrain(trainNumber: string): Promise<TrainLookup>;
  /** Demo-only controls. */
  simulate(journeyId: string, action: SimulationAction, source?: SimulationSource): Promise<SimulationResult>;
  monitoringTick(): Promise<void>;
  resetDemo(): Promise<void>;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly fieldErrors?: Record<string, string>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

let instance: FogModeApi | null = null;
let demoInstance: FogModeApi | null = null;

export async function getApi(): Promise<FogModeApi> {
  // The demo page uses its own browser-only API, never the live one, so the
  // demo journey can't reach the backend and live data can't reach the demo.
  if (isDemoRoute()) {
    if (!demoInstance) {
      const { MockApi } = await import("./mock/mock-api");
      demoInstance = new MockApi();
    }
    return demoInstance;
  }
  if (instance) return instance;
  const base = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  const forceMocks = process.env.NEXT_PUBLIC_USE_MOCKS !== "false";
  if (base && !forceMocks) {
    const { HttpApi } = await import("./http-api");
    instance = new HttpApi(base);
  } else {
    const { MockApi } = await import("./mock/mock-api");
    instance = new MockApi();
  }
  return instance;
}

export function apiModeFromEnv(): "demo" | "live" {
  if (isDemoRoute()) return "demo";
  const base = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  return base && process.env.NEXT_PUBLIC_USE_MOCKS === "false" ? "live" : "demo";
}
