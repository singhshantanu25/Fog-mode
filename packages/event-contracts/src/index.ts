/**
 * Domain event envelope (Phase 5). Payload schemas are added per event when
 * the EventBridge flows are implemented. Never put passenger contact details
 * in an event: pass the journeyId and look details up in DynamoDB.
 */
export type DomainEventType =
  | "JourneyCreated"
  | "JourneyUpdated"
  | "TrainStatusCheckRequested"
  | "TrainStatusUpdated"
  | "TrainStatusUnavailable"
  | "TrainDataBecameStale"
  | "PlatformChanged"
  | "RiskRecalculated"
  | "ConnectionRiskChanged"
  | "NotificationRequested"
  | "NotificationSent"
  | "JourneyCompleted";

export interface DomainEvent<TPayload = Record<string, unknown>> {
  eventId: string;
  eventType: DomainEventType;
  occurredAt: string;
  source: `fog-mode.${string}`;
  version: 1;
  journeyId: string;
  payload: TPayload;
}
