"use client";

import Link from "next/link";
import { useAuth } from "@/hooks/use-auth";
import { isAdminRole } from "@/lib/constants";
import { Logo } from "@/components/layout/logo";

const columns = [
  {
    title: "Browse",
    links: [
      { href: "/shop?type=PHYSICAL", label: "Goods" },
      { href: "/shop?type=DIGITAL", label: "Downloads" },
      { href: "/shop?type=SERVICE", label: "Services" },
    ],
  },
  {
    title: "Your corner",
    links: [
      { href: "/account", label: "My Pocket", show: "not-admin" },
      { href: "/account/become-seller", label: "Open a stall", show: "not-seller" },
      { href: "/seller", label: "The Stall", show: "seller" },
    ],
  },
  {
    title: "Behind the counter",
    links: [
      { href: "/status", label: "Press room status" },
      { href: "/admin", label: "Back Office", show: "admin" },
    ],
  },
] as const;

export function SiteFooter() {
  const { user } = useAuth();
  // only show a link to the people who can open it
  const staff = isAdminRole(user?.role);
  const seller = user?.role === "SELLER";
  const canSee = (show?: string) => {
    if (show === "admin") return staff;
    if (show === "seller") return seller;
    if (show === "not-admin") return !staff;
    if (show === "not-seller") return !seller && !staff;
    return true;
  };
  return (
    <footer className="bg-ink text-paper mt-20">
      <div className="mx-auto grid max-w-7xl gap-10 px-6 py-14 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div>
          <div className="bg-paper text-ink inline-block rounded-[3px] px-3 py-2">
            <Logo />
          </div>
          <p className="text-paper/70 mt-4 max-w-xs text-sm">
            An independent bazaar. Every rupee that changes hands is written twice in the ledger,
            and every seller is paid from it.
          </p>
        </div>
        {columns.map((column) => (
          <div key={column.title}>
            <p className="text-marigold font-mono text-[11px] font-bold tracking-[0.2em] uppercase">
              {column.title}
            </p>
            <ul className="mt-3 space-y-2 text-sm">
              {column.links
                .filter((link) => canSee("show" in link ? link.show : undefined))
                .map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="hover:text-rose underline-offset-4 hover:underline"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-paper/20 border-t border-dashed">
        <div className="text-paper/50 mx-auto flex max-w-7xl flex-wrap justify-between gap-x-6 gap-y-1 px-6 py-4 font-mono text-[11px] tracking-wider uppercase">
          <p>Printed on PayFlow · Razorpay & Stripe · Double-entry since day one</p>
          <p>
            Developed by <span className="text-marigold font-bold">Shubham Maurya</span>
          </p>
        </div>
      </div>
    </footer>
  );
}
