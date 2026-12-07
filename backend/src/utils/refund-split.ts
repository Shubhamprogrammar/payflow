// how a refund is shared between the platform, the tax held for the government
// and the seller. the platform gives back the same share of its commission (and
// of the gst it holds) as the share of the order being refunded; the seller
// bears the rest.
//
// computed on the running total (cumulative rounding), so however the order is
// refunded in parts, the parts add up to exactly the order's commission and tax
// once everything is refunded. bigint keeps large amounts exact.
export interface OrderMoney {
  totalPaise: number;
  commissionPaise: number;
  taxPaise: number;
}

export const splitRefund = (
  order: OrderMoney,
  refundedBeforePaise: number,
  refundPaise: number,
) => {
  if (order.totalPaise <= 0) {
    return { commissionReversalPaise: 0, taxReversalPaise: 0, sellerAdjustmentPaise: refundPaise };
  }
  const total = BigInt(order.totalPaise);
  const shareOf = (part: number) => {
    const upTo = (refunded: number) => (BigInt(part) * BigInt(refunded)) / total;
    return Number(upTo(refundedBeforePaise + refundPaise) - upTo(refundedBeforePaise));
  };
  const commissionReversalPaise = shareOf(order.commissionPaise);
  const taxReversalPaise = shareOf(order.taxPaise);
  // can be -1 on one part when the seller's share of the order is 0 (two floors);
  // the parts still add up exactly, and the ledger posts it on the other side
  return {
    commissionReversalPaise,
    taxReversalPaise,
    sellerAdjustmentPaise: refundPaise - commissionReversalPaise - taxReversalPaise,
  };
};
