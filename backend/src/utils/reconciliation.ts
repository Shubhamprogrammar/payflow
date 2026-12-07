import type { ReconciliationIssue, ReconciliationKind } from "../config/constants.js";

// pure comparison of our records with the provider's. the service gathers both
// sides; this decides what does not match. no database or provider here.

// every status on both sides comes down to: finished, still going, or did not happen
export type RecordState = "DONE" | "PENDING" | "FAILED";

export interface InternalRecord {
  // our id (payment, refund, transfer)
  id: string;
  // the provider's id, null when we never got one (no answer)
  providerId: string | null;
  amountPaise: number;
  currency: string;
  state: RecordState;
  // when it entered its current state (or was sent): used for DELAYED
  since: Date;
  // the fee in our ledger (payments only; null = none booked)
  feePaise?: number | null;
  // false when the money moved but no journal exists
  journaled?: boolean;
}

export interface ProviderRecord {
  providerId: string;
  amountPaise: number;
  currency: string;
  state: RecordState;
  feePaise?: number | null;
  // our record this belongs to, when the provider tells us (e.g. every try on
  // one payment's order). an extra finished record in a known group is a duplicate.
  groupId?: string | null;
}

export interface Finding {
  kind: ReconciliationKind;
  issue: ReconciliationIssue;
  internalId: string | null;
  providerId: string | null;
  internalAmountPaise: number | null;
  providerAmountPaise: number | null;
  internalState: RecordState | null;
  providerState: RecordState | null;
  currency: string | null;
  // the provider's fee, for FEE_MISMATCH
  providerFeePaise: number | null;
  detail: string;
}

export interface CompareOptions {
  now: Date;
  delayedAfterMs: number;
  // payments: compare the provider's fee with the fee in our ledger
  checkFees?: boolean;
}

const unmatchedIssue = (kind: ReconciliationKind): ReconciliationIssue => {
  if (kind === "REFUND") return "UNMATCHED_REFUND";
  if (kind === "TRANSFER") return "UNMATCHED_TRANSFER";
  return "MISSING_INTERNAL";
};

export const compareRecords = (
  kind: ReconciliationKind,
  internal: readonly InternalRecord[],
  provider: readonly ProviderRecord[],
  options: CompareOptions,
): Finding[] => {
  const findings: Finding[] = [];
  const finding = (
    issue: ReconciliationIssue,
    ours: InternalRecord | null,
    theirs: ProviderRecord | null,
    detail: string,
  ) =>
    findings.push({
      kind,
      issue,
      internalId: ours?.id ?? null,
      providerId: theirs?.providerId ?? ours?.providerId ?? null,
      internalAmountPaise: ours?.amountPaise ?? null,
      providerAmountPaise: theirs?.amountPaise ?? null,
      internalState: ours?.state ?? null,
      providerState: theirs?.state ?? null,
      currency: ours?.currency ?? theirs?.currency ?? null,
      providerFeePaise: theirs?.feePaise ?? null,
      detail,
    });
  const late = (r: InternalRecord) =>
    options.now.getTime() - r.since.getTime() > options.delayedAfterMs;

  // the same provider record may come from two sources (report and api): keep one
  const theirs = new Map<string, ProviderRecord>();
  for (const p of provider) theirs.set(p.providerId, { ...theirs.get(p.providerId), ...p });

  const seen = new Map<string, InternalRecord>();
  for (const ours of internal) {
    if (!ours.providerId) {
      // we never heard back: only a problem once it has been too long
      if (ours.state === "PENDING" && late(ours)) {
        finding("DELAYED", ours, null, "No provider id and no final answer");
      }
      continue;
    }
    const first = seen.get(ours.providerId);
    if (first) {
      finding("DUPLICATE", ours, null, `Same provider record as ${first.id}`);
      continue;
    }
    seen.set(ours.providerId, ours);

    const match = theirs.get(ours.providerId);
    if (!match) {
      if (ours.state === "DONE") {
        finding("MISSING_PROVIDER", ours, null, "The provider has no such record");
      } else if (ours.state === "PENDING" && late(ours)) {
        finding("DELAYED", ours, null, "Not final and not found at the provider");
      }
      continue;
    }
    if (match.amountPaise !== ours.amountPaise || match.currency !== ours.currency) {
      finding(
        "AMOUNT_MISMATCH",
        ours,
        match,
        `Ours ${ours.amountPaise} ${ours.currency}, provider ${match.amountPaise} ${match.currency}`,
      );
    }
    if (match.state !== ours.state) {
      finding("STATUS_MISMATCH", ours, match, `Ours ${ours.state}, provider ${match.state}`);
    } else if (ours.state === "PENDING" && late(ours)) {
      finding("DELAYED", ours, match, "Still not final on either side");
    }
    if (
      options.checkFees &&
      ours.state === "DONE" &&
      match.state === "DONE" &&
      match.feePaise != null &&
      match.feePaise !== (ours.feePaise ?? null)
    ) {
      finding(
        "FEE_MISMATCH",
        ours,
        match,
        ours.feePaise == null
          ? `Fee ${match.feePaise} not in the ledger`
          : `Ledger fee ${ours.feePaise}, provider ${match.feePaise}`,
      );
    }
    if (ours.state === "DONE" && ours.journaled === false) {
      finding("MISSING_JOURNAL", ours, match, "No ledger journal for this money");
    }
  }

  for (const p of theirs.values()) {
    if (seen.has(p.providerId) || p.state === "FAILED") continue;
    if (p.groupId && p.state === "DONE") {
      finding("DUPLICATE", null, p, `A second finished record for ${p.groupId}`);
    } else {
      finding(unmatchedIssue(kind), null, p, "Not found in our records");
    }
  }
  return findings;
};
