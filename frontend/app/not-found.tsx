import { ButtonLink } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="mx-auto flex max-w-2xl flex-col items-center px-6 py-24 text-center">
      <p className="font-display text-[10rem] leading-none font-black italic">
        4<span className="text-rose">0</span>4
      </p>
      <p className="bg-marigold border-ink mt-4 -rotate-2 border-2 px-3 py-1 font-mono text-xs font-bold tracking-[0.2em] uppercase">
        This stall has packed up
      </p>
      <p className="text-ink-soft mt-6">
        The page you were looking for is not on the board. It may have moved or sold out.
      </p>
      <div className="mt-8 flex gap-3">
        <ButtonLink href="/" tone="ink">
          Front page
        </ButtonLink>
        <ButtonLink href="/shop" tone="paper">
          Browse the stalls
        </ButtonLink>
      </div>
    </div>
  );
}
