import type { CustomerOrder } from "@/types/api";
import Link from "next/link";
import type { ReactNode } from "react";
import { Stamp } from "@/components/ui/stamp";
import { cn } from "@/lib/cn";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";

function Line({ label, value, strong }: { label: ReactNode; value: ReactNode; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-4", strong && "text-base font-bold")}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

// a small torn receipt for lists
export function MiniReceipt({ order, index = 0 }: { order: CustomerOrder; index?: number }) {
  return (
    <Link
      href={`/account/orders/${order.id}`}
      className={cn(
        "receipt block px-4 pt-4 pb-7 font-mono text-xs drop-shadow-[3px_3px_0_var(--color-ink)] transition-transform hover:-translate-y-1",
        index % 2 ? "rotate-1" : "-rotate-1",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="font-bold tracking-wider">{order.orderNumber}</p>
        <Stamp status={order.status} />
      </div>
      <p className="text-ink-soft mt-1">{order.storeName}</p>
      <div className="dotted-rule my-3" />
      <p className="text-ink-soft">
        {order.items.length} item{order.items.length === 1 ? "" : "s"} ·{" "}
        {formatDate(order.createdAt)}
      </p>
      <p className="font-display mt-1 text-2xl font-black">
        {formatMoney(order.totals.totalPaise, order.currency)}
      </p>
    </Link>
  );
}

// the full order, printed as a till receipt. every number is the server's.
export function OrderReceipt({
  order,
  renderItemAction,
}: {
  order: CustomerOrder;
  renderItemAction?: (item: CustomerOrder["items"][number]) => ReactNode;
}) {
  const money = (paise: number) => formatMoney(paise, order.currency);
  const { totals } = order;
  return (
    <article className="receipt px-6 pt-6 pb-10 font-mono text-sm drop-shadow-[5px_5px_0_var(--color-ink)] sm:px-8">
      <header className="text-center">
        <p className="font-display text-2xl font-black italic">{order.storeName}</p>
        <p className="text-ink-soft mt-1 text-xs tracking-widest uppercase">
          Order {order.orderNumber}
        </p>
        <p className="text-ink-soft text-xs">{formatDateTime(order.createdAt)}</p>
        <div className="mt-3 flex justify-center">
          <Stamp status={order.status} className="px-3 py-1 text-xs" />
        </div>
      </header>

      <div className="dotted-rule my-5" />

      <ul className="space-y-4">
        {order.items.map((item) => (
          <li key={item.id}>
            <div className="flex justify-between gap-4">
              <span className="font-bold">
                {item.quantity} × {item.title}
              </span>
              <span className="tabular-nums">{money(item.lineTotalPaise)}</span>
            </div>
            <div className="text-ink-soft mt-0.5 space-y-0.5 text-xs">
              {item.variantTitle && <p>{item.variantTitle}</p>}
              {item.sku && <p>SKU {item.sku}</p>}
              {item.slotStart && <p>Booked for {formatDateTime(item.slotStart)}</p>}
              <p>
                {money(item.unitPricePaise)} each
                {item.discountPaise > 0 && ` · −${money(item.discountPaise)} off`}
                {item.shippingPaise > 0 && ` · ${money(item.shippingPaise)} shipping`}
              </p>
            </div>
            {renderItemAction && <div className="mt-2">{renderItemAction(item)}</div>}
          </li>
        ))}
      </ul>

      <div className="dotted-rule my-5" />

      <div className="space-y-1.5">
        <Line label="Items" value={money(totals.itemsSubtotalPaise)} />
        {totals.discountPaise > 0 && (
          <Line
            label={`Coupon${order.coupon ? ` ${order.coupon.code}` : ""}`}
            value={`−${money(totals.discountPaise)}`}
          />
        )}
        {totals.shippingPaise > 0 && <Line label="Shipping" value={money(totals.shippingPaise)} />}
        <div className="border-ink my-2 border-t-2 border-double" />
        <Line label="Total paid" value={money(totals.totalPaise)} strong />
        <p className="text-ink-faint text-[11px]">Includes {money(totals.taxPaise)} GST</p>
        {order.refundedPaise > 0 && (
          <Line label="Refunded" value={`−${money(order.refundedPaise)}`} />
        )}
        {order.refundPendingPaise > 0 && (
          <Line label="Refund on its way" value={money(order.refundPendingPaise)} />
        )}
      </div>

      {order.shippingAddress && (
        <>
          <div className="dotted-rule my-5" />
          <div className="text-xs">
            <p className="mb-1 font-bold tracking-widest uppercase">Ship to</p>
            <p>{order.shippingAddress.name}</p>
            <p>{order.shippingAddress.line1}</p>
            {order.shippingAddress.line2 && <p>{order.shippingAddress.line2}</p>}
            <p>
              {order.shippingAddress.city}, {order.shippingAddress.state}{" "}
              {order.shippingAddress.postalCode}
            </p>
            <p>
              {order.shippingAddress.country} · {order.shippingAddress.phone}
            </p>
          </div>
        </>
      )}

      <p className="text-ink-faint mt-6 text-center text-[11px] tracking-widest uppercase">
        {order.paidAt ? `Paid ${formatDateTime(order.paidAt)}` : "Not paid"} · Thank you
      </p>
    </article>
  );
}
