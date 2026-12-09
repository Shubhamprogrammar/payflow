"use client";

import type { Store } from "@/types/api";
import Link from "next/link";
import { useRef, useState } from "react";
import { SellerGate } from "@/components/seller/seller-gate";
import { MY_STORES_KEY, useMyStores } from "@/components/seller/store-filter";
import { StoreForm } from "@/components/seller/store-form";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/ui/page-header";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { formatDate } from "@/lib/format";
import { myStoresApi, type StoreInput } from "@/services/seller";

const MAX_STORES = 5;
const invalidate = [MY_STORES_KEY] as const;

// striped awning over each shopfront
function Awning() {
  return (
    <div
      aria-hidden
      className="border-ink h-5 border-b-2"
      style={{
        backgroundImage:
          "repeating-linear-gradient(90deg, var(--color-rose) 0 22px, var(--color-card) 22px 44px)",
      }}
    />
  );
}

function StoreCard({ store }: { store: Store }) {
  const [editing, setEditing] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const update = useAction((input: StoreInput) => myStoresApi.update(store.id, input), {
    success: "Storefront updated",
    invalidate,
    onSuccess: () => setEditing(false),
  });
  const open = useAction(() => myStoresApi.open(store.id), { success: "Shutters up", invalidate });
  const close = useAction(() => myStoresApi.close(store.id), {
    success: "Shutters down",
    invalidate,
  });
  const logo = useAction((file: File) => myStoresApi.uploadLogo(store.id, file), {
    success: "New sign hung",
    invalidate,
  });

  const suspended = store.status === "SUSPENDED";

  return (
    <Card className="overflow-hidden">
      <Awning />
      <div className="grid gap-5 p-5 sm:grid-cols-[96px_1fr]">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={suspended || logo.isPending}
          className="border-ink bg-marigold-soft halftone group relative grid size-24 place-items-center overflow-hidden rounded-full border-2"
          aria-label="Change store logo"
        >
          {store.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- logos come from seller storage on any host
            <img src={store.logoUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            <span className="font-display text-4xl font-black italic">
              {store.name.slice(0, 1)}
            </span>
          )}
          <span className="bg-ink/70 text-card absolute inset-0 hidden place-items-center font-mono text-[10px] font-bold uppercase group-hover:grid">
            {logo.isPending ? "Uploading…" : "Change"}
          </span>
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) logo.mutate(file);
            event.target.value = "";
          }}
        />

        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-display text-2xl font-black">{store.name}</h2>
            <Stamp status={store.status} label={store.status === "ACTIVE" ? "Open" : undefined} />
          </div>
          <p className="text-ink-soft mt-1 text-sm">{store.description || "No description yet."}</p>
          <p className="mt-2 font-mono text-xs">
            {store.address.city}, {store.address.country} · {store.supportEmail} · since{" "}
            {formatDate(store.createdAt)}
          </p>
          {suspended && (
            <p className="bg-tomato-soft border-tomato mt-3 rounded-[3px] border-2 px-3 py-2 text-sm font-semibold">
              Suspended by the market{store.suspendedReason ? `: ${store.suspendedReason}` : ""}.
              Your products in it are hidden.
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            {store.status === "ACTIVE" && (
              <Link
                href={`/stores/${store.slug}`}
                className="border-ink bg-card rounded-full border-2 px-3 py-1 text-xs font-bold"
              >
                View storefront ↗
              </Link>
            )}
            <Button tone="paper" size="sm" disabled={suspended} onClick={() => setEditing(true)}>
              Edit details
            </Button>
            {store.status === "INACTIVE" && (
              <Button
                tone="mint"
                size="sm"
                busy={open.isPending}
                onClick={() => open.mutate(undefined)}
              >
                Open shop
              </Button>
            )}
            {store.status === "ACTIVE" && (
              <Button
                tone="paper"
                size="sm"
                busy={close.isPending}
                onClick={() => close.mutate(undefined)}
              >
                Close for now
              </Button>
            )}
          </div>
        </div>
      </div>

      <Modal open={editing} onClose={() => setEditing(false)} title={`Edit ${store.name}`}>
        {editing && (
          <StoreForm
            store={store}
            busy={update.isPending}
            submitLabel="Save changes"
            onSubmit={(input) => update.mutate(input)}
          />
        )}
      </Modal>
    </Card>
  );
}

function Stores() {
  const stores = useMyStores();
  const [creating, setCreating] = useState(false);
  const create = useAction(myStoresApi.create, {
    success: (store) => `${store.name} is on the map`,
    invalidate,
    onSuccess: () => setCreating(false),
  });
  const count = stores.data?.length ?? 0;

  return (
    <>
      <PageHeader
        kicker="Storefront"
        title="Your shopfronts"
        actions={
          <Button tone="rose" disabled={count >= MAX_STORES} onClick={() => setCreating(true)}>
            + New store
          </Button>
        }
      >
        Up to {MAX_STORES} stores. Each one gets its own page, coupons and orders.
      </PageHeader>

      <QueryState query={stores}>
        {(list) =>
          list.length === 0 ? (
            <EmptyState
              title="Empty plot"
              action={
                <Button tone="rose" onClick={() => setCreating(true)}>
                  Build your first store
                </Button>
              }
            >
              Products live inside a store. Start by putting one up.
            </EmptyState>
          ) : (
            <div className="space-y-6">
              {list.map((store) => (
                <StoreCard key={store.id} store={store} />
              ))}
            </div>
          )
        }
      </QueryState>

      <Modal open={creating} onClose={() => setCreating(false)} title="Put up a new store">
        {creating && (
          <StoreForm
            busy={create.isPending}
            submitLabel="Open the store"
            onSubmit={(input) => create.mutate(input)}
          />
        )}
      </Modal>
    </>
  );
}

export default function SellerStorePage() {
  return (
    <SellerGate>
      <Stores />
    </SellerGate>
  );
}
