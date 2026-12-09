"use client";

import type { ReactNode } from "react";
import { DashboardShell, type NavGroup } from "@/components/layout/dashboard-shell";

const nav: NavGroup[] = [
  {
    items: [
      { href: "/account", label: "Overview" },
      { href: "/account/orders", label: "Orders" },
      { href: "/account/payments", label: "Payments" },
      { href: "/account/refunds", label: "Refunds" },
      { href: "/account/downloads", label: "Downloads" },
      { href: "/account/bookings", label: "Bookings" },
    ],
  },
  {
    title: "You",
    items: [
      { href: "/account/notifications", label: "Mailbox" },
      { href: "/account/profile", label: "Profile" },
      { href: "/account/become-seller", label: "Open a stall", roles: ["CUSTOMER"] },
    ],
  },
];

// "My Pocket": the buyer's room
export default function AccountLayout({ children }: { children: ReactNode }) {
  return (
    <DashboardShell
      room="My Pocket"
      tagline="What you bought & booked"
      tone="cobalt"
      roles={["CUSTOMER", "SELLER"]}
      nav={nav}
    >
      {children}
    </DashboardShell>
  );
}
