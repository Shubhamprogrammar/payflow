"use client";

import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { useAuth } from "@/hooks/use-auth";
import { authApi } from "@/services/auth";

// a sticky note asking the person to confirm their email
export function VerifyBanner() {
  const { user } = useAuth();
  const resend = useAction(() => authApi.resendVerification(), {
    success: "A fresh link is on its way",
  });
  if (!user || user.emailVerified) return null;
  return (
    <div className="bg-marigold border-ink shadow-print mb-8 flex -rotate-[0.4deg] flex-wrap items-center justify-between gap-3 rounded-[3px] border-2 px-5 py-4">
      <div>
        <p className="font-display text-lg font-bold">Confirm your email</p>
        <p className="text-sm">
          We sent a link to <strong>{user.email}</strong>. You need it to open a stall.
        </p>
      </div>
      <Button tone="ink" size="sm" busy={resend.isPending} onClick={() => resend.mutate(undefined)}>
        Send it again
      </Button>
    </div>
  );
}
