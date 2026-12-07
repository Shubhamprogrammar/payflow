import mongoose from "mongoose";
import type { AppConfig } from "../config/env.js";
import { SimulatedTransfer } from "../models/simulated-transfer.model.js";
import { isDuplicateKeyError } from "../utils/errors.js";
import {
  createProviderError,
  type CreateTransferInput,
  type ProviderTransfer,
} from "./providers/payment-provider.js";

// the internal payout rail (SETTLEMENT_PROVIDER=SIMULATOR, the default). it pays
// nobody: it plays a bank-transfer rail with records of its own, so the whole
// payout flow (initiated -> processed -> settled, failures, lost replies,
// reconciliation) runs end to end without a real account. same calls as the
// razorpay route functions of the PaymentProvider, so the settlement service
// treats both alike.
//
// a new transfer is PENDING; the first check moves it to `behaviour.outcome`
// (PROCESSED by default); SETTLEMENT_SIMULATOR_SETTLE_SECONDS after that it is
// settled. tests change `behaviour` to make it time out, lose replies or fail.

type SimulatedRow = InstanceType<typeof SimulatedTransfer>;

const toTransfer = (row: SimulatedRow): ProviderTransfer => ({
  id: row.providerTransferId,
  accountId: row.accountId ?? "SIMULATED",
  amountPaise: row.amountPaise,
  currency: row.currency,
  status: row.status,
  settled: row.settled,
  receipt: row.receipt,
  createdAt: row.createdAt,
});

export const createPayoutSimulator = (config: AppConfig) => {
  const behaviour = {
    // ok | timeout (nothing happened) | lost-reply (made, the answer got lost) | reject
    transfer: "ok" as "ok" | "timeout" | "lost-reply" | "reject",
    // what a pending transfer becomes on its first check
    outcome: "PROCESSED" as "PROCESSED" | "FAILED",
  };
  const uncertain = () => createProviderError("SIMULATOR", "UNCERTAIN", "Simulator timed out");

  const createTransfer = async (input: CreateTransferInput) => {
    if (behaviour.transfer === "timeout") throw uncertain();
    if (behaviour.transfer === "reject") {
      throw createProviderError("SIMULATOR", "REJECTED", "Simulated rejection", "REJECTED");
    }
    let row: SimulatedRow | null;
    try {
      row = await SimulatedTransfer.create({
        providerTransferId: `sim_trf_${input.receipt}`,
        receipt: input.receipt,
        accountId: input.accountId,
        amountPaise: input.amountPaise,
        currency: input.currency,
        status: "PENDING",
      });
    } catch (error) {
      // the same transfer sent again: a real rail with an idempotency key answers
      // with the first one
      if (!isDuplicateKeyError(error)) throw error;
      row = await SimulatedTransfer.findOne({ receipt: input.receipt });
    }
    if (!row) throw uncertain();
    if (behaviour.transfer === "lost-reply") throw uncertain();
    return toTransfer(row);
  };

  // reading a transfer also moves it along, as time passes on a real rail
  const fetchTransfer = async (transferId: string, now = new Date()) => {
    const row = await SimulatedTransfer.findOne({ providerTransferId: transferId });
    if (!row) throw createProviderError("SIMULATOR", "REJECTED", "No such transfer", "NOT_FOUND");
    if (row.status === "PENDING") {
      row.status = behaviour.outcome;
      if (row.status === "PROCESSED") row.processedAt = now;
    }
    if (
      row.status === "PROCESSED" &&
      !row.settled &&
      row.processedAt &&
      now.getTime() - row.processedAt.getTime() >= config.settlements.simulatorSettleSeconds * 1000
    ) {
      row.settled = true;
      row.settledAt = now;
    }
    if (row.isModified()) await row.save();
    return toTransfer(row);
  };

  const listTransfers = async (from: Date, to: Date) => {
    const rows = await SimulatedTransfer.find({
      createdAt: mongoose.trusted({ $gte: from, $lt: to }),
    }).sort({ createdAt: 1 });
    return rows.map(toTransfer);
  };

  // plays the bank sending a transfer back (tests and manual trials)
  const reverseTransfer = async (transferId: string) => {
    await SimulatedTransfer.updateOne(
      { providerTransferId: transferId, status: "PROCESSED" },
      { $set: { status: "REVERSED" } },
    );
  };

  return { behaviour, createTransfer, fetchTransfer, listTransfers, reverseTransfer };
};

export type PayoutSimulator = ReturnType<typeof createPayoutSimulator>;
