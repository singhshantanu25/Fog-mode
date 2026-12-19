import { addMinutes } from "@fog-mode/shared";
import type { ProviderResponseInfo, RateLimitInfo, RunRequest, TrainDataProvider, TrainRunSnapshot } from "./types";
import { ProviderError } from "./types";

/**
 * MOCK PROVIDER: invented data for local development and automated tests.
 * It never calls a railway service. Its name is "MOCK" so anything it
 * produces is visibly not live data. Production deploys use RailRadar.
 */
export class MockTrainProvider implements TrainDataProvider {
  readonly name = "MOCK";
  readonly calls: RunRequest[] = [];
  private delays = new Map<string, number>();
  private platforms = new Map<string, string>();
  private failures = new Map<string, ProviderError>();
  private failureInfo = new Map<string, { status: number; rateLimit: RateLimitInfo }>();
  private providerTimes = new Map<string, string>();
  private responses: ProviderResponseInfo[] = [];
  /** Rate-limit headers the mock pretends RailRadar sent on each successful response. */
  rateLimit: RateLimitInfo = {};
  /** Milliseconds each call takes, to let tests overlap calls. */
  latencyMs = 0;

  constructor(private readonly clock: () => string = () => new Date().toISOString()) {}

  get callsMade() {
    return this.calls.length;
  }
  drainResponses() {
    const out = this.responses;
    this.responses = [];
    return out;
  }
  private extraStops = new Map<string, Array<{ stationCode: string; scheduledArrival: string }>>();
  /** Tests only: the run also calls at this station (RailRadar returns the whole route). */
  addStop(trainNumber: string, stationCode: string, scheduledArrival: string) {
    this.extraStops.set(trainNumber, [...(this.extraStops.get(trainNumber) ?? []), { stationCode, scheduledArrival }]);
  }
  /** Keep reporting this provider update time (as RailRadar does when nothing new came in). */
  setProviderUpdatedAt(trainNumber: string, iso: string | undefined) {
    if (iso) this.providerTimes.set(trainNumber, iso);
    else this.providerTimes.delete(trainNumber);
  }

  setDelay(trainNumber: string, minutes: number) {
    this.delays.set(trainNumber, minutes);
  }
  setPlatform(trainNumber: string, stationCode: string, platform: string) {
    this.platforms.set(`${trainNumber}#${stationCode}`, platform);
  }
  private patches = new Map<string, Partial<TrainRunSnapshot>>();
  /** Tests only: overwrite fields of the next snapshot (e.g. a bad timestamp). */
  patchNext(trainNumber: string, patch: Partial<TrainRunSnapshot>) {
    this.patches.set(trainNumber, patch);
  }
  failNext(trainNumber: string, error: ProviderError, response?: { status: number; rateLimit?: RateLimitInfo }) {
    this.failures.set(trainNumber, error);
    if (response) this.failureInfo.set(trainNumber, { status: response.status, rateLimit: response.rateLimit ?? {} });
  }

  /** A view with its own call count and responses; every call is still recorded in `calls`. */
  fork(): TrainDataProvider {
    const sink: ProviderResponseInfo[] = [];
    let made = 0;
    return {
      name: this.name,
      get callsMade() {
        return made;
      },
      drainResponses: () => sink.splice(0, sink.length),
      getRun: (req) => {
        made++;
        return this.getRun(req, sink);
      },
    };
  }

  async getRun(req: RunRequest, sink: ProviderResponseInfo[] = this.responses): Promise<TrainRunSnapshot> {
    this.calls.push(req);
    if (this.latencyMs) await new Promise((r) => setTimeout(r, this.latencyMs));
    const failure = this.failures.get(req.trainNumber);
    if (failure) {
      this.failures.delete(req.trainNumber);
      const info = this.failureInfo.get(req.trainNumber);
      this.failureInfo.delete(req.trainNumber);
      if (info) sink.push({ status: info.status, at: this.clock(), rateLimit: info.rateLimit });
      throw failure;
    }
    const now = this.clock();
    sink.push({ status: 200, at: now, rateLimit: { ...this.rateLimit } });
    const delay = this.delays.get(req.trainNumber) ?? 0;
    const patch = this.patches.get(req.trainNumber) ?? {};
    this.patches.delete(req.trainNumber);
    return {
      provider: this.name,
      trainNumber: req.trainNumber,
      trainName: `Mock train ${req.trainNumber}`,
      startDate: req.scheduledAt.slice(0, 10),
      providerUpdatedAt: this.providerTimes.get(req.trainNumber) ?? now,
      fetchedAt: now,
      isLive: true,
      delayMinutes: delay,
      stops: [
        {
          stationCode: req.stationCode,
          scheduledArrival: req.scheduledAt,
          scheduledDeparture: addMinutes(req.scheduledAt, 5),
          platform: this.platforms.get(`${req.trainNumber}#${req.stationCode}`),
          status: "upcoming",
        },
        ...(this.extraStops.get(req.trainNumber) ?? []).map((x) => ({
          stationCode: x.stationCode,
          scheduledArrival: x.scheduledArrival,
          scheduledDeparture: addMinutes(x.scheduledArrival, 5),
          platform: this.platforms.get(`${req.trainNumber}#${x.stationCode}`),
          status: "upcoming",
        })),
      ],
      ...patch,
    };
  }
}
