"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Ban, Ellipsis, ExternalLink, MessageCircleQuestion, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { Journey } from "@fog-mode/shared";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown";
import { ConfirmDialog } from "@/components/ui/misc";
import { useCancelJourney, useDeleteJourney } from "@/hooks/use-fog-mode";
import { useUI } from "@/lib/ui-store";
import { cn } from "@/lib/utils";

/** The "more" menu for a journey, with its confirmations. */
export function JourneyActionsMenu({
  journey: j,
  showOpen = true,
  afterDelete,
  className,
}: {
  journey: Journey;
  showOpen?: boolean;
  afterDelete?: () => void;
  className?: string;
}) {
  const router = useRouter();
  const ui = useUI();
  const cancel = useCancelJourney();
  const del = useDeleteJourney();
  const [confirm, setConfirm] = useState<"cancel" | "delete" | null>(null);
  const active = j.status === "MONITORING";

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`More actions for ${j.firstTrain.boardingStation.name} to ${j.secondTrain.destination.name}`}
          onClick={(e) => e.stopPropagation()}
          className={cn(
            "grid size-9 cursor-pointer place-items-center rounded-lg text-muted-foreground transition hover:bg-surface-hover hover:text-foreground active:scale-95 data-[state=open]:bg-surface-hover data-[state=open]:text-foreground",
            className,
          )}
        >
          <Ellipsis className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
          {showOpen ? (
            <DropdownMenuItem asChild>
              <Link href={`/journeys/detail/?id=${j.id}`}>
                <ExternalLink /> Open journey
              </Link>
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            onSelect={() => {
              ui.setFocusJourneyId(j.id);
              ui.setAssistantOpen(true);
            }}
          >
            <MessageCircleQuestion /> Ask the assistant
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href={`/journeys/edit/?id=${j.id}`}>
              <Pencil /> Edit journey
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {active ? (
            <DropdownMenuItem onSelect={() => setConfirm("cancel")}>
              <Ban /> Stop monitoring
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem tone="danger" onSelect={() => setConfirm("delete")}>
            <Trash2 /> Delete journey
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <ConfirmDialog
        open={confirm === "cancel"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Stop monitoring this journey?"
        description="We'll stop checking train updates and won't send any more alerts for it. You can still see its history."
        confirmLabel="Stop monitoring"
        pending={cancel.isPending}
        onConfirm={() =>
          cancel
            .mutateAsync(j.id)
            .then(() => {
              setConfirm(null);
              toast("Monitoring stopped", { description: "No more alerts will be sent for this journey." });
            })
            .catch((e: Error) => toast.error(e.message))
        }
      />
      <ConfirmDialog
        open={confirm === "delete"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Delete this journey?"
        description="The journey, its train updates and its alert history are removed permanently. This can't be undone."
        confirmLabel="Delete journey"
        pending={del.isPending}
        onConfirm={() =>
          // mutateAsync, not mutate: the page showing this journey unmounts
          // once it's gone, and mutate's callbacks would never run.
          del
            .mutateAsync(j.id)
            .then(() => {
              setConfirm(null);
              toast("Journey deleted");
              if (afterDelete) afterDelete();
              else router.push("/dashboard/");
            })
            .catch((e: Error) => toast.error(e.message))
        }
      />
    </>
  );
}
