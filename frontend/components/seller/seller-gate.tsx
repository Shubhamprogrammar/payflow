"use client";

import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState, ErrorState, Loading } from "@/components/ui/states";
import { isApiClientError } from "@/lib/api-client";
import { sellerProfileApi } from "@/services/auth";

export const SELLER_PROFILE_KEY = ["seller", "profile"] as const;

// the stall only opens for an approved seller profile. the api checks this too.
export function SellerGate({ children }: { children: ReactNode }) {
  const query = useQuery({
    queryKey: SELLER_PROFILE_KEY,
    queryFn: sellerProfileApi.mine,
    retry: false,
  });

  if (query.isPending) return <Loading label="Unlocking the stall…" />;

  const missing = isApiClientError(query.error) && query.error.status === 404;
  if (query.error && !missing) return <ErrorState error={query.error} />;

  const seller = query.data;
  if (!seller || seller.status !== "APPROVED") {
    const copy = !seller
      ? {
          title: "No stall here yet",
          body: "You need an approved seller profile before you can set up shop.",
        }
      : seller.status === "PENDING"
        ? {
            title: "Your application is in the pile",
            body: `We are reviewing ${seller.businessName}. You will get a note in your mailbox once it is decided.`,
          }
        : seller.status === "REJECTED"
          ? {
              title: "Application not approved",
              body: seller.rejectionReason
                ? `Reason: ${seller.rejectionReason}. You may apply again.`
                : "You may apply again.",
            }
          : {
              title: "Your stall is suspended",
              body: "Your stores and products are hidden while the suspension lasts. Contact support.",
            };
    return (
      <EmptyState
        title={copy.title}
        action={
          seller?.status !== "SUSPENDED" && seller?.status !== "PENDING" ? (
            <ButtonLink href="/account/become-seller" tone="marigold">
              Open a stall →
            </ButtonLink>
          ) : undefined
        }
      >
        {copy.body}
      </EmptyState>
    );
  }

  return <>{children}</>;
}
