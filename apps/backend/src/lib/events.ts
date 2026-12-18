import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";
import type { DomainEvent } from "@fog-mode/event-contracts";

export interface EventPublisher {
  publish(events: DomainEvent[]): Promise<void>;
}

/**
 * Puts domain events on FogModeEventBus. EventBridge's `source` is the
 * producer and `detail-type` is the event type, so rules can match on it.
 * PutEvents can partially fail; any failed entry throws so the caller's
 * Lambda retries instead of silently dropping an event.
 */
export class EventBridgePublisher implements EventPublisher {
  constructor(
    private readonly busName: string,
    private readonly client = new EventBridgeClient({}),
  ) {}

  async publish(events: DomainEvent[]): Promise<void> {
    for (let i = 0; i < events.length; i += 10) {
      const batch = events.slice(i, i + 10);
      const res = await this.client.send(
        new PutEventsCommand({
          Entries: batch.map((e) => ({
            EventBusName: this.busName,
            Source: e.source,
            DetailType: e.eventType,
            Detail: JSON.stringify(e),
            Time: new Date(e.occurredAt),
          })),
        }),
      );
      if (res.FailedEntryCount) {
        const reasons = (res.Entries ?? []).filter((x) => x.ErrorCode).map((x) => `${x.ErrorCode}: ${x.ErrorMessage}`);
        throw new Error(`EventBridge rejected ${res.FailedEntryCount} event(s): ${reasons.join("; ")}`);
      }
    }
  }
}

/** Collects events in memory. For unit tests only. */
export class RecordingPublisher implements EventPublisher {
  readonly published: DomainEvent[] = [];
  async publish(events: DomainEvent[]): Promise<void> {
    this.published.push(...events);
  }
}
