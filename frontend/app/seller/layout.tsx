"use client";

import type { ReactNode } from "react";
import { DashboardShell, type NavGroup } from "@/components/layout/dashboard-shell";

const nav: NavGroup[] = [
  {
    items: [
      { href: "/seller", label: "Overview" },
      { href: "/seller/store", label: "Storefront" },
      { href: "/seller/products", label: "Products" },
      { href: "/seller/inventory", label: "Inventory" },
      { href: "/seller/coupons", label: "Coupons" },
    ],
  },
  {
    title: "Trade",
    items: [
      { href: "/seller/orders", label: "Orders" },
      { href: "/seller/refunds", label: "Refunds" },
      { href: "/seller/bookings", label: "Bookings" },
    ],
  },
  {
    title: "Money",
    items: [
      { href: "/seller/earnings", label: "Earnings" },
      { href: "/seller/commissions", label: "Commissions" },
      { href: "/seller/settlements", label: "Payouts" },
      { href: "/seller/analytics", label: "Analytics" },
    ],
  },
  { title: "Desk", items: [{ href: "/seller/notifications", label: "Mailbox" }] },
];

// "The Stall": the seller's room
export default function SellerLayout({ children }: { children: ReactNode }) {
  return (
    <DashboardShell
      room="The Stall"
      tagline="Your shop behind the counter"
      tone="marigold"
      roles={["SELLER"]}
      nav={nav}
    >
      {children}
    </DashboardShell>
  );
}
