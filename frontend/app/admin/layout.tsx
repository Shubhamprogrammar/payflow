"use client";

import type { ReactNode } from "react";
import { DashboardShell, type NavGroup } from "@/components/layout/dashboard-shell";

const nav: NavGroup[] = [
  { items: [{ href: "/admin", label: "Overview" }] },
  {
    title: "People",
    items: [
      { href: "/admin/users", label: "Users" },
      { href: "/admin/sellers", label: "Sellers" },
    ],
  },
  {
    title: "Market",
    items: [
      { href: "/admin/catalog", label: "Stores & products" },
      { href: "/admin/orders", label: "Orders" },
      { href: "/admin/bookings", label: "Bookings" },
      { href: "/admin/commissions", label: "Commissions" },
    ],
  },
  {
    title: "Money in",
    items: [
      { href: "/admin/payments", label: "Payments" },
      { href: "/admin/refunds", label: "Refunds" },
      { href: "/admin/webhooks", label: "Webhooks" },
      { href: "/admin/providers", label: "Providers & routing" },
    ],
  },
  {
    title: "Books",
    items: [
      { href: "/admin/ledger", label: "Ledger" },
      { href: "/admin/settlements", label: "Settlements" },
      { href: "/admin/reconciliation", label: "Reconciliation" },
    ],
  },
  {
    title: "Desk",
    items: [
      { href: "/admin/analytics", label: "Analytics" },
      { href: "/admin/audit-logs", label: "Audit logs", roles: ["SUPER_ADMIN"] },
      { href: "/admin/system", label: "System" },
      { href: "/admin/notifications", label: "Mailbox" },
      { href: "/admin/profile", label: "Profile" },
    ],
  },
];

// "Back Office": the admins' room
export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <DashboardShell
      room="Back Office"
      tagline="Where the books are kept"
      tone="rose"
      roles={["ADMIN", "SUPER_ADMIN"]}
      nav={nav}
    >
      {children}
    </DashboardShell>
  );
}
