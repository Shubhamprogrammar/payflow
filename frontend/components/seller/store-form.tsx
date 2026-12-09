"use client";

import type { Store } from "@/types/api";
import type { FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { TextArea, TextField } from "@/components/ui/field";
import type { StoreInput } from "@/services/seller";

const read = (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
};

// create or edit a store. the slug can only be chosen when creating.
export function StoreForm({
  store,
  busy,
  onSubmit,
  submitLabel,
}: {
  store?: Store;
  busy: boolean;
  onSubmit: (input: StoreInput) => void;
  submitLabel: string;
}) {
  return (
    <form
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={(event) => {
        const f = read(event);
        onSubmit({
          name: f.name ?? "",
          ...(store ? {} : f.slug ? { slug: f.slug } : {}),
          description: f.description || undefined,
          supportEmail: f.supportEmail ?? "",
          address: {
            line1: f.line1 ?? "",
            line2: f.line2 || undefined,
            city: f.city ?? "",
            state: f.state ?? "",
            postalCode: f.postalCode ?? "",
            country: (f.country ?? "IN").toUpperCase(),
          },
        });
      }}
    >
      <TextField
        label="Store name"
        name="name"
        required
        minLength={2}
        maxLength={80}
        defaultValue={store?.name}
      />
      {store ? (
        <TextField label="Address on the web" value={`/stores/${store.slug}`} disabled readOnly />
      ) : (
        <TextField
          label="Slug (optional)"
          name="slug"
          pattern="[a-z0-9]+(-[a-z0-9]+)*"
          minLength={3}
          maxLength={60}
          hint="lowercase-with-dashes; made from the name if empty. Cannot change later."
        />
      )}
      <TextArea
        label="What you sell"
        name="description"
        className="sm:col-span-2"
        maxLength={1000}
        defaultValue={store?.description ?? ""}
      />
      <TextField
        label="Support email"
        name="supportEmail"
        type="email"
        required
        defaultValue={store?.supportEmail}
      />
      <TextField
        label="Country (ISO-2)"
        name="country"
        required
        minLength={2}
        maxLength={2}
        defaultValue={store?.address.country ?? "IN"}
      />
      <TextField label="Address line 1" name="line1" required defaultValue={store?.address.line1} />
      <TextField label="Address line 2" name="line2" defaultValue={store?.address.line2 ?? ""} />
      <TextField label="City" name="city" required defaultValue={store?.address.city} />
      <TextField label="State" name="state" required defaultValue={store?.address.state} />
      <TextField
        label="Postal code"
        name="postalCode"
        required
        defaultValue={store?.address.postalCode}
      />
      <div className="flex items-end sm:col-span-2">
        <Button type="submit" tone="ink" busy={busy}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
