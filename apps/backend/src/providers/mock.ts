import { addMinutes } from "@fog-mode/shared";
import type { RunRequest, TrainDataProvider, TrainRunSnapshot } from "./types";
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

  constructor(private readonly clock: () => string = () => new Date().toISOString()) {}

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
  failNext(trainNumber: string, error: ProviderError) {
    this.failures.set(trainNumber, error);
  }

  async getRun(req: RunRequest): Promise<TrainRunSnapshot> {
    this.calls.push(req);
    const failure = this.failures.get(req.trainNumber);
    if (failure) {
      this.failures.delete(req.trainNumber);
      throw failure;
    }
    const now = this.clock();
    const delay = this.delays.get(req.trainNumber) ?? 0;
    const patch = this.patches.get(req.trainNumber) ?? {};
    this.patches.delete(req.trainNumber);
    return {
      provider: this.name,
      trainNumber: req.trainNumber,
      trainName: `Mock train ${req.trainNumber}`,
      startDate: req.scheduledAt.slice(0, 10),
      providerUpdatedAt: now,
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
      ],
      ...patch,
    };
  }
}
