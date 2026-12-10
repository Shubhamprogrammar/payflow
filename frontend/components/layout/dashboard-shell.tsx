"use client";

import type { UserRole } from "@/types/api";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState, Loading } from "@/components/ui/states";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/cn";
import { HOME_FOR_ROLE } from "@/lib/constants";

export interface NavItem {
  readonly href: string;
  readonly label: string;
  // only these roles see the tab (defaults to every role allowed in the room)
  readonly roles?: readonly UserRole[];
}

export interface NavGroup {
  readonly title?: string;
  readonly items: readonly NavItem[];
}

const roomTone = {
  cobalt: { band: "bg-cobalt text-card", active: "bg-cobalt text-card" },
  marigold: { band: "bg-marigold text-ink", active: "bg-marigold text-ink" },
  rose: { band: "bg-rose text-ink", active: "bg-rose text-ink" },
} as const;

// sends anonymous visitors to sign in and back again
export const useRequireAuth = () => {
  const { state } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    if (state.status === "anonymous") {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [state.status, router, pathname]);
  return state;
};

/**
 * One "room" of the app (customer, seller, admin). The side nav is a binder
 * with coloured index tabs. On phones and tablets the nav folds away behind a
 * menu (hamburger) button in the room band. Role checks here only shape the
 * UI; the API enforces every permission.
 */
export function DashboardShell({
  room,
  tagline,
  tone,
  roles,
  nav,
  children,
}: {
  room: string;
  tagline: string;
  tone: keyof typeof roomTone;
  roles: readonly UserRole[];
  nav: readonly NavGroup[];
  children: ReactNode;
}) {
  const state = useRequireAuth();
  const pathname = usePathname();
  // small screens only: is the folded nav open?
  const [menuOpen, setMenuOpen] = useState(false);

  if (state.status !== "signed-in") return <Loading label="Checking your pass…" />;

  if (!roles.includes(state.user.role)) {
    return (
      <div className="mx-auto max-w-xl px-6 py-20">
        {/* do not name the room: a customer has no reason to know the admin area exists */}
        <EmptyState
          title="This page isn't available"
          action={
            <ButtonLink href={HOME_FOR_ROLE[state.user.role]} tone="marigold">
              Take me back →
            </ButtonLink>
          }
        >
          Your account doesn&apos;t have access to this page. If you think this is a mistake, sign
          in with a different account.
        </EmptyState>
      </div>
    );
  }

  const role = state.user.role;
  const isActive = (href: string) =>
    pathname === href || (href.split("/").length > 2 && pathname.startsWith(`${href}/`));

  return (
    <div className="mx-auto grid max-w-7xl grid-cols-1 gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[230px_1fr] lg:gap-8 lg:py-8">
      <aside className="min-w-0 lg:sticky lg:top-24 lg:self-start">
        <div
          className={cn(
            "border-ink shadow-print flex items-center justify-between gap-3 rounded-[3px] border-2 px-4 py-3",
            roomTone[tone].band,
          )}
        >
          <div className="min-w-0">
            <p className="font-display text-2xl leading-none font-black italic">{room}</p>
            <p className="mt-1 font-mono text-[10px] tracking-widest uppercase opacity-80">
              {tagline}
            </p>
          </div>
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-controls="room-nav"
            aria-label={menuOpen ? `Close ${room} menu` : `Open ${room} menu`}
            onClick={() => setMenuOpen((open) => !open)}
            className="border-ink bg-card text-ink shadow-print-sm grid size-10 shrink-0 place-items-center rounded-[3px] border-2 lg:hidden"
          >
            {menuOpen ? (
              <span aria-hidden className="text-xl leading-none font-bold">
                ✕
              </span>
            ) : (
              <span aria-hidden className="flex w-5 flex-col gap-1">
                <span className="bg-ink h-0.5 w-full" />
                <span className="bg-ink h-0.5 w-full" />
                <span className="bg-ink h-0.5 w-full" />
              </span>
            )}
          </button>
        </div>
        <nav
          id="room-nav"
          aria-label={room}
          className={cn(
            "mt-4 flex-col gap-5 lg:flex",
            menuOpen
              ? "bg-card border-ink shadow-print-sm animate-rise flex rounded-[3px] border-2 p-3 lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none"
              : "hidden",
          )}
        >
          {nav.map((group, index) => {
            const items = group.items.filter((item) => !item.roles || item.roles.includes(role));
            if (items.length === 0) return null;
            return (
              <div key={group.title ?? index} className="flex flex-col gap-1">
                {group.title && (
                  <p className="text-ink-faint px-2 font-mono text-[10px] font-bold tracking-[0.2em] uppercase">
                    {group.title}
                  </p>
                )}
                {items.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={isActive(item.href) ? "page" : undefined}
                    onClick={() => setMenuOpen(false)}
                    className={cn(
                      "rounded-r-full border-2 border-transparent px-3 py-1.5 text-sm font-semibold transition-transform lg:-ml-1",
                      isActive(item.href)
                        ? cn("border-ink shadow-print-sm translate-x-1", roomTone[tone].active)
                        : "hover:border-ink hover:bg-card",
                    )}
                  >
                    {item.label}
                  </Link>
                ))}
              </div>
            );
          })}
        </nav>
      </aside>
      <div className="animate-rise min-w-0">{children}</div>
    </div>
  );
}
