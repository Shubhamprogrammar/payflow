"use client";

import type { OwnerProduct, ServiceLocation } from "@/types/api";
import { useRef, useState, type FormEvent } from "react";
import {
  AvailabilityEditor,
  availabilityFromService,
  formatOptions,
  parseOptions,
  ShippingEditor,
  toAvailabilityInput,
  toShippingInput,
  type ShippingDraft,
} from "@/components/seller/product-editors";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, DetailList } from "@/components/ui/card";
import { SelectField, TextArea, TextField } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { useAction } from "@/hooks/use-action";
import { useToast } from "@/hooks/use-toast";
import { errorMessage } from "@/lib/api-client";
import { CATEGORIES } from "@/lib/constants";
import {
  formatBytes,
  formatDateTime,
  formatMoney,
  fromPaise,
  humanize,
  toPaise,
} from "@/lib/format";
import { myProductsApi, type ProductInput } from "@/services/seller";

// sections of the product editor. each one owns its form state, seeded from the
// product; the page re-keys them when the product changes on the server.

const invalidate = [["seller", "products"]] as const;

const read = (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
};

const optionalPaise = (value: string | undefined) => (value?.trim() ? toPaise(value) : null);
const optionalInt = (value: string | undefined) => (value?.trim() ? Number(value) : null);

const useUpdate = (product: OwnerProduct, success = "Saved") =>
  useAction((body: ProductInput) => myProductsApi.update(product.id, body), {
    success,
    invalidate,
  });

export function DetailsSection({ product }: { product: OwnerProduct }) {
  const update = useUpdate(product, "Label reprinted");
  return (
    <Card>
      <CardHeader title="The label" />
      <form
        className="grid gap-4 p-5 sm:grid-cols-2"
        onSubmit={(event) => {
          const f = read(event);
          update.mutate({
            title: f.title,
            description: f.description ?? "",
            category: f.category,
            tags: (f.tags ?? "")
              .split(",")
              .map((tag) => tag.trim())
              .filter(Boolean),
            taxRateBps: Math.round(Number(f.taxPercent || 0) * 100),
          });
        }}
      >
        <TextField
          label="Title"
          name="title"
          required
          minLength={3}
          maxLength={150}
          defaultValue={product.title}
          className="sm:col-span-2"
        />
        <TextArea
          label="Description"
          name="description"
          maxLength={10000}
          defaultValue={product.description}
          className="sm:col-span-2"
        />
        <SelectField
          label="Category"
          name="category"
          defaultValue={product.category}
          options={CATEGORIES.map((category) => ({ value: category, label: humanize(category) }))}
        />
        <TextField label="Tags" name="tags" defaultValue={product.tags.join(", ")} />
        <TextField
          label="GST included (%)"
          name="taxPercent"
          type="number"
          min={0}
          max={40}
          step="0.01"
          defaultValue={String(product.taxRateBps / 100)}
        />
        <div className="flex items-end">
          <Button type="submit" tone="ink" busy={update.isPending}>
            Save label
          </Button>
        </div>
      </form>
    </Card>
  );
}

export function ImagesSection({ product }: { product: OwnerProduct }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const add = useAction((file: File) => myProductsApi.addImage(product.id, file), {
    success: "Photo pinned",
    invalidate,
  });
  const remove = useAction((imageId: string) => myProductsApi.deleteImage(product.id, imageId), {
    success: "Photo taken down",
    invalidate,
  });

  return (
    <Card>
      <CardHeader title={`Photos (${product.images.length}/8)`}>
        <Button
          tone="marigold"
          size="sm"
          busy={add.isPending}
          disabled={product.images.length >= 8}
          onClick={() => fileRef.current?.click()}
        >
          + Upload
        </Button>
      </CardHeader>
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) add.mutate(file);
          event.target.value = "";
        }}
      />
      <div className="p-5">
        {product.images.length === 0 ? (
          <p className="text-ink-soft text-sm">
            No photos yet. The first photo is the one shoppers see on the board.
          </p>
        ) : (
          <ul className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {product.images.map((image, index) => (
              <li
                key={image.id}
                className={`border-ink bg-card shadow-print-sm relative border-2 p-1.5 pb-6 ${
                  index % 2 ? "rotate-1" : "-rotate-1"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- images come from seller storage on any host */}
                <img src={image.url} alt="" className="aspect-square w-full object-cover" />
                {index === 0 && (
                  <span className="absolute bottom-1 left-2 font-mono text-[10px] font-bold uppercase">
                    Cover
                  </span>
                )}
                <button
                  type="button"
                  aria-label={`Delete photo ${index + 1}`}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(image.id)}
                  className="bg-tomato text-card border-ink absolute -top-2 -right-2 grid size-6 place-items-center rounded-full border-2 text-xs font-bold"
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

type Variant = NonNullable<OwnerProduct["physical"]>["variants"][number];

function VariantForm({
  variant,
  busy,
  onSubmit,
}: {
  variant?: Variant;
  busy: boolean;
  onSubmit: (fields: Record<string, string>) => void;
}) {
  return (
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={(event) => onSubmit(read(event))}>
      {!variant && <TextField label="SKU" name="sku" required maxLength={64} />}
      <TextField label="Title" name="title" required defaultValue={variant?.title} />
      <TextField
        label="Options"
        name="options"
        placeholder="Size: M, Colour: Red"
        defaultValue={variant ? formatOptions(variant.options) : ""}
        className="sm:col-span-2"
      />
      <TextField
        label="Price ₹"
        name="price"
        type="number"
        min={0.01}
        step="0.01"
        required
        defaultValue={fromPaise(variant?.pricePaise)}
      />
      <TextField
        label="Was ₹"
        name="compareAt"
        type="number"
        min={0}
        step="0.01"
        defaultValue={fromPaise(variant?.compareAtPricePaise)}
      />
      <TextField
        label="Weight (g)"
        name="weight"
        type="number"
        min={0}
        defaultValue={variant?.weightGrams ?? ""}
      />
      {!variant && (
        <TextField label="Opening stock" name="stock" type="number" min={0} defaultValue="0" />
      )}
      <div className="sm:col-span-2">
        <Button type="submit" tone="ink" busy={busy}>
          {variant ? "Save variant" : "Add variant"}
        </Button>
      </div>
    </form>
  );
}

export function PhysicalSection({ product }: { product: OwnerProduct }) {
  const physical = product.physical!;
  const [editing, setEditing] = useState<Variant | "new" | null>(null);
  const [shipping, setShipping] = useState<ShippingDraft>({
    charge: fromPaise(physical.shipping.chargePaise),
    processingDays: String(physical.shipping.processingDays),
    weight: String(physical.shipping.weightGrams ?? ""),
    length: String(physical.shipping.lengthCm ?? ""),
    width: String(physical.shipping.widthCm ?? ""),
    height: String(physical.shipping.heightCm ?? ""),
  });
  const update = useUpdate(product, "Shipping updated");
  const close = () => setEditing(null);
  const add = useAction(
    (f: Record<string, string>) =>
      myProductsApi.addVariant(product.id, {
        sku: (f.sku ?? "").trim().toUpperCase(),
        title: f.title ?? "",
        options: parseOptions(f.options ?? ""),
        pricePaise: toPaise(f.price ?? 0),
        compareAtPricePaise: optionalPaise(f.compareAt),
        weightGrams: optionalInt(f.weight),
        stock: Number(f.stock || 0),
      }),
    { success: "Variant added", invalidate, onSuccess: close },
  );
  const edit = useAction(
    ({ sku, f }: { sku: string; f: Record<string, string> }) =>
      myProductsApi.updateVariant(product.id, sku, {
        title: f.title ?? "",
        options: parseOptions(f.options ?? ""),
        pricePaise: toPaise(f.price ?? 0),
        compareAtPricePaise: optionalPaise(f.compareAt),
        weightGrams: optionalInt(f.weight),
      }),
    { success: "Variant saved", invalidate, onSuccess: close },
  );
  const remove = useAction((sku: string) => myProductsApi.deleteVariant(product.id, sku), {
    success: "Variant removed",
    invalidate,
  });

  return (
    <>
      <Card>
        <CardHeader title="Variants">
          <Button
            tone="marigold"
            size="sm"
            disabled={physical.variants.length >= 50}
            onClick={() => setEditing("new")}
          >
            + Variant
          </Button>
        </CardHeader>
        <ul className="divide-ink/20 divide-y divide-dashed">
          {physical.variants.map((variant) => (
            <li key={variant.sku} className="flex flex-wrap items-center gap-4 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-bold">
                  {variant.title}{" "}
                  <span className="text-ink-faint font-mono text-xs">{variant.sku}</span>
                </p>
                <p className="text-ink-soft text-xs">
                  {formatOptions(variant.options) || "No options"}
                </p>
              </div>
              <p className="font-mono text-xs">
                {variant.onHand} on hand · {variant.reserved} held · {variant.available} free
              </p>
              <p className="font-display text-lg font-black">
                {formatMoney(variant.pricePaise, product.currency)}
              </p>
              <div className="flex gap-2">
                <Button tone="paper" size="sm" onClick={() => setEditing(variant)}>
                  Edit
                </Button>
                <Button
                  tone="ghost"
                  size="sm"
                  disabled={physical.variants.length === 1 || remove.isPending}
                  onClick={() => remove.mutate(variant.sku)}
                >
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>
        <p className="text-ink-faint border-ink/20 border-t border-dashed px-5 py-2 text-xs">
          Change stock counts on the Inventory sheet.
        </p>
      </Card>

      <Card>
        <CardHeader title="Shipping" />
        <div className="space-y-4 p-5">
          <ShippingEditor value={shipping} onChange={setShipping} />
          <Button
            tone="ink"
            busy={update.isPending}
            onClick={() => update.mutate({ shipping: toShippingInput(shipping) })}
          >
            Save shipping
          </Button>
        </div>
      </Card>

      <Modal
        open={editing !== null}
        onClose={close}
        title={editing === "new" ? "New variant" : `Edit ${editing?.sku ?? ""}`}
      >
        {editing === "new" ? (
          <VariantForm busy={add.isPending} onSubmit={(f) => add.mutate(f)} />
        ) : editing ? (
          <VariantForm
            key={editing.sku}
            variant={editing}
            busy={edit.isPending}
            onSubmit={(f) => edit.mutate({ sku: editing.sku, f })}
          />
        ) : null}
      </Modal>
    </>
  );
}

export function DigitalSection({ product }: { product: OwnerProduct }) {
  const digital = product.digital!;
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [opening, setOpening] = useState(false);
  const update = useUpdate(product, "Price & access saved");
  const upload = useAction((file: File) => myProductsApi.uploadFile(product.id, file), {
    success: "File attached",
    invalidate,
  });

  return (
    <>
      <Card>
        <CardHeader title="Price & access" />
        <form
          className="grid gap-4 p-5 sm:grid-cols-2"
          onSubmit={(event) => {
            const f = read(event);
            update.mutate({
              digital: {
                pricePaise: toPaise(f.price ?? 0),
                compareAtPricePaise: optionalPaise(f.compareAt),
                downloadLimit: optionalInt(f.downloadLimit),
                accessDays: optionalInt(f.accessDays),
              },
            });
          }}
        >
          <TextField
            label="Price ₹"
            name="price"
            type="number"
            min={0.01}
            step="0.01"
            required
            defaultValue={fromPaise(digital.pricePaise)}
          />
          <TextField
            label="Was ₹"
            name="compareAt"
            type="number"
            min={0}
            step="0.01"
            defaultValue={fromPaise(digital.compareAtPricePaise)}
          />
          <TextField
            label="Downloads allowed"
            name="downloadLimit"
            type="number"
            min={1}
            hint="Empty = unlimited"
            defaultValue={digital.downloadLimit ?? ""}
          />
          <TextField
            label="Access for (days)"
            name="accessDays"
            type="number"
            min={1}
            hint="Empty = forever"
            defaultValue={digital.accessDays ?? ""}
          />
          <div>
            <Button type="submit" tone="ink" busy={update.isPending}>
              Save
            </Button>
          </div>
        </form>
      </Card>

      <Card tone={digital.file ? "card" : "marigold"}>
        <CardHeader title="The file">
          {digital.file && (
            <Button
              tone="paper"
              size="sm"
              busy={opening}
              onClick={async () => {
                setOpening(true);
                try {
                  const link = await myProductsApi.fileUrl(product.id);
                  window.open(link.url, "_blank", "noopener");
                } catch (error) {
                  toast(errorMessage(error), "error");
                } finally {
                  setOpening(false);
                }
              }}
            >
              Preview ↗
            </Button>
          )}
          <Button
            tone="cobalt"
            size="sm"
            busy={upload.isPending}
            onClick={() => fileRef.current?.click()}
          >
            {digital.file ? "Replace" : "Upload"}
          </Button>
        </CardHeader>
        <input
          ref={fileRef}
          type="file"
          accept=".pdf,.zip,.epub,.mp3,.mp4,.jpg,.jpeg,.png"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) upload.mutate(file);
            event.target.value = "";
          }}
        />
        <div className="px-5 py-3">
          {digital.file ? (
            <DetailList
              items={[
                ["Name", digital.file.fileName],
                ["Type", digital.file.mimeType],
                ["Size", formatBytes(digital.file.bytes)],
                ["Uploaded", formatDateTime(digital.file.uploadedAt)],
                [
                  "SHA-256",
                  <span key="sha" className="font-mono text-[11px]">
                    {digital.file.sha256.slice(0, 16)}…
                  </span>,
                ],
              ]}
            />
          ) : (
            <p className="py-2 text-sm">
              No file yet. You cannot publish a download without one. PDF, ZIP, EPUB, MP3, MP4, JPEG
              or PNG.
            </p>
          )}
        </div>
      </Card>
    </>
  );
}

export function ServiceSection({ product }: { product: OwnerProduct }) {
  const service = product.service!;
  const [availability, setAvailability] = useState(() => availabilityFromService(service));
  const price = useUpdate(product, "Price saved");
  const hours = useUpdate(product, "Opening hours saved");

  return (
    <>
      <Card>
        <CardHeader title="Price & place" />
        <form
          className="grid gap-4 p-5 sm:grid-cols-3"
          onSubmit={(event) => {
            const f = read(event);
            price.mutate({
              service: {
                pricePaise: toPaise(f.price ?? 0),
                compareAtPricePaise: optionalPaise(f.compareAt),
                location: f.location as ServiceLocation,
              },
            });
          }}
        >
          <TextField
            label="Price ₹"
            name="price"
            type="number"
            min={0.01}
            step="0.01"
            required
            defaultValue={fromPaise(service.pricePaise)}
          />
          <TextField
            label="Was ₹"
            name="compareAt"
            type="number"
            min={0}
            step="0.01"
            defaultValue={fromPaise(service.compareAtPricePaise)}
          />
          <SelectField
            label="Where"
            name="location"
            defaultValue={service.location}
            options={[
              { value: "ONLINE", label: "Online" },
              { value: "IN_PERSON", label: "In person" },
            ]}
          />
          <div>
            <Button type="submit" tone="ink" busy={price.isPending}>
              Save
            </Button>
          </div>
        </form>
      </Card>
      <Card>
        <CardHeader title="Opening hours" />
        <div className="space-y-4 p-5">
          <AvailabilityEditor value={availability} onChange={setAvailability} />
          <Button
            tone="ink"
            busy={hours.isPending}
            onClick={() =>
              hours.mutate({ service: { availability: toAvailabilityInput(availability) } })
            }
          >
            Save hours
          </Button>
          <p className="text-ink-faint text-xs">
            Bookings already made keep their time. New hours apply to new bookings.
          </p>
        </div>
      </Card>
    </>
  );
}
