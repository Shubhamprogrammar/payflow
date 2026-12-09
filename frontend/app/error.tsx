"use client";

import { Button, ButtonLink } from "@/components/ui/button";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto flex max-w-2xl flex-col items-center px-6 py-24 text-center">
      <p className="font-display text-7xl font-black italic">Misprint.</p>
      <p className="bg-tomato text-card border-ink mt-4 rotate-1 border-2 px-3 py-1 font-mono text-xs font-bold tracking-[0.2em] uppercase">
        The press jammed
      </p>
      <p className="text-ink-soft mt-6">Something went wrong while printing this page.</p>
      {error.digest && <p className="text-ink-faint mt-2 font-mono text-xs">Ref {error.digest}</p>}
      <div className="mt-8 flex gap-3">
        <Button tone="ink" onClick={reset}>
          Try again
        </Button>
        <ButtonLink href="/" tone="paper">
          Front page
        </ButtonLink>
      </div>
    </div>
  );
}
