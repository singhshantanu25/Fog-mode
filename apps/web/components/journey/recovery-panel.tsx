"use client";

import { useState } from "react";
import { ArrowRight, ChevronDown, CircleAlert, Loader2, Radio, Route, Search, TrainFront } from "lucide-react";
import type { CandidateCheck, RecoveryCandidate, RecoveryResult, RiskAssessment } from "@fog-mode/shared";
import { Button } from "@/components/ui/button";
import { useAlternatives, useFindAlternatives } from "@/hooks/use-fog-mode";
import { formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * "If you miss the connection": alternatives from the change station to the
 * destination, as the backend found and checked them. Every train and time
 * here comes from RailRadar through the backend; this panel only shows them.
 * There is no booking button: Fog Mode checks neither seats nor tickets.
 */

const STATUS_TEXT: Record<CandidateCheck["status"], { label: string; tone: string }> = {
  FEASIBLE: { label: "Can be caught", tone: "bg-clear-tint text-clear" },
  TIGHT: { label: "Tight", tone: "bg-watch-tint text-watch" },
  NOT_FEASIBLE: { label: "Can't be caught", tone: "bg-mist-200 text-mist-800" },
};

const OUTCOME_TEXT: Record<RecoveryResult["outcome"], string> = {
  FOUND: "",
  NONE_FEASIBLE: "RailRadar listed trains, but none leaves late enough for you to catch it.",
  NO_RESULTS: "RailRadar found no trains from your change station to your destination in that window.",
  QUOTA_BLOCKED: "The search didn't run.",
  PROVIDER_ERROR: "RailRadar couldn't answer the search.",
  UNAVAILABLE: "Alternative search isn't available for this journey.",
};

function DataBadge({ check, candidate }: { check: CandidateCheck; candidate: RecoveryCandidate }) {
  const live = candidate.legs[0]?.live;
  if (check.dataKind === "LIVE_VERIFIED" && live) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-mist-200 px-2 py-0.5 text-[11px] font-semibold text-foreground">
        <Radio className="size-3" /> {live.status === "RUNNING" ? `live, checked ${formatTime(live.checkedAt)}` : `not started, checked ${formatTime(live.checkedAt)}`}
      </span>
    );
  }
  return <span className="rounded-full bg-mist-200 px-2 py-0.5 text-[11px] font-semibold text-mist-800">timetable</span>;
}

function OptionRow({ candidate, check, open, onToggle }: { candidate: RecoveryCandidate; check: CandidateCheck; open: boolean; onToggle: () => void }) {
  const first = candidate.legs[0]!;
  const last = candidate.legs[candidate.legs.length - 1]!;
  const s = STATUS_TEXT[check.status];
  return (
    <li className="rounded-xl border border-border bg-white">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3.5">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-baseline gap-x-2 text-sm font-bold">
            <span className="font-mono tabular">{candidate.legs.map((l) => l.trainNumber).join(" + ")}</span>
            <span className="truncate font-medium text-muted-foreground">{first.trainName}</span>
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-1.5 font-mono text-sm tabular">
            {formatTime(first.departure)} <ArrowRight className="size-3.5 text-muted-foreground" /> {formatTime(check.finalArrival)}
            <span className="whitespace-nowrap font-sans text-xs text-muted-foreground">
              {check.changes ? `${check.changes} change${check.changes > 1 ? "s" : ""}` : "direct"}
              {check.finalArrivalBasis === "timetable" ? "" : check.finalArrivalBasis === "live" ? ", live delay counted" : ", RailRadar's expected delay counted"}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", s.tone)}>{s.label}</span>
          <DataBadge check={check} candidate={candidate} />
        </div>
        <Button variant="secondary" size="sm" onClick={onToggle} aria-expanded={open}>
          {open ? "Hide" : "View alternative"} <ChevronDown className={cn("transition-transform", open && "rotate-180")} />
        </Button>
      </div>
      {open ? (
        <div className="border-t border-border px-3.5 pb-3.5 pt-3 text-sm">
          <ol className="flex flex-col gap-2.5">
            {candidate.legs.map((l, i) => (
              <li key={`${l.trainNumber}-${i}`} className="flex flex-col gap-0.5">
                <span className="flex items-center gap-1.5 font-semibold">
                  <TrainFront className="size-3.5 text-muted-foreground" /> {l.trainNumber} {l.trainName}
                </span>
                <span className="pl-5 font-mono text-[13px] tabular text-muted-foreground">
                  {l.from.name} {formatTime(l.departure)} → {l.to.name} {formatTime(l.arrival)}
                </span>
                {l.live ? (
                  <span className="pl-5 text-xs text-muted-foreground">
                    RailRadar live check at {formatTime(l.live.checkedAt)}: {l.live.status.toLowerCase().replace("_", " ")}
                    {typeof l.live.delayMinutes === "number" ? `, ${l.live.delayMinutes} min late` : ""}
                    {l.live.providerUpdatedAt ? ` (RailRadar updated ${formatTime(l.live.providerUpdatedAt)})` : ""}
                  </span>
                ) : null}
                {candidate.transfers[i] ? (
                  <span className="pl-5 text-xs text-muted-foreground">
                    Change at {candidate.transfers[i]!.station.name || candidate.transfers[i]!.station.code}
                    {typeof candidate.transfers[i]!.waitMinutes === "number" ? `, ${candidate.transfers[i]!.waitMinutes} min timetabled wait` : ""}
                    {candidate.transfers[i]!.provider?.connectionProbability !== undefined
                      ? `; RailRadar rates this change ${candidate.transfers[i]!.provider!.connectionProbability}%`
                      : ""}
                  </span>
                ) : null}
              </li>
            ))}
          </ol>
          {check.reasons.length ? (
            <ul className="mt-3 flex flex-col gap-1 text-xs text-muted-foreground">
              {check.reasons.map((r) => (
                <li key={r} className="flex gap-1.5">
                  <CircleAlert className="mt-px size-3.5 shrink-0" /> {r}
                </li>
              ))}
            </ul>
          ) : null}
          <p className="mt-3 text-xs text-muted-foreground">
            Arrives {last.to.name} about {formatTime(check.finalArrival)} IST. Fog Mode hasn&apos;t checked seats or tickets: book through IRCTC or at the station, and check NTES before you rely on it.
          </p>
        </div>
      ) : null}
    </li>
  );
}

export function RecoveryPanel({ journeyId, assessment, live }: { journeyId: string; assessment: RiskAssessment; live: boolean }) {
  const atRisk = assessment.state === "AT_RISK" || assessment.state === "CRITICAL" || Boolean(assessment.disruption);
  const q = useAlternatives(journeyId, live);
  const find = useFindAlternatives(journeyId);
  const [open, setOpen] = useState<string | null>(null);
  const [showRejected, setShowRejected] = useState(false);
  const result = q.data?.result ?? null;
  if (!live) return null;
  if (!atRisk && !result) {
    // Connection on track: keep it to one line, with the button for a passenger who wants a plan B anyway.
    return (
      <section className="panel flex flex-wrap items-center justify-between gap-3 p-4" aria-label="Alternatives if you miss the connection">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Route className="size-4 shrink-0" /> Fog Mode looks for later trains by itself if this connection becomes at risk.
        </p>
        <Button variant="secondary" size="sm" disabled={find.isPending} onClick={() => find.mutate()}>
          {find.isPending ? <Loader2 className="animate-spin" /> : <Search />} Find alternatives
        </Button>
        {find.isError ? <p className="w-full text-sm text-critical">{(find.error as Error).message}</p> : null}
      </section>
    );
  }

  const byId = new Map(result?.candidates.map((c) => [c.id, c]) ?? []);
  const usable = result?.checks.filter((c) => c.status !== "NOT_FEASIBLE") ?? [];
  const rejected = result?.checks.filter((c) => c.status === "NOT_FEASIBLE") ?? [];
  const fresh = result ? Date.parse(result.freshUntil) > Date.now() : false;

  return (
    <section className="panel p-5" aria-label="Alternatives if you miss the connection">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="flex items-center gap-2 text-base font-bold">
          <Route className="size-4" /> If you miss the connection
        </h2>
        <Button variant="secondary" size="sm" disabled={find.isPending} onClick={() => find.mutate()}>
          {find.isPending ? <Loader2 className="animate-spin" /> : <Search />}
          {result && fresh ? "Search again" : "Find alternatives"}
        </Button>
      </div>
      {result ? (
        <p className="text-sm text-muted-foreground">
          Earliest you could board another train: <strong className="font-mono tabular text-foreground">{formatTime(result.earliest.at)}</strong> (predicted arrival{" "}
          {formatTime(result.earliest.predictedArrival)} + {result.earliest.transferMinutes} min change + {result.earliest.safetyBufferMinutes} min margin).
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          No search yet. Fog Mode searches RailRadar for later trains from your change station when the connection is at risk, or when you
          press Find alternatives.
        </p>
      )}
      {find.isError ? <p className="mt-2 text-sm text-critical">{(find.error as Error).message}</p> : null}

      {result ? (
        <>
          {result.outcome !== "FOUND" ? (
            <p className="mt-3 rounded-lg bg-mist-100 px-3 py-2 text-sm">
              {OUTCOME_TEXT[result.outcome]} {result.note ?? ""}
            </p>
          ) : null}
          {usable.length ? (
            <ul className="mt-4 flex flex-col gap-2.5">
              {usable.slice(0, 3).map((c) => (
                <OptionRow key={c.candidateId} candidate={byId.get(c.candidateId)!} check={c} open={open === c.candidateId} onToggle={() => setOpen(open === c.candidateId ? null : c.candidateId)} />
              ))}
            </ul>
          ) : null}
          {rejected.length ? (
            <div className="mt-3">
              <button type="button" className="text-xs font-medium text-link hover:underline" onClick={() => setShowRejected(!showRejected)}>
                {showRejected ? "Hide" : "Show"} {rejected.length} train{rejected.length > 1 ? "s" : ""} you couldn&apos;t catch
              </button>
              {showRejected ? (
                <ul className="mt-2 flex flex-col gap-2">
                  {rejected.slice(0, 6).map((c) => (
                    <OptionRow key={c.candidateId} candidate={byId.get(c.candidateId)!} check={c} open={open === c.candidateId} onToggle={() => setOpen(open === c.candidateId ? null : c.candidateId)} />
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          <p className="mt-4 text-xs text-muted-foreground">
            Searched {formatTime(result.searchedAt)} IST with RailRadar
            {result.sources.includes("JOURNEY_PLAN") ? "'s journey planner" : result.sources.includes("TRAINS_BETWEEN") ? "'s timetable" : ""}
            {result.fromCache ? " (a search from the last 30 minutes, reused)" : ""}. Your booked journey hasn&apos;t changed. RailRadar is an independent service, not Indian Railways.
          </p>
        </>
      ) : null}
    </section>
  );
}
