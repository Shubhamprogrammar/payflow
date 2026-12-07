// how a refund is shared between the platform and the seller.
// the platform gives back the same share of its commission as the share of the
// order being refunded; the seller bears the rest.
//
// computed on the running total (cumulative rounding), so however the order is
// refunded in parts, the parts add up to exactly the order's commission once
// everything is refunded. bigint keeps large amounts exact.
export const splitRefund = (
  orderTotalPaise: number,
  orderCommissionPaise: number,
  refundedBeforePaise: number,
  refundPaise: number,
) => {
  if (orderTotalPaise <= 0)
    return { commissionReversalPaise: 0, sellerAdjustmentPaise: refundPaise };
  const total = BigInt(orderTotalPaise);
  const commission = BigInt(orderCommissionPaise);
  const shareUpTo = (refunded: number) => (commission * BigInt(refunded)) / total;
  const reversal = Number(
    shareUpTo(refundedBeforePaise + refundPaise) - shareUpTo(refundedBeforePaise),
  );
  return { commissionReversalPaise: reversal, sellerAdjustmentPaise: refundPaise - reversal };
};
