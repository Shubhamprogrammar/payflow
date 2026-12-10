"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Logo } from "@/components/layout/logo";
import { buttonClass } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { canShop, useCart } from "@/hooks/use-cart";
import { isAdminRole } from "@/lib/constants";
import { notificationsApi } from "@/services/notifications";

const navigation = [
  { href: "/shop", label: "Everything" },
  { href: "/shop?type=PHYSICAL", label: "Goods" },
  { href: "/shop?type=DIGITAL", label: "Downloads" },
  { href: "/shop?type=SERVICE", label: "Services" },
] as const;

export function SiteHeader() {
  const { user, state, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const cart = useCart();
  const unread = useQuery({
    queryKey: ["notifications", "unread"],
    queryFn: notificationsApi.unreadCount,
    enabled: Boolean(user),
    refetchInterval: 60_000,
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, []);

  const rooms = user
    ? [
        canShop(user.role) && { href: "/account", label: "My Pocket" },
        user.role === "SELLER" && {
          href: "/seller",
          label: "The Stall",
        },
        isAdminRole(user.role) && { href: "/admin", label: "Back Office" },
      ].filter((room): room is { href: string; label: string } => Boolean(room))
    : [];

  return (
    <header className="bg-paper/95 border-ink sticky top-0 z-30 border-b-2 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-2 px-4 sm:gap-4 sm:px-6">
        <Link href="/" aria-label="PayFlow home" className="shrink-0">
          {/* phones under 360px: the mark only, so the buttons still fit */}
          <Logo className="max-[359px]:[&>span:last-child]:hidden" />
        </Link>

        <nav aria-label="Shop" className="hidden items-center gap-1 lg:flex">
          {navigation.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="hover:bg-marigold rounded-full px-3 py-1.5 font-mono text-xs font-bold tracking-wider uppercase"
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <form
          role="search"
          className="ml-auto hidden max-w-xs flex-1 md:block"
          onSubmit={(event) => {
            event.preventDefault();
            const q = new FormData(event.currentTarget).get("q");
            router.push(`/shop?q=${encodeURIComponent(String(q ?? ""))}`);
          }}
        >
          <input
            name="q"
            type="search"
            placeholder="Search the bazaar…"
            aria-label="Search products"
            className="bg-card border-ink focus:shadow-print-sm w-full rounded-full border-2 px-4 py-1.5 text-sm focus:outline-none"
          />
        </form>

        <div className="ml-auto flex items-center gap-2 md:ml-0">
          {user && (
            <Link
              href={rooms[0] ? `${rooms[0].href}/notifications` : "/account/notifications"}
              aria-label={`Notifications${unread.data?.unread ? `, ${unread.data.unread} unread` : ""}`}
              className="border-ink bg-card relative grid size-9 place-items-center rounded-full border-2"
            >
              <span aria-hidden>✉</span>
              {Boolean(unread.data?.unread) && (
                <span className="bg-rose border-ink absolute -top-1.5 -right-1.5 min-w-5 rounded-full border-2 px-1 text-center font-mono text-[10px] font-bold">
                  {unread.data?.unread}
                </span>
              )}
            </Link>
          )}

          {(!user || canShop(user.role)) && (
            <Link href="/cart" className={buttonClass("marigold", "sm", "rounded-full")}>
              Basket
              <span className="bg-ink text-card rounded-full px-1.5 font-mono text-[10px]">
                {cart.data?.itemCount ?? 0}
              </span>
            </Link>
          )}

          {state.status === "loading" ? (
            <span className="bg-paper-deep h-8 w-20 animate-pulse rounded-full" />
          ) : user ? (
            <div ref={menuRef} className="relative">
              <button
                type="button"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                onClick={() => setMenuOpen((open) => !open)}
                className="border-ink bg-card hover:bg-marigold-soft flex items-center gap-2 rounded-full border-2 py-0.5 pr-3 pl-0.5"
              >
                <span
                  aria-hidden
                  className="border-ink bg-cobalt text-card font-display grid size-7 place-items-center rounded-full border-2 text-xs font-black"
                >
                  {user.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="hidden max-w-28 truncate text-sm font-bold sm:block">
                  {user.name.split(" ")[0]}
                </span>
                <span className="sr-only">, account menu</span>
              </button>
              {menuOpen && (
                <div
                  role="menu"
                  onClick={() => setMenuOpen(false)}
                  className="bg-card border-ink shadow-print animate-rise absolute right-0 mt-2 w-60 rounded-[3px] border-2"
                >
                  <div className="border-ink border-b-2 border-dashed px-4 py-3">
                    <p className="font-bold">{user.name}</p>
                    <p className="text-ink-soft truncate text-xs">{user.email}</p>
                  </div>
                  {rooms.map((room) => (
                    <Link
                      key={room.href}
                      role="menuitem"
                      href={room.href}
                      className="hover:bg-marigold-soft block px-4 py-2 text-sm font-semibold"
                    >
                      {room.label} →
                    </Link>
                  ))}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={async () => {
                      await logout();
                      router.push("/");
                    }}
                    className="hover:bg-rose-soft border-ink w-full border-t-2 border-dashed px-4 py-2 text-left text-sm font-semibold"
                  >
                    Sign out
                  </button>
                </div>
              )}
            </div>
          ) : (
            <Link
              href={`/login?next=${encodeURIComponent(pathname)}`}
              className={buttonClass("ink", "sm", "rounded-full")}
            >
              Sign in
            </Link>
          )}
        </div>
      </div>

      <nav
        aria-label="Shop (small screens)"
        className="border-ink flex gap-1 overflow-x-auto border-t-2 border-dashed px-4 py-1.5 lg:hidden"
      >
        {navigation.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="shrink-0 rounded-full px-3 py-1 font-mono text-[11px] font-bold tracking-wider uppercase"
          >
            {item.label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
