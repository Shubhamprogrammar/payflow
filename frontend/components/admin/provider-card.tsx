"use client";

import type { PaymentMethod, PaymentProviderConfig } from "@/types/api";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, DetailList } from "@/components/ui/card";
import { CheckboxField, TextField } from "@/components/ui/field";
import { Stamp } from "@/components/ui/stamp";
import { useAction } from "@/hooks/use-action";
import { cn } from "@/lib/cn";
import { formatDateTime, humanize } from "@/lib/format";
import { providersApi } from "@/services/admin";

const healthBand = {
  HEALTHY: "bg-mint text-card",
  DEGRADED: "bg-marigold text-ink",
  DOWN: "bg-tomato text-card",
} as const;

const toggle = <T,>(list: readonly T[], value: T) =>
  list.includes(value) ? list.filter((item) => item !== value) : [...list, value];

// one gateway: its routing settings (editable) and its circuit breaker
export function ProviderCard({ config }: { config: PaymentProviderConfig }) {
  const [priority, setPriority] = useState(String(config.priority));
  const [currencies, setCurrencies] = useState<readonly string[]>(config.currencies);
  const [methods, setMethods] = useState<readonly PaymentMethod[]>(config.methods);
  const [countries, setCountries] = useState(config.countries.join(", "));
  const invalidate = [["admin", "providers"]] as const;

  const update = useAction(
    (body: Parameters<typeof providersApi.update>[1]) => providersApi.update(config.provider, body),
    { success: `${config.provider} updated`, invalidate },
  );
  const reset = useAction(() => providersApi.resetHealth(config.provider), {
    success: "Health reset",
    invalidate,
  });

  const health = config.health;

  return (
    <Card className="overflow-hidden">
      <div
        className={cn(
          "border-ink flex items-center justify-between border-b-2 px-5 py-3",
          healthBand[health.status],
        )}
      >
        <div>
          <p className="font-display text-2xl font-black italic">{humanize(config.provider)}</p>
          <p className="font-mono text-[10px] tracking-widest uppercase">
            {config.configured ? `${config.mode ?? "?"} keys` : "no keys set"} · priority{" "}
            {config.priority}
          </p>
        </div>
        <span className="font-mono text-xs font-bold tracking-widest uppercase">
          {health.status}
        </span>
      </div>

      <div className="grid gap-6 p-5 md:grid-cols-2">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            update.mutate({
              priority: Number(priority),
              currencies: [...currencies],
              methods: [...methods],
              countries: countries
                .split(",")
                .map((c) => c.trim().toUpperCase())
                .filter(Boolean),
            });
          }}
        >
          <div className="flex items-center justify-between gap-3">
            <Stamp
              status={config.enabled ? "ACTIVE" : "INACTIVE"}
              label={config.enabled ? "Enabled" : "Disabled"}
            />
            <Button
              size="sm"
              tone={config.enabled ? "danger" : "mint"}
              busy={update.isPending}
              onClick={() => update.mutate({ enabled: !config.enabled })}
            >
              {config.enabled ? "Disable" : "Enable"}
            </Button>
          </div>
          <TextField
            label="Priority"
            type="number"
            min="0"
            max="1000"
            value={priority}
            onChange={(event) => setPriority(event.target.value)}
            hint="Lowest goes first."
          />
          <fieldset>
            <legend className="mb-1.5 font-mono text-[11px] font-bold tracking-widest uppercase">
              Currencies
            </legend>
            <div className="flex flex-wrap gap-3">
              {config.capabilities.currencies.map((currency) => (
                <CheckboxField
                  key={currency}
                  label={currency}
                  checked={currencies.includes(currency)}
                  onChange={() => setCurrencies(toggle(currencies, currency))}
                />
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-1.5 font-mono text-[11px] font-bold tracking-widest uppercase">
              Methods
            </legend>
            <div className="flex flex-wrap gap-3">
              {config.capabilities.methods.map((method) => (
                <CheckboxField
                  key={method}
                  label={humanize(method)}
                  checked={methods.includes(method)}
                  onChange={() => setMethods(toggle(methods, method))}
                />
              ))}
            </div>
          </fieldset>
          <TextField
            label="Countries"
            value={countries}
            onChange={(event) => setCountries(event.target.value)}
            placeholder="IN, US"
            hint="ISO codes, comma separated. Empty means every country."
          />
          <Button type="submit" tone="ink" busy={update.isPending}>
            Save routing
          </Button>
        </form>

        <div className="bg-paper-deep border-ink/40 rounded-[3px] border-2 border-dashed p-4">
          <p className="font-display text-lg font-bold">Circuit breaker</p>
          <p className="text-ink-soft mb-2 text-xs">
            Only timeouts and 5xx count. Too many in a row and new orders skip this provider for a
            cool-down; existing orders are still served.
          </p>
          <DetailList
            items={[
              ["Failures in a row", health.consecutiveFailures],
              ["Last failure", formatDateTime(health.lastFailureAt)],
              ["Last success", formatDateTime(health.lastSuccessAt)],
              Boolean(health.openedUntil) && ["Skipped until", formatDateTime(health.openedUntil)],
              Boolean(health.lastError) && ["Last error", health.lastError],
              ["Can close orders", config.capabilities.cancelOrder ? "yes" : "no"],
              ["Browser needs", config.capabilities.clientSecret ? "client secret" : "order id"],
              ["Updated", formatDateTime(config.updatedAt)],
            ]}
          />
          <Button
            size="sm"
            tone="paper"
            className="mt-3"
            busy={reset.isPending}
            disabled={health.status === "HEALTHY" && health.consecutiveFailures === 0}
            onClick={() => reset.mutate(undefined)}
          >
            Reset health
          </Button>
        </div>
      </div>
    </Card>
  );
}
