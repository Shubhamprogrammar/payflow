"use client";

import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useSellerProfile } from "@/components/account/seller-status";
import { VerifyBanner } from "@/components/account/verify-banner";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card, CardHeader, DetailList } from "@/components/ui/card";
import { CheckboxField, TextField } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { Stamp } from "@/components/ui/stamp";
import { Loading } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { useAuth } from "@/hooks/use-auth";
import { formatDate, humanize } from "@/lib/format";
import { authApi, preferencesApi } from "@/services/auth";
import { isAdminRole } from "@/lib/constants";

function ChangePassword() {
  const { adopt } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const change = useAction(
    () => authApi.changePassword({ currentPassword: current, newPassword: next }),
    {
      success: "Password changed. Other devices were signed out.",
      onSuccess: (session) => {
        adopt(session);
        setCurrent("");
        setNext("");
      },
    },
  );
  return (
    <form
      className="space-y-4 p-5"
      onSubmit={(event) => {
        event.preventDefault();
        change.mutate(undefined);
      }}
    >
      <TextField
        label="Current password"
        type="password"
        autoComplete="current-password"
        required
        value={current}
        onChange={(event) => setCurrent(event.target.value)}
      />
      <TextField
        label="New password"
        type="password"
        autoComplete="new-password"
        required
        minLength={8}
        maxLength={128}
        value={next}
        onChange={(event) => setNext(event.target.value)}
        hint="At least 8 characters."
      />
      <Button type="submit" tone="ink" busy={change.isPending}>
        Change password
      </Button>
    </form>
  );
}

function EmailPreference() {
  const prefs = useQuery({ queryKey: ["notification-preferences"], queryFn: preferencesApi.get });
  const save = useAction(preferencesApi.set, {
    success: (result) =>
      result.notifyByEmail ? "We will email you updates" : "Email updates turned off",
    invalidate: [["notification-preferences"]],
  });
  if (prefs.isPending) return <Loading />;
  return (
    <div className="p-5">
      <CheckboxField
        label="Email me about orders, refunds and bookings"
        checked={prefs.data?.notifyByEmail ?? false}
        disabled={save.isPending || !prefs.data}
        onChange={(event) => save.mutate({ notifyByEmail: event.target.checked })}
      />
      <p className="text-ink-faint mt-2 text-xs">The mailbox in the app always gets them.</p>
    </div>
  );
}

export default function ProfilePage() {
  const { user, logout } = useAuth();
  const router = useRouter();
  const staff = isAdminRole(user?.role);
  const seller = useSellerProfile();
  const everywhere = useAction(() => authApi.logoutAll(), {
    success: "Signed out on every device",
    onSuccess: async () => {
      await logout();
      router.push("/login");
    },
  });

  if (!user) return null;

  return (
    <>
      <PageHeader kicker={staff ? "Back Office" : "My Pocket"} title="Profile" />
      <VerifyBanner />
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card tone="cobalt" className="lg:row-span-2">
          <CardHeader title="Your pass" />
          <div className="p-5">
            <div className="flex items-center gap-4">
              <span className="bg-cobalt text-card border-ink font-display grid size-16 -rotate-6 place-items-center rounded-full border-2 text-3xl font-black">
                {user.name.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0">
                <p className="font-display text-2xl font-black">{user.name}</p>
                <p className="text-ink-soft truncate text-sm">{user.email}</p>
              </div>
            </div>
            <DetailList
              className="mt-4"
              items={[
                ["Role", humanize(user.role)],
                [
                  "Email",
                  user.emailVerified ? (
                    <Stamp key="v" status="APPROVED" label="Confirmed" />
                  ) : (
                    <Stamp key="v" status="PENDING" label="Unconfirmed" />
                  ),
                ],
                ["Member since", formatDate(user.createdAt)],
                !staff && [
                  "Seller application",
                  seller.isPending ? (
                    "…"
                  ) : seller.data ? (
                    <Stamp key="s" status={seller.data.status} />
                  ) : (
                    "None"
                  ),
                ],
              ]}
            />
            {!staff && seller.data?.status === "REJECTED" && seller.data.rejectionReason && (
              <p className="text-ink-soft mt-2 text-xs">“{seller.data.rejectionReason}”</p>
            )}
            <div className="mt-5 flex flex-wrap gap-2">
              {staff ? null : user.role === "SELLER" ? (
                <ButtonLink href="/seller" tone="marigold" size="sm">
                  Go to The Stall
                </ButtonLink>
              ) : (
                <ButtonLink href="/account/become-seller" tone="marigold" size="sm">
                  {seller.data ? "Seller application" : "Open a stall"}
                </ButtonLink>
              )}
              <Button
                tone="danger"
                size="sm"
                busy={everywhere.isPending}
                onClick={() => everywhere.mutate(undefined)}
              >
                Sign out everywhere
              </Button>
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader title="Change password" />
          <ChangePassword />
        </Card>

        <Card>
          <CardHeader title="Email updates" />
          <EmailPreference />
        </Card>
      </div>
    </>
  );
}
