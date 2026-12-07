import type { Request, Response } from "express";
import { getAuth, getRequestMeta } from "../middlewares/auth.middleware.js";
import {
  accountListQuerySchema,
  adjustmentSchema,
  checkIntegrity,
  commissionReport,
  commissionReportQuerySchema,
  earningsEntriesQuerySchema,
  entryListQuerySchema,
  getJournal,
  getMyEarnings,
  journalListQuerySchema,
  ledgerIdParamsSchema,
  listAccounts,
  listEntries,
  listJournals,
  listMyEarningEntries,
  postAdjustment,
  rebuildSellerBalances,
  reverseJournal,
  reverseJournalSchema,
  trialBalance,
  trialBalanceQuerySchema,
  verifySellerBalances,
} from "../services/ledger.service.js";
import { getMyPayoutBreakdown, type SettlementDeps } from "../services/settlement.service.js";
import { paginationMeta, sendSuccess } from "../utils/response.js";
import { validateRequest } from "../utils/validation.js";

// deps are needed only by the seller's /earnings (the payout side)
export const createLedgerController = (deps?: SettlementDeps) => {
  // ---------- admin (read) ----------

  // GET /ledger/accounts: accounts with their balances
  const accounts = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: accountListQuerySchema });
    const { accounts: rows, total } = await listAccounts(query);
    sendSuccess(res, 200, rows, paginationMeta(query.page, query.limit, total));
  };

  // GET /ledger/journals
  const journals = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: journalListQuerySchema });
    const { journals: rows, total } = await listJournals(query);
    sendSuccess(res, 200, rows, paginationMeta(query.page, query.limit, total));
  };

  // GET /ledger/journals/:id
  const journal = async (req: Request, res: Response) => {
    const { params } = validateRequest(req, { params: ledgerIdParamsSchema });
    sendSuccess(res, 200, await getJournal(params.id));
  };

  // GET /ledger/entries
  const entries = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: entryListQuerySchema });
    const { entries: rows, total } = await listEntries(query);
    sendSuccess(res, 200, rows, paginationMeta(query.page, query.limit, total));
  };

  // GET /ledger/trial-balance?currency=INR
  const trial = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: trialBalanceQuerySchema });
    sendSuccess(res, 200, await trialBalance(query));
  };

  // GET /ledger/integrity
  const integrity = async (_req: Request, res: Response) => {
    sendSuccess(res, 200, await checkIntegrity());
  };

  // GET /ledger/commissions?currency=INR
  const commissions = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: commissionReportQuerySchema });
    sendSuccess(res, 200, await commissionReport(query));
  };

  // GET /ledger/seller-balances/verify
  const verifyBalances = async (_req: Request, res: Response) => {
    sendSuccess(res, 200, await verifySellerBalances());
  };

  // ---------- super admin (write) ----------

  // POST /ledger/journals: a manual adjustment
  const adjust = async (req: Request, res: Response) => {
    const { body } = validateRequest(req, { body: adjustmentSchema });
    sendSuccess(res, 201, await postAdjustment(getAuth(res), body, getRequestMeta(req, res)));
  };

  // POST /ledger/journals/:id/reverse
  const reverse = async (req: Request, res: Response) => {
    const { params, body } = validateRequest(req, {
      params: ledgerIdParamsSchema,
      body: reverseJournalSchema,
    });
    sendSuccess(
      res,
      201,
      await reverseJournal(getAuth(res), params.id, body, getRequestMeta(req, res)),
    );
  };

  // POST /ledger/seller-balances/rebuild
  const rebuildBalances = async (req: Request, res: Response) => {
    sendSuccess(res, 200, await rebuildSellerBalances(getAuth(res), getRequestMeta(req, res)));
  };

  // ---------- seller ----------

  // GET /earnings: what was earned (ledger) and where it stands for payout
  const myEarnings = async (_req: Request, res: Response) => {
    const auth = getAuth(res);
    const [earned, payouts] = await Promise.all([
      getMyEarnings(auth),
      deps ? getMyPayoutBreakdown(auth, deps) : Promise.resolve([]),
    ]);
    sendSuccess(
      res,
      200,
      earned.map((e) => {
        const p = payouts.find((x) => x.currency === e.currency);
        return {
          ...e,
          pendingPaise: p?.pendingPaise ?? 0,
          availablePaise: p?.availablePaise ?? 0,
          heldPaise: p?.heldPaise ?? 0,
          inTransitPaise: p?.inTransitPaise ?? 0,
          deficitPaise: p?.deficitPaise ?? 0,
          paidOutPaise: p?.paidOutPaise ?? 0,
        };
      }),
    );
  };

  // GET /earnings/entries
  const myEntries = async (req: Request, res: Response) => {
    const { query } = validateRequest(req, { query: earningsEntriesQuerySchema });
    const { entries: rows, total } = await listMyEarningEntries(getAuth(res), query);
    sendSuccess(res, 200, rows, paginationMeta(query.page, query.limit, total));
  };

  return {
    accounts,
    journals,
    journal,
    entries,
    trial,
    integrity,
    commissions,
    verifyBalances,
    adjust,
    reverse,
    rebuildBalances,
    myEarnings,
    myEntries,
  };
};
