import type { ReactNode } from "react";

// the ticket booth: a stub of art on the left, the form on the right
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto grid max-w-5xl gap-0 px-4 py-12 sm:px-6 md:grid-cols-[1fr_1.15fr] md:py-20">
      <div className="bg-cobalt text-card border-ink shadow-print relative hidden overflow-hidden rounded-l-[3px] border-2 border-r-0 p-8 md:block">
        <div className="halftone absolute inset-0 opacity-40" aria-hidden />
        <div className="relative flex h-full flex-col justify-between gap-10">
          <p className="font-mono text-[11px] font-bold tracking-[0.25em] uppercase">
            Admit one · The bazaar
          </p>
          <p className="font-display text-5xl leading-[0.9] font-black italic">
            Make
            <br />
            something,
            <br />
            <span className="text-marigold">sell</span> it,
            <br />
            get paid.
          </p>
          <div className="flex items-center gap-3">
            <span className="bg-rose border-ink size-10 -rotate-12 rounded-full border-2" />
            <span className="bg-marigold border-ink size-10 rotate-6 border-2" />
            <span className="bg-mint border-ink size-10 rounded-[3px] border-2" />
          </div>
        </div>
      </div>
      <div className="bg-card border-ink shadow-print rounded-[3px] border-2 p-6 sm:p-10 md:rounded-l-none md:border-l-2 md:border-l-dashed">
        {children}
      </div>
    </div>
  );
}
