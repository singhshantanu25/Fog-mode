import Link from "next/link";
import { SignalHead } from "@/components/signal/signal";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col items-center justify-center px-6 text-center">
      <SignalHead state="CRITICAL" size="md" />
      <h1 className="mt-6 text-3xl font-extrabold tracking-[-0.02em]">This page isn&apos;t on the line</h1>
      <p className="mt-2 text-base text-muted-foreground">
        The link may be old or mistyped. Your journeys are on the overview.
      </p>
      <div className="mt-6 flex gap-2">
        <Button asChild>
          <Link href="/dashboard/">Go to overview</Link>
        </Button>
        <Button asChild variant="secondary">
          <Link href="/">Home</Link>
        </Button>
      </div>
    </main>
  );
}
