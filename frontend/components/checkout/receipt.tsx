import type { CheckoutLine, CustomerTotals } from "@/types/api";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { formatDateTime, formatMoney } from "@/lib/format";

// totals exactly as the server sent them
export function TotalsLines({
  totals,
  currency,
  big = false,
}: {
  totals: CustomerTotals;
  currency: string;
  big?: boolean;
}) {
  return (
    <dl className="space-y-1 font-mono text-sm">
      <div className="flex justify-between">
        <dt>Items</dt>
        <dd>{formatMoney(totals.itemsSubtotalPaise, currency)}</dd>
      </div>
      {totals.discountPaise > 0 && (
        <div className="text-mint flex justify-between font-bold">
          <dt>Discount</dt>
          <dd>−{formatMoney(totals.discountPaise, currency)}</dd>
        </div>
      )}
      <div className="flex justify-between">
        <dt>Shipping</dt>
        <dd>{totals.shippingPaise ? formatMoney(totals.shippingPaise, currency) : "Free"}</dd>
      </div>
      <div className="text-ink-faint flex justify-between text-xs">
        <dt>incl. GST</dt>
        <dd>{formatMoney(totals.taxPaise, currency)}</dd>
      </div>
      <div className="border-ink mt-2 flex items-baseline justify-between border-t-2 border-dashed pt-2">
        <dt className="font-bold uppercase">Total</dt>
        <dd className={cn("font-display font-black", big ? "text-4xl" : "text-2xl")}>
          {formatMoney(totals.totalPaise, currency)}
        </dd>
      </div>
    </dl>
  );
}

// one stall's part of the checkout, printed like a till receipt
export function StoreReceipt({
  storeName,
  items,
  totals,
  coupon,
  currency,
  footer,
  className,
}: {
  storeName: string;
  items: readonly CheckoutLine[];
  totals: CustomerTotals;
  coupon: { readonly code: string; readonly discountPaise: number } | null;
  currency: string;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("receipt px-5 pt-5 pb-9", className)}>
      <p className="font-display text-center text-xl font-black italic">{storeName}</p>
      <p className="text-ink-faint text-center font-mono text-[10px] tracking-[0.25em] uppercase">
        till receipt
      </p>
      <div className="dotted-rule my-3" />
      <ul className="space-y-2 font-mono text-sm">
        {items.map((item, index) => (
          <li key={`${item.productId}-${item.sku ?? item.slotStart ?? index}`}>
            <div className="flex justify-between gap-3">
              <span className="min-w-0">
                {item.quantity} × {item.title}
              </span>
              <span className="shrink-0">{formatMoney(item.lineTotalPaise, currency)}</span>
            </div>
            {(item.variantTitle || item.slotStart) && (
              <p className="text-ink-faint text-xs">
                {item.variantTitle ?? `slot ${formatDateTime(item.slotStart)}`}
              </p>
            )}
          </li>
        ))}
      </ul>
      {coupon && (
        <p className="bg-mint-soft mt-3 inline-block -rotate-1 px-2 py-0.5 font-mono text-xs font-bold">
          COUPON {coupon.code} −{formatMoney(coupon.discountPaise, currency)}
        </p>
      )}
      <div className="dotted-rule my-3" />
      <TotalsLines totals={totals} currency={currency} />
      {footer}
    </div>
  );
}
