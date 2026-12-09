"use client";

import type { LedgerAccountCode, LedgerJournal } from "@/types/api";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ACCOUNT_CODES } from "@/components/admin/ledger-books";
import { CURRENCIES } from "@/components/admin/ledger-filter-bar";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { BareInput, BareSelect, SelectField, TextArea } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { useAction } from "@/hooks/use-action";
import { cn } from "@/lib/cn";
import { formatMoney, toPaise } from "@/lib/format";
import { newIdempotencyKey } from "@/lib/http";
import { ledgerApi } from "@/services/admin";

interface Line {
  readonly key: number;
  account: LedgerAccountCode;
  side: "DEBIT" | "CREDIT";
  amount: string;
  sellerId: string;
  orderId: string;
}

const blankLine = (key: number, side: Line["side"]): Line => ({
  key,
  account: "PLATFORM_ADJUSTMENTS",
  side,
  amount: "",
  sellerId: "",
  orderId: "",
});

// super admin only: post a balanced ADJUSTMENT journal by hand
export function AdjustTab() {
  const router = useRouter();
  const [currency, setCurrency] = useState("INR");
  const [reason, setReason] = useState("");
  const [lines, setLines] = useState<Line[]>([blankLine(1, "DEBIT"), blankLine(2, "CREDIT")]);
  // one key per attempt at this exact journal; any edit makes it a new request
  const keyRef = useRef<string | null>(null);

  const post = useAction(
    (key: string) =>
      ledgerApi.adjust(
        {
          currency,
          reason,
          lines: lines.map((line) => ({
            account: line.account,
            side: line.side,
            amountPaise: toPaise(line.amount),
            ...(line.sellerId ? { sellerId: line.sellerId } : {}),
            ...(line.orderId ? { orderId: line.orderId } : {}),
          })),
        },
        key,
      ),
    {
      success: "Adjustment posted",
      invalidate: [["admin", "ledger"]],
      onSuccess: (journal) => {
        keyRef.current = null;
        router.push(`/admin/ledger/journals/${journal.id}`);
      },
    },
  );

  const edit = (key: number, patch: Partial<Line>) => {
    keyRef.current = null;
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  };

  // an input aid only: the server checks the balance
  const typed = (side: Line["side"]) =>
    lines.filter((l) => l.side === side).reduce((sum, l) => sum + (toPaise(l.amount) || 0), 0);
  const debits = typed("DEBIT");
  const credits = typed("CREDIT");
  const missingSeller = lines.some((l) => l.account === "SELLER_PAYABLE" && !l.sellerId.trim());

  return (
    <Card>
      <CardHeader title="Post an adjustment journal">
        <span className="font-mono text-[10px] tracking-widest uppercase">
          Super admin · audited
        </span>
      </CardHeader>
      <form
        className="space-y-5 p-5"
        onSubmit={(event) => {
          event.preventDefault();
          keyRef.current ??= newIdempotencyKey();
          post.mutate(keyRef.current);
        }}
      >
        <div className="grid gap-4 sm:grid-cols-[160px_1fr]">
          <SelectField
            label="Currency"
            value={currency}
            onChange={(event) => {
              keyRef.current = null;
              setCurrency(event.target.value);
            }}
            options={CURRENCIES.map((c) => ({ value: c, label: c }))}
          />
          <TextArea
            label="Reason"
            rows={2}
            required
            minLength={5}
            maxLength={500}
            value={reason}
            onChange={(event) => {
              keyRef.current = null;
              setReason(event.target.value);
            }}
          />
        </div>

        <div className="ruled border-ink overflow-x-auto rounded-[3px] border-2">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="bg-ink text-card font-mono text-[10px] tracking-widest uppercase">
                <th className="px-3 py-2 text-left">Account</th>
                <th className="px-3 py-2 text-left">Side</th>
                <th className="px-3 py-2 text-left">Amount ({currency})</th>
                <th className="px-3 py-2 text-left">Seller id</th>
                <th className="px-3 py-2 text-left">Order id</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.key}>
                  <td className="px-2 py-1.5">
                    <BareSelect
                      aria-label="Account"
                      value={line.account}
                      onChange={(e) =>
                        edit(line.key, { account: e.target.value as LedgerAccountCode })
                      }
                      options={ACCOUNT_CODES.map((code) => ({ value: code, label: code }))}
                      className="py-1 font-mono text-xs"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <BareSelect
                      aria-label="Side"
                      value={line.side}
                      onChange={(e) => edit(line.key, { side: e.target.value as Line["side"] })}
                      options={[
                        { value: "DEBIT", label: "Debit" },
                        { value: "CREDIT", label: "Credit" },
                      ]}
                      className="py-1"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <BareInput
                      aria-label="Amount"
                      type="number"
                      min="0.01"
                      step="0.01"
                      required
                      value={line.amount}
                      onChange={(e) => edit(line.key, { amount: e.target.value })}
                      className="w-32 py-1"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <BareInput
                      aria-label="Seller id"
                      value={line.sellerId}
                      required={line.account === "SELLER_PAYABLE"}
                      placeholder={line.account === "SELLER_PAYABLE" ? "required" : ""}
                      onChange={(e) => edit(line.key, { sellerId: e.target.value.trim() })}
                      className="w-44 py-1 font-mono text-xs"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <BareInput
                      aria-label="Order id"
                      value={line.orderId}
                      onChange={(e) => edit(line.key, { orderId: e.target.value.trim() })}
                      className="w-44 py-1 font-mono text-xs"
                    />
                  </td>
                  <td className="px-2">
                    <button
                      type="button"
                      aria-label="Remove line"
                      disabled={lines.length <= 2}
                      onClick={() => {
                        keyRef.current = null;
                        setLines((current) => current.filter((l) => l.key !== line.key));
                      }}
                      className="hover:bg-tomato hover:text-card grid size-7 place-items-center rounded-full font-mono disabled:opacity-30"
                    >
                      ×
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <Button
            tone="paper"
            size="sm"
            disabled={lines.length >= 50}
            onClick={() => {
              keyRef.current = null;
              setLines((current) => [
                ...current,
                blankLine(Math.max(...current.map((l) => l.key)) + 1, "DEBIT"),
              ]);
            }}
          >
            + Add line
          </Button>
          <p
            className={cn(
              "font-mono text-xs font-bold tracking-wide uppercase",
              debits === credits && debits > 0 ? "text-mint" : "text-tomato",
            )}
          >
            Typed: Dr {formatMoney(debits, currency)} · Cr {formatMoney(credits, currency)}
          </p>
        </div>
        {missingSeller && (
          <p className="text-tomato text-xs font-semibold">
            Lines on SELLER_PAYABLE need a seller id.
          </p>
        )}
        <Button type="submit" tone="rose" busy={post.isPending} disabled={missingSeller}>
          Post journal
        </Button>
      </form>
    </Card>
  );
}

// super admin only: post the mirror image of a journal
export function ReverseJournalButton({ journal }: { journal: LedgerJournal }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const keyRef = useRef<string | null>(null);
  const reverse = useAction((key: string) => ledgerApi.reverse(journal.id, reason, key), {
    success: "Reversal posted",
    invalidate: [["admin", "ledger"]],
    onSuccess: (result) => {
      keyRef.current = null;
      setOpen(false);
      router.push(`/admin/ledger/journals/${result.id}`);
    },
  });

  return (
    <>
      <Button tone="danger" size="sm" onClick={() => setOpen(true)}>
        Reverse
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Reverse this journal">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            keyRef.current ??= newIdempotencyKey();
            reverse.mutate(keyRef.current);
          }}
        >
          <p className="text-ink-soft text-sm">
            Posts a REVERSAL journal with every line on the other side. The original stays in the
            books.
          </p>
          <TextArea
            label="Reason"
            required
            minLength={5}
            maxLength={500}
            value={reason}
            onChange={(event) => {
              keyRef.current = null;
              setReason(event.target.value);
            }}
          />
          <Button type="submit" tone="danger" busy={reverse.isPending}>
            Post reversal
          </Button>
        </form>
      </Modal>
    </>
  );
}
