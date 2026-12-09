"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { SellerActions } from "@/components/admin/seller-actions";
import { Mono } from "@/components/admin/toolbar";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader, DetailList } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Stamp } from "@/components/ui/stamp";
import { QueryState } from "@/components/ui/states";
import { formatDateTime, humanize } from "@/lib/format";
import { sellersApi } from "@/services/admin";

export default function AdminSellerPage() {
  const { id } = useParams<{ id: string }>();
  const query = useQuery({ queryKey: ["admin", "sellers", id], queryFn: () => sellersApi.get(id) });

  return (
    <QueryState query={query}>
      {(seller) => (
        <>
          <PageHeader
            kicker="Seller file"
            title={seller.businessName}
            actions={
              <ButtonLink
                href={`/admin/settlements/sellers/${seller.id}`}
                tone="marigold"
                size="sm"
              >
                Payouts →
              </ButtonLink>
            }
          >
            <Link href="/admin/sellers" className="underline underline-offset-4">
              ← All applications
            </Link>
          </PageHeader>
          <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
            <Card>
              <CardHeader title="Application">
                <Stamp status={seller.status} />
              </CardHeader>
              <div className="px-5 py-3">
                <DetailList
                  items={[
                    ["Business type", humanize(seller.businessType)],
                    ["Phone", seller.phone],
                    ["Country", seller.country],
                    ["Applied", formatDateTime(seller.createdAt)],
                    ["Reviewed", formatDateTime(seller.reviewedAt)],
                    Boolean(seller.rejectionReason) && ["Reason given", seller.rejectionReason],
                    ["Seller id", <Mono key="s">{seller.id}</Mono>],
                    ["User id", <Mono key="u">{seller.userId}</Mono>],
                  ]}
                />
                {seller.description && (
                  <p className="ruled mt-4 text-sm leading-9">{seller.description}</p>
                )}
              </div>
            </Card>
            <Card tone="rose" className="h-fit">
              <CardHeader title="Decide" />
              <div className="space-y-3 p-5 text-sm">
                <p>
                  Approve turns the applicant into a seller. Suspending hides every store and
                  product they have until reactivated.
                </p>
                <SellerActions seller={seller} />
              </div>
            </Card>
          </div>
        </>
      )}
    </QueryState>
  );
}
