"use client";

import type { ProductType, ServiceLocation } from "@/types/api";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  AvailabilityEditor,
  emptyAvailability,
  emptyShipping,
  emptyVariant,
  ShippingEditor,
  toAvailabilityInput,
  toShippingInput,
  toVariantInput,
  VariantsEditor,
  type AvailabilityDraft,
  type ShippingDraft,
  type VariantDraft,
} from "@/components/seller/product-editors";
import { SellerGate } from "@/components/seller/seller-gate";
import { useMyStores } from "@/components/seller/store-filter";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { SelectField, TextArea, TextField } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { cn } from "@/lib/cn";
import { CATEGORIES, PRODUCT_TYPE_LABELS } from "@/lib/constants";
import { humanize, toPaise } from "@/lib/format";
import { myProductsApi } from "@/services/seller";

const TYPE_BLURB: Record<ProductType, string> = {
  PHYSICAL: "Things you post: sizes, colours and stock counts.",
  DIGITAL: "Files people download after paying.",
  SERVICE: "Time people book: lessons, repairs, sessions.",
};

const TYPE_TONE: Record<ProductType, string> = {
  PHYSICAL: "bg-marigold",
  DIGITAL: "bg-cobalt text-card",
  SERVICE: "bg-rose",
};

const optionalPaise = (value: string) => (value.trim() ? toPaise(value) : null);
const optionalInt = (value: string) => (value.trim() ? Number(value) : null);

function NewProduct() {
  const router = useRouter();
  const stores = useMyStores();
  const [type, setType] = useState<ProductType>("PHYSICAL");
  const [variants, setVariants] = useState<VariantDraft[]>([emptyVariant()]);
  const [shipping, setShipping] = useState<ShippingDraft>(emptyShipping());
  const [availability, setAvailability] = useState<AvailabilityDraft>(
    emptyAvailability("Asia/Kolkata"),
  );

  const create = useAction(myProductsApi.create, {
    success: "Drafted. Add photos, then publish.",
    invalidate: [["seller", "products"]],
    onSuccess: (product) => router.push(`/seller/products/${product.id}`),
  });

  return (
    <>
      <PageHeader kicker="New product" title="Put something on the shelf">
        It starts as a draft. You can add photos and files on the next page, then publish.
      </PageHeader>

      <QueryState query={stores}>
        {(list) =>
          list.length === 0 ? (
            <EmptyState
              title="You need a store first"
              action={
                <ButtonLink href="/seller/store" tone="marigold">
                  Set up a store
                </ButtonLink>
              }
            >
              Every product belongs to one of your stores.
            </EmptyState>
          ) : (
            <form
              className="space-y-6"
              onSubmit={(event) => {
                event.preventDefault();
                const f = Object.fromEntries(new FormData(event.currentTarget)) as Record<
                  string,
                  string
                >;
                const common = {
                  storeId: f.storeId,
                  type,
                  title: f.title,
                  description: f.description ?? "",
                  category: f.category,
                  tags: (f.tags ?? "")
                    .split(",")
                    .map((tag) => tag.trim())
                    .filter(Boolean),
                  taxRateBps: Math.round(Number(f.taxPercent || 0) * 100),
                };
                const price = toPaise(f.price ?? 0);
                const body =
                  type === "PHYSICAL"
                    ? {
                        ...common,
                        variants: variants.map(toVariantInput),
                        shipping: toShippingInput(shipping),
                      }
                    : type === "DIGITAL"
                      ? {
                          ...common,
                          pricePaise: price,
                          compareAtPricePaise: optionalPaise(f.compareAt ?? ""),
                          downloadLimit: optionalInt(f.downloadLimit ?? ""),
                          accessDays: optionalInt(f.accessDays ?? ""),
                        }
                      : {
                          ...common,
                          pricePaise: price,
                          compareAtPricePaise: optionalPaise(f.compareAt ?? ""),
                          location: f.location as ServiceLocation,
                          availability: toAvailabilityInput(availability),
                        };
                create.mutate(body);
              }}
            >
              <fieldset>
                <legend className="mb-3 font-mono text-[11px] font-bold tracking-widest uppercase">
                  What kind of thing is it?
                </legend>
                <div className="grid gap-4 sm:grid-cols-3">
                  {(Object.keys(TYPE_BLURB) as ProductType[]).map((option, index) => (
                    <label
                      key={option}
                      className={cn(
                        "ticket cursor-pointer px-6 py-4 transition-transform",
                        type === option
                          ? cn(TYPE_TONE[option], index % 2 ? "rotate-1" : "-rotate-1")
                          : "hover:-translate-y-0.5",
                      )}
                    >
                      <input
                        type="radio"
                        name="type"
                        value={option}
                        checked={type === option}
                        onChange={() => setType(option)}
                        className="sr-only"
                      />
                      <span className="font-display block text-xl font-black">
                        {PRODUCT_TYPE_LABELS[option]}
                      </span>
                      <span className="mt-1 block text-xs">{TYPE_BLURB[option]}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <Card>
                <CardHeader title="The label" />
                <div className="grid gap-4 p-5 sm:grid-cols-2">
                  <SelectField
                    label="Store"
                    name="storeId"
                    required
                    options={list.map((store) => ({ value: store.id, label: store.name }))}
                  />
                  <SelectField
                    label="Category"
                    name="category"
                    required
                    options={CATEGORIES.map((category) => ({
                      value: category,
                      label: humanize(category),
                    }))}
                  />
                  <TextField
                    label="Title"
                    name="title"
                    required
                    minLength={3}
                    maxLength={150}
                    className="sm:col-span-2"
                  />
                  <TextArea
                    label="Description"
                    name="description"
                    maxLength={10000}
                    className="sm:col-span-2"
                  />
                  <TextField
                    label="Tags"
                    name="tags"
                    placeholder="handmade, cotton, gift"
                    hint="Up to 10, separated by commas"
                  />
                  <TextField
                    label="GST included (%)"
                    name="taxPercent"
                    type="number"
                    min={0}
                    max={40}
                    step="0.01"
                    defaultValue="0"
                    hint="Already inside the price you set"
                  />
                </div>
              </Card>

              {type === "PHYSICAL" ? (
                <>
                  <Card>
                    <CardHeader title="Variants & stock" />
                    <div className="p-5">
                      <VariantsEditor value={variants} onChange={setVariants} />
                    </div>
                  </Card>
                  <Card>
                    <CardHeader title="Shipping" />
                    <div className="p-5">
                      <ShippingEditor value={shipping} onChange={setShipping} />
                    </div>
                  </Card>
                </>
              ) : (
                <Card>
                  <CardHeader title={type === "DIGITAL" ? "Price & access" : "Price & place"} />
                  <div className="grid gap-4 p-5 sm:grid-cols-2">
                    <TextField
                      label="Price ₹"
                      name="price"
                      type="number"
                      min={0.01}
                      step="0.01"
                      required
                    />
                    <TextField
                      label="Was ₹ (optional)"
                      name="compareAt"
                      type="number"
                      min={0}
                      step="0.01"
                    />
                    {type === "DIGITAL" ? (
                      <>
                        <TextField
                          label="Downloads allowed"
                          name="downloadLimit"
                          type="number"
                          min={1}
                          hint="Empty = unlimited"
                        />
                        <TextField
                          label="Access for (days)"
                          name="accessDays"
                          type="number"
                          min={1}
                          hint="Empty = forever"
                        />
                      </>
                    ) : (
                      <SelectField
                        label="Where it happens"
                        name="location"
                        options={[
                          { value: "ONLINE", label: "Online" },
                          { value: "IN_PERSON", label: "In person" },
                        ]}
                      />
                    )}
                  </div>
                </Card>
              )}

              {type === "SERVICE" && (
                <Card>
                  <CardHeader title="When people can book" />
                  <div className="p-5">
                    <AvailabilityEditor value={availability} onChange={setAvailability} />
                  </div>
                </Card>
              )}

              <div className="flex gap-3">
                <Button type="submit" tone="rose" size="lg" busy={create.isPending}>
                  Save draft →
                </Button>
                <ButtonLink href="/seller/products" tone="paper" size="lg">
                  Cancel
                </ButtonLink>
              </div>
            </form>
          )
        }
      </QueryState>
    </>
  );
}

export default function NewProductPage() {
  return (
    <SellerGate>
      <NewProduct />
    </SellerGate>
  );
}
