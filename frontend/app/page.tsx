import Link from "next/link";
import { Card } from "@/components/ui/card";

const capabilities = [
  {
    title: "Hybrid marketplace",
    body: "Physical goods, digital downloads and bookable services from many sellers in one checkout.",
  },
  {
    title: "Payment orchestration",
    body: "Provider-independent payments with Razorpay and Stripe adapters, idempotent requests and verified webhooks.",
  },
  {
    title: "Double-entry ledger",
    body: "Every rupee is tracked in integer paise across balanced, immutable journals. Seller balances are derived from the ledger.",
  },
  {
    title: "Settlements & reconciliation",
    body: "Commission-aware seller payouts, transfer tracking, and automated matching against provider records.",
  },
] as const;

const flow = ["Checkout", "Payment", "Webhook", "Ledger", "Settlement", "Reconciliation"] as const;

export default function HomePage() {
  return (
    <>
      <section className="border-ink-200 border-b bg-white">
        <div className="mx-auto max-w-6xl px-6 py-20 sm:py-24">
          <p className="border-brand-100 bg-brand-50 text-brand-700 inline-flex rounded-full border px-3 py-1 text-xs font-medium">
            In development · Foundation phase
          </p>
          <h1 className="text-ink-950 mt-6 max-w-3xl text-4xl font-semibold tracking-tight sm:text-5xl">
            Marketplace commerce with payments you can account for.
          </h1>
          <p className="text-ink-700 mt-5 max-w-2xl text-lg leading-relaxed">
            PayFlow connects customers, sellers and payment providers through one orchestration
            layer. Every charge, refund and payout is backed by a double-entry ledger.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              href="/status"
              className="bg-ink-950 hover:bg-ink-900 rounded-lg px-4 py-2.5 text-sm font-medium text-white transition-colors"
            >
              View system status
            </Link>
            <a
              href="#platform"
              className="border-ink-300 text-ink-900 hover:bg-ink-50 rounded-lg border bg-white px-4 py-2.5 text-sm font-medium transition-colors"
            >
              Explore the platform
            </a>
          </div>

          <ol
            aria-label="Money movement lifecycle"
            className="mt-14 flex flex-wrap items-center gap-x-2 gap-y-3 text-sm"
          >
            {flow.map((step, index) => (
              <li key={step} className="flex items-center gap-2">
                <span className="border-ink-200 bg-ink-50 text-ink-700 rounded-md border px-2.5 py-1 font-mono text-xs">
                  {step}
                </span>
                {index < flow.length - 1 && (
                  <span aria-hidden className="text-ink-300">
                    →
                  </span>
                )}
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section id="platform" className="mx-auto max-w-6xl scroll-mt-20 px-6 py-16">
        <h2 className="text-ink-950 text-2xl font-semibold tracking-tight">The platform</h2>
        <p className="text-ink-700 mt-2 max-w-2xl">
          Built as a modular monolith with a functional core. Correctness and failure handling come
          first.
        </p>
        <div className="mt-8 grid gap-4 sm:grid-cols-2">
          {capabilities.map((capability) => (
            <Card key={capability.title} className="p-6">
              <h3 className="text-ink-950 font-semibold">{capability.title}</h3>
              <p className="text-ink-700 mt-2 text-sm leading-relaxed">{capability.body}</p>
            </Card>
          ))}
        </div>
      </section>
    </>
  );
}
