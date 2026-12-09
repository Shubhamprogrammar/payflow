import type { Product } from "@/types/api";
import Link from "next/link";
import { ProductCard } from "@/components/shop/product-card";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import { env } from "@/lib/env";
import { fetchProducts } from "@/services/catalog";

// always show what is newest on the board
export const dynamic = "force-dynamic";

const ticker = [
  "Handmade goods",
  "Instant downloads",
  "Book a session",
  "One basket, many sellers",
  "Every rupee written twice",
  "Sellers paid from the ledger",
  "Razorpay & Stripe",
  "Refunds that add up",
];

const aisles = [
  {
    type: "PHYSICAL",
    title: "Goods",
    glyph: "▲",
    body: "Shirts, mugs, prints and parcels, shipped by the people who made them.",
    tone: "bg-marigold",
    tilt: "-rotate-2",
  },
  {
    type: "DIGITAL",
    title: "Downloads",
    glyph: "◆",
    body: "Templates, e-books, presets and courses. Pay once, download right away.",
    tone: "bg-cobalt text-card",
    tilt: "rotate-1",
  },
  {
    type: "SERVICE",
    title: "Services",
    glyph: "●",
    body: "Lessons, consults and repairs. Pick a free slot from the seller's diary.",
    tone: "bg-rose",
    tilt: "-rotate-1",
  },
] as const;

const moneySteps = [
  { step: "01", title: "You pay", body: "One checkout, one payment, even across several stalls." },
  {
    step: "02",
    title: "We check",
    body: "The provider's answer is verified on our side, never in the browser.",
  },
  {
    step: "03",
    title: "We write it down",
    body: "A balanced journal in the double-entry ledger, to the paisa.",
  },
  {
    step: "04",
    title: "Sellers get paid",
    body: "Payouts come from the ledger, after commission and tax.",
  },
];

const loadFresh = async (): Promise<readonly Product[] | null> => {
  try {
    return (await fetchProducts({ sort: "newest", limit: 8 }, env.serverApiUrl)).items;
  } catch {
    return null;
  }
};

export default async function HomePage() {
  const fresh = await loadFresh();

  return (
    <>
      <div className="bg-ink text-paper border-ink overflow-hidden border-b-2 py-2" aria-hidden>
        <div className="marquee-track flex w-max gap-8 font-mono text-xs font-bold tracking-[0.2em] uppercase">
          {[...ticker, ...ticker].map((item, index) => (
            <span key={index} className="flex items-center gap-8">
              {item}
              <span className="text-marigold">✺</span>
            </span>
          ))}
        </div>
      </div>

      <section className="relative overflow-hidden">
        <div className="mx-auto grid max-w-7xl gap-10 px-4 py-16 sm:px-6 md:py-24 lg:grid-cols-[1.3fr_1fr]">
          <div className="relative">
            <p className="bg-marigold border-ink mb-6 inline-block -rotate-2 border-2 px-3 py-1 font-mono text-xs font-bold tracking-[0.2em] uppercase">
              Issue no. 1 · The independent bazaar
            </p>
            <h1 className="font-display text-6xl leading-[0.85] font-black tracking-tight sm:text-7xl lg:text-8xl">
              Small
              <br />
              makers,
              <br />
              <span className="text-cobalt mr-3 italic">one</span>{" "}
              <span className="relative inline-block">
                basket.
                <svg
                  aria-hidden
                  viewBox="0 0 300 20"
                  className="text-rose absolute -bottom-2 left-0 h-4 w-full"
                  preserveAspectRatio="none"
                >
                  <path
                    d="M2 14 Q 75 2 150 12 T 298 8"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="6"
                    strokeLinecap="round"
                  />
                </svg>
              </span>
            </h1>
            <p className="text-ink-soft mt-8 max-w-xl text-lg">
              Things to hold, files to download and time to book, all from independent sellers. Pay
              once. Every stall gets its share, written down to the paisa.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <ButtonLink href="/shop" tone="ink" size="lg">
                Browse the stalls →
              </ButtonLink>
              <ButtonLink href="/account/become-seller" tone="paper" size="lg">
                Open a stall
              </ButtonLink>
            </div>
          </div>

          <div className="relative hidden min-h-[420px] lg:block" aria-hidden>
            <div className="bg-rose border-ink shadow-print-lg absolute top-4 right-10 size-56 rotate-6 rounded-full border-2" />
            <div className="bg-cobalt border-ink shadow-print-lg halftone absolute top-32 left-4 h-52 w-44 -rotate-6 border-2" />
            <div className="bg-marigold border-ink shadow-print-lg absolute right-2 bottom-6 grid h-40 w-64 rotate-3 place-items-center border-2">
              <span className="font-display text-4xl font-black italic">₹ fair & square</span>
            </div>
            <div className="bg-card border-ink shadow-print absolute top-48 right-40 -rotate-12 border-2 border-dashed px-4 py-2 font-mono text-xs font-bold tracking-widest uppercase">
              Paid ✓ Stamped ✓
            </div>
          </div>
        </div>
      </section>

      <section className="border-ink bg-paper-deep border-y-2">
        <div className="mx-auto grid max-w-7xl gap-6 px-4 py-14 sm:px-6 md:grid-cols-3">
          {aisles.map((aisle) => (
            <Link
              key={aisle.type}
              href={`/shop?type=${aisle.type}`}
              className={`border-ink shadow-print hover:shadow-print-lg ${aisle.tone} ${aisle.tilt} group flex flex-col gap-4 rounded-[3px] border-2 p-6 transition-transform hover:rotate-0`}
            >
              <span className="font-display text-5xl" aria-hidden>
                {aisle.glyph}
              </span>
              <h2 className="font-display text-4xl font-black">{aisle.title}</h2>
              <p className="text-sm opacity-90">{aisle.body}</p>
              <span className="mt-auto font-mono text-xs font-bold tracking-widest uppercase group-hover:underline">
                Walk this aisle →
              </span>
            </Link>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-rose font-mono text-xs font-bold tracking-[0.25em] uppercase">
              Just pinned up
            </p>
            <h2 className="font-display text-5xl font-black tracking-tight">Fresh off the press</h2>
          </div>
          <Link href="/shop?sort=newest" className="font-bold underline underline-offset-4">
            See everything →
          </Link>
        </div>
        {fresh === null ? (
          <EmptyState title="The press is warming up">
            We could not reach the catalogue just now. Try again in a moment.
          </EmptyState>
        ) : fresh.length === 0 ? (
          <EmptyState
            title="The board is empty"
            action={
              <ButtonLink href="/account/become-seller" tone="marigold">
                Be the first stall
              </ButtonLink>
            }
          >
            No products are listed yet.
          </EmptyState>
        ) : (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {fresh.map((product, index) => (
              <ProductCard key={product.id} product={product} index={index} />
            ))}
          </div>
        )}
      </section>

      <section className="bg-ink text-paper">
        <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
          <p className="text-marigold font-mono text-xs font-bold tracking-[0.25em] uppercase">
            How money moves
          </p>
          <h2 className="font-display mt-2 max-w-2xl text-5xl font-black tracking-tight">
            Nothing is lost between your basket and their pocket.
          </h2>
          <ol className="mt-10 grid gap-6 md:grid-cols-4">
            {moneySteps.map((item) => (
              <li key={item.step} className="border-paper/30 border-t-2 border-dashed pt-4">
                <p className="text-rose font-mono text-sm font-bold">{item.step}</p>
                <p className="font-display mt-1 text-2xl font-bold">{item.title}</p>
                <p className="text-paper/70 mt-2 text-sm">{item.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-20 sm:px-6">
        <div className="bg-mint text-card border-ink shadow-print-lg relative grid gap-6 overflow-hidden rounded-[3px] border-2 p-8 md:grid-cols-[1fr_auto] md:items-center md:p-12">
          <div className="halftone absolute inset-0 opacity-30" aria-hidden />
          <div className="relative">
            <h2 className="font-display text-5xl font-black tracking-tight">
              Got something to sell?
            </h2>
            <p className="mt-3 max-w-xl">
              Open a stall in minutes. List goods, files or your time. We handle the payments, the
              refunds and the payouts.
            </p>
          </div>
          <ButtonLink href="/account/become-seller" tone="marigold" size="lg" className="relative">
            Open a stall →
          </ButtonLink>
        </div>
      </section>
    </>
  );
}
