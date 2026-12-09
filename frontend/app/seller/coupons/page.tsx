"use client";

import type { Coupon, CouponKind } from "@/types/api";
import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { SellerGate } from "@/components/seller/seller-gate";
import { StoreFilter, useMyStores, useStoreName } from "@/components/seller/store-filter";
import { Button } from "@/components/ui/button";
import { SelectField, TextField } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { cn } from "@/lib/cn";
import {
  formatBps,
  formatDate,
  formatMoney,
  fromLocalInput,
  fromPaise,
  toLocalInput,
  toPaise,
} from "@/lib/format";
import { couponsApi } from "@/services/seller";

const invalidate = [["seller", "coupons"]] as const;

const read = (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
};

const discountText = (coupon: Coupon) =>
  coupon.kind === "PERCENT"
    ? `${formatBps(coupon.percentBps)} off${
        coupon.maxDiscountPaise
          ? ` (max ${formatMoney(coupon.maxDiscountPaise, coupon.currency)})`
          : ""
      }`
    : `${formatMoney(coupon.amountPaise, coupon.currency)} off`;

function CreateForm({ onDone }: { onDone: () => void }) {
  const stores = useMyStores();
  const [kind, setKind] = useState<CouponKind>("PERCENT");
  const create = useAction(couponsApi.create, {
    success: (coupon) => `${coupon.code} printed`,
    invalidate,
    onSuccess: onDone,
  });

  return (
    <form
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={(event) => {
        const f = read(event);
        create.mutate({
          storeId: f.storeId,
          code: (f.code ?? "").toUpperCase(),
          kind,
          ...(kind === "PERCENT"
            ? {
                percentBps: Math.round(Number(f.percent) * 100),
                ...(f.maxDiscount ? { maxDiscountPaise: toPaise(f.maxDiscount) } : {}),
              }
            : { amountPaise: toPaise(f.amount ?? 0) }),
          ...(f.minOrder ? { minOrderPaise: toPaise(f.minOrder) } : {}),
          ...(f.startsAt ? { startsAt: fromLocalInput(f.startsAt) } : {}),
          ...(f.expiresAt ? { expiresAt: fromLocalInput(f.expiresAt) } : {}),
          ...(f.usageLimit ? { usageLimit: Number(f.usageLimit) } : {}),
        });
      }}
    >
      <SelectField
        label="Store"
        name="storeId"
        required
        options={(stores.data ?? []).map((store) => ({ value: store.id, label: store.name }))}
      />
      <TextField
        label="Code"
        name="code"
        required
        minLength={3}
        maxLength={30}
        pattern="[A-Za-z0-9_\-]+"
        placeholder="DIWALI10"
        hint="Letters, digits, - and _. Unique across the bazaar."
      />
      <SelectField
        label="Discount"
        value={kind}
        onChange={(event) => setKind(event.target.value as CouponKind)}
        options={[
          { value: "PERCENT", label: "Percent off" },
          { value: "FLAT", label: "Flat amount off" },
        ]}
      />
      {kind === "PERCENT" ? (
        <>
          <TextField
            label="Percent"
            name="percent"
            type="number"
            min={0.01}
            max={100}
            step="0.01"
            required
          />
          <TextField
            label="Cap ₹ (optional)"
            name="maxDiscount"
            type="number"
            min={0.01}
            step="0.01"
          />
        </>
      ) : (
        <TextField label="Amount ₹" name="amount" type="number" min={0.01} step="0.01" required />
      )}
      <TextField label="Minimum order ₹" name="minOrder" type="number" min={0} step="0.01" />
      <TextField label="Starts" name="startsAt" type="datetime-local" hint="Empty = now" />
      <TextField label="Expires" name="expiresAt" type="datetime-local" hint="Empty = never" />
      <TextField
        label="Use limit"
        name="usageLimit"
        type="number"
        min={1}
        hint="Empty = unlimited"
      />
      <div className="sm:col-span-2">
        <Button type="submit" tone="rose" busy={create.isPending}>
          Print coupon
        </Button>
      </div>
    </form>
  );
}

// the discount itself cannot change; only its limits
function EditForm({ coupon, onDone }: { coupon: Coupon; onDone: () => void }) {
  const update = useAction(
    (f: Record<string, string>) =>
      couponsApi.update(coupon.id, {
        expiresAt: fromLocalInput(f.expiresAt ?? "") ?? null,
        usageLimit: f.usageLimit ? Number(f.usageLimit) : null,
        minOrderPaise: toPaise(f.minOrder || 0),
      }),
    { success: "Coupon updated", invalidate, onSuccess: onDone },
  );
  return (
    <form className="grid gap-4" onSubmit={(event) => update.mutate(read(event))}>
      <TextField
        label="Expires"
        name="expiresAt"
        type="datetime-local"
        defaultValue={toLocalInput(coupon.expiresAt)}
        hint="Empty = never"
      />
      <TextField
        label="Use limit"
        name="usageLimit"
        type="number"
        min={Math.max(1, coupon.used)}
        defaultValue={coupon.usageLimit ?? ""}
        hint={`Already used ${coupon.used}. Empty = unlimited.`}
      />
      <TextField
        label="Minimum order ₹"
        name="minOrder"
        type="number"
        min={0}
        step="0.01"
        defaultValue={fromPaise(coupon.minOrderPaise)}
      />
      <div>
        <Button type="submit" tone="ink" busy={update.isPending}>
          Save
        </Button>
      </div>
    </form>
  );
}

function CouponStub({
  coupon,
  onEdit,
  index,
}: {
  coupon: Coupon;
  onEdit: () => void;
  index: number;
}) {
  const storeName = useStoreName();
  const toggle = useAction(() => couponsApi.update(coupon.id, { active: !coupon.active }), {
    success: coupon.active ? "Coupon paused" : "Coupon live again",
    invalidate,
  });
  const usage = coupon.usageLimit ? Math.min(100, (coupon.used / coupon.usageLimit) * 100) : null;

  return (
    <li
      className={cn(
        "border-ink shadow-print flex overflow-hidden rounded-[3px] border-2 border-dashed",
        coupon.active ? "bg-marigold-soft" : "bg-paper-deep opacity-80",
        index % 2 ? "rotate-[0.4deg]" : "-rotate-[0.4deg]",
      )}
    >
      <div className="border-ink flex w-36 shrink-0 flex-col items-center justify-center gap-1 border-r-2 border-dashed p-3 text-center">
        <span className="font-mono text-[10px] tracking-widest uppercase">✂ code</span>
        <span className="font-display text-xl font-black break-all">{coupon.code}</span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-display text-lg font-black">{discountText(coupon)}</p>
          <Stamp
            status={coupon.active ? "ACTIVE" : "INACTIVE"}
            label={coupon.active ? "Live" : "Paused"}
          />
        </div>
        <p className="text-ink-soft text-xs">
          {storeName(coupon.storeId)} · min {formatMoney(coupon.minOrderPaise, coupon.currency)} ·{" "}
          {formatDate(coupon.startsAt)} →{" "}
          {coupon.expiresAt ? formatDate(coupon.expiresAt) : "no end"}
        </p>
        <div className="flex items-center gap-3">
          <div className="border-ink bg-card h-2.5 flex-1 overflow-hidden rounded-full border">
            <div className="bg-rose h-full" style={{ width: `${usage ?? 0}%` }} />
          </div>
          <span className="font-mono text-[11px]">
            {coupon.used}/{coupon.usageLimit ?? "∞"} used
          </span>
        </div>
        <div className="flex gap-2">
          <Button tone="paper" size="sm" onClick={onEdit}>
            Edit limits
          </Button>
          <Button
            tone="paper"
            size="sm"
            busy={toggle.isPending}
            onClick={() => toggle.mutate(undefined)}
          >
            {coupon.active ? "Pause" : "Resume"}
          </Button>
        </div>
      </div>
    </li>
  );
}

function Coupons() {
  const [page, setPage] = useState(1);
  const [storeId, setStoreId] = useState("");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Coupon | null>(null);
  const query = useQuery({
    queryKey: ["seller", "coupons", page, storeId],
    queryFn: () => couponsApi.list({ page, storeId: storeId || undefined }),
  });

  return (
    <>
      <PageHeader
        kicker="Coupons"
        title="Snip-out savings"
        actions={
          <>
            <StoreFilter
              value={storeId}
              onChange={(value) => {
                setStoreId(value);
                setPage(1);
              }}
            />
            <Button tone="rose" onClick={() => setCreating(true)}>
              + New coupon
            </Button>
          </>
        }
      >
        A coupon only discounts its own store&apos;s items, never shipping. Uses held by open
        checkouts come back if the checkout lapses.
      </PageHeader>

      <QueryState query={query}>
        {(data) =>
          data.items.length === 0 ? (
            <EmptyState
              title="No coupons yet"
              action={
                <Button tone="rose" onClick={() => setCreating(true)}>
                  Print one
                </Button>
              }
            />
          ) : (
            <>
              <ul className="grid gap-5 lg:grid-cols-2">
                {data.items.map((coupon, index) => (
                  <CouponStub
                    key={coupon.id}
                    coupon={coupon}
                    index={index}
                    onEdit={() => setEditing(coupon)}
                  />
                ))}
              </ul>
              <Pagination meta={data.meta} onPage={setPage} />
            </>
          )
        }
      </QueryState>

      <Modal open={creating} onClose={() => setCreating(false)} title="New coupon">
        {creating && <CreateForm onDone={() => setCreating(false)} />}
      </Modal>
      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={`Edit ${editing?.code ?? ""}`}
      >
        {editing && <EditForm key={editing.id} coupon={editing} onDone={() => setEditing(null)} />}
      </Modal>
    </>
  );
}

export default function SellerCouponsPage() {
  return (
    <SellerGate>
      <Coupons />
    </SellerGate>
  );
}
