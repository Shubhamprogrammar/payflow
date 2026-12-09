"use client";

import type { SellerBusinessType } from "@/types/api";
import { useState } from "react";
import { SELLER_PROFILE_KEY, useSellerProfile } from "@/components/account/seller-status";
import { VerifyBanner } from "@/components/account/verify-banner";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader, DetailList } from "@/components/ui/card";
import { SelectField, TextArea, TextField } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { Stamp } from "@/components/ui/stamp";
import { QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { useAuth } from "@/hooks/use-auth";
import { formatDate, humanize } from "@/lib/format";
import { sellerProfileApi } from "@/services/auth";

const BUSINESS_TYPES: { value: SellerBusinessType; label: string }[] = [
  { value: "INDIVIDUAL", label: "Just me" },
  { value: "PARTNERSHIP", label: "Partnership" },
  { value: "COMPANY", label: "Company" },
];

function ApplicationForm({ again }: { again: boolean }) {
  const { user } = useAuth();
  const [form, setForm] = useState({
    businessName: "",
    businessType: "INDIVIDUAL" as SellerBusinessType,
    phone: "+91",
    country: "IN",
    description: "",
  });
  const set = (field: keyof typeof form) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [field]: event.target.value }));

  const apply = useAction(
    () =>
      sellerProfileApi.apply({
        ...form,
        country: form.country.toUpperCase(),
        description: form.description.trim() || undefined,
      }),
    { success: "Application sent. We will review it soon.", invalidate: [SELLER_PROFILE_KEY] },
  );

  const blocked = !user?.emailVerified;

  return (
    <form
      className="grid gap-5 p-5 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        apply.mutate(undefined);
      }}
    >
      <TextField
        label="Stall name"
        required
        minLength={2}
        maxLength={120}
        value={form.businessName}
        onChange={set("businessName")}
        className="sm:col-span-2"
      />
      <SelectField
        label="Business type"
        options={BUSINESS_TYPES}
        value={form.businessType}
        onChange={set("businessType")}
      />
      <TextField
        label="Phone"
        type="tel"
        required
        pattern="\+[1-9][0-9]{6,14}"
        value={form.phone}
        onChange={set("phone")}
        hint="With country code, like +919876543210."
      />
      <TextField
        label="Country"
        required
        minLength={2}
        maxLength={2}
        value={form.country}
        onChange={set("country")}
        hint="Two letters, like IN."
      />
      <TextArea
        label="What will you sell?"
        maxLength={1000}
        value={form.description}
        onChange={set("description")}
        className="sm:col-span-2"
      />
      <div className="sm:col-span-2">
        <Button type="submit" tone="marigold" size="lg" busy={apply.isPending} disabled={blocked}>
          {again ? "Apply again" : "Send my application"} →
        </Button>
        {blocked && (
          <p className="text-tomato mt-2 text-xs font-semibold">
            Confirm your email first (see the note above).
          </p>
        )}
      </div>
    </form>
  );
}

export default function BecomeSellerPage() {
  const { reloadUser } = useAuth();
  const seller = useSellerProfile();
  const refresh = useAction(() => reloadUser(), { success: "Your pass is up to date" });

  return (
    <>
      <PageHeader kicker="Open a stall" title="Sell at the bazaar">
        Tell us about your business. Once an admin approves it, you get The Stall: a storefront,
        products, orders and payouts.
      </PageHeader>
      <VerifyBanner />
      <QueryState query={seller}>
        {(profile) =>
          profile && profile.status !== "REJECTED" ? (
            <Card tone={profile.status === "APPROVED" ? "mint" : "marigold"}>
              <CardHeader title={profile.businessName}>
                <Stamp status={profile.status} className="text-xs" />
              </CardHeader>
              <div className="p-5">
                <DetailList
                  items={[
                    ["Business type", humanize(profile.businessType)],
                    ["Phone", profile.phone],
                    ["Country", profile.country],
                    ["Applied", formatDate(profile.createdAt)],
                    Boolean(profile.reviewedAt) && ["Reviewed", formatDate(profile.reviewedAt)],
                  ]}
                />
                {profile.status === "PENDING" && (
                  <p className="mt-4 text-sm">
                    Your application is in the review pile. We will put a note in your mailbox.
                  </p>
                )}
                {profile.status === "SUSPENDED" && (
                  <p className="mt-4 text-sm">
                    Your stall is suspended. Contact support to find out more.
                  </p>
                )}
                {profile.status === "APPROVED" && (
                  <div className="mt-4 space-y-3">
                    <p className="text-sm">
                      Approved! If The Stall does not open for you yet, refresh your pass (or sign
                      out and back in).
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <ButtonLink href="/seller" tone="ink">
                        Go to The Stall →
                      </ButtonLink>
                      <Button
                        tone="paper"
                        busy={refresh.isPending}
                        onClick={() => refresh.mutate(undefined)}
                      >
                        Refresh my pass
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </Card>
          ) : (
            <Card>
              <CardHeader title={profile ? "Apply again" : "Application form"} />
              {profile?.status === "REJECTED" && (
                <p className="bg-tomato-soft border-ink border-b-2 px-5 py-3 text-sm">
                  Your last application was turned down
                  {profile.rejectionReason ? `: “${profile.rejectionReason}”` : "."} You can fix it
                  and apply again.
                </p>
              )}
              <ApplicationForm again={Boolean(profile)} />
            </Card>
          )
        }
      </QueryState>
    </>
  );
}
