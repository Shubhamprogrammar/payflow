"use client";

import type { PaymentMethod, RoutingPreview } from "@/types/api";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ProviderCard } from "@/components/admin/provider-card";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { SelectField, TextField } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { Stamp } from "@/components/ui/stamp";
import { ErrorState, QueryState } from "@/components/ui/states";
import { humanize } from "@/lib/format";
import { providersApi } from "@/services/admin";

const METHODS: PaymentMethod[] = ["CARD", "UPI", "NETBANKING", "WALLET"];

function RoutingTool() {
  const [currency, setCurrency] = useState("INR");
  const [country, setCountry] = useState("IN");
  const [method, setMethod] = useState<PaymentMethod | "">("");
  const [asked, setAsked] = useState<{
    currency: string;
    country?: string;
    method?: PaymentMethod;
  } | null>(null);
  const preview = useQuery({
    queryKey: ["admin", "providers", "routing", asked],
    queryFn: () => providersApi.routingPreview(asked!),
    enabled: Boolean(asked),
  });

  return (
    <Card tone="rose">
      <CardHeader title="Where would a payment go?" />
      <form
        className="grid gap-3 p-5 sm:grid-cols-4"
        onSubmit={(event) => {
          event.preventDefault();
          setAsked({
            currency: currency.trim().toUpperCase(),
            country: country.trim().toUpperCase() || undefined,
            method: method || undefined,
          });
        }}
      >
        <TextField
          label="Currency"
          value={currency}
          onChange={(event) => setCurrency(event.target.value)}
          required
        />
        <TextField
          label="Country"
          value={country}
          onChange={(event) => setCountry(event.target.value)}
        />
        <SelectField
          label="Method"
          value={method}
          onChange={(event) => setMethod(event.target.value as PaymentMethod | "")}
          options={[
            { value: "", label: "Any" },
            ...METHODS.map((m) => ({ value: m, label: humanize(m) })),
          ]}
        />
        <div className="flex items-end">
          <Button type="submit" tone="ink" className="w-full" busy={preview.isFetching}>
            Route it
          </Button>
        </div>
      </form>
      {asked && (
        <div className="border-ink border-t-2 border-dashed p-5">
          {preview.error ? (
            <ErrorState error={preview.error} />
          ) : preview.data ? (
            <RoutingResult preview={preview.data} />
          ) : null}
        </div>
      )}
    </Card>
  );
}

function RoutingResult({ preview }: { preview: RoutingPreview }) {
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <div>
        <p className="font-mono text-[11px] font-bold tracking-widest uppercase">Chosen</p>
        <p className="font-display mt-1 text-3xl font-black italic">
          {preview.chosen ? humanize(preview.chosen) : "Nobody"}
        </p>
      </div>
      <div>
        <p className="font-mono text-[11px] font-bold tracking-widest uppercase">
          Eligible, in order
        </p>
        <p className="mt-1 text-sm font-semibold">
          {preview.eligible.length ? preview.eligible.map(humanize).join(" → ") : "—"}
        </p>
      </div>
      <div>
        <p className="font-mono text-[11px] font-bold tracking-widest uppercase">Skipped</p>
        <ul className="mt-1 space-y-1">
          {preview.skipped.length === 0 && <li className="text-sm">—</li>}
          {preview.skipped.map((skip) => (
            <li key={skip.name} className="flex items-center gap-2 text-sm">
              <span className="font-semibold">{humanize(skip.name)}</span>
              <Stamp status="FAILED" label={humanize(skip.reason)} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export default function AdminProvidersPage() {
  const query = useQuery({ queryKey: ["admin", "providers"], queryFn: providersApi.list });

  return (
    <>
      <PageHeader kicker="Money in" title="Gateways & routing">
        A new payment goes to the lowest-priority provider that is configured, enabled, takes the
        currency, serves the country, offers the method and is not marked down. Keys never leave the
        server.
      </PageHeader>
      <div className="space-y-8">
        <RoutingTool />
        <QueryState query={query}>
          {(providers) => (
            <div className="space-y-6">
              {providers.map((config) => (
                // remount after a save so the form shows the server's values
                <ProviderCard key={`${config.provider}-${config.updatedAt}`} config={config} />
              ))}
            </div>
          )}
        </QueryState>
      </div>
    </>
  );
}
