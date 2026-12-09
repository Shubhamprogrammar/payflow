"use client";

import type { UserRole } from "@/types/api";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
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
 * with coloured index tabs. Role checks here only shape the UI; the API
 * enforces every permission.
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
    <div className="mx-auto grid max-w-7xl gap-8 px-4 py-8 sm:px-6 lg:grid-cols-[230px_1fr]">
      <aside className="lg:sticky lg:top-24 lg:self-start">
        <div
          className={cn(
            "border-ink shadow-print rounded-[3px] border-2 px-4 py-3",
            roomTone[tone].band,
          )}
        >
          <p className="font-display text-2xl leading-none font-black italic">{room}</p>
          <p className="mt-1 font-mono text-[10px] tracking-widest uppercase opacity-80">
            {tagline}
          </p>
        </div>
        <nav
          aria-label={room}
          className="mt-4 flex gap-4 overflow-x-auto pb-2 lg:flex-col lg:gap-5 lg:overflow-visible"
        >
          {nav.map((group, index) => {
            const items = group.items.filter((item) => !item.roles || item.roles.includes(role));
            if (items.length === 0) return null;
            return (
              <div key={group.title ?? index} className="flex shrink-0 gap-1 lg:flex-col">
                {group.title && (
                  <p className="text-ink-faint hidden px-2 font-mono text-[10px] font-bold tracking-[0.2em] uppercase lg:block">
                    {group.title}
                  </p>
                )}
                {items.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={isActive(item.href) ? "page" : undefined}
                    className={cn(
                      "shrink-0 rounded-r-full border-2 border-transparent px-3 py-1.5 text-sm font-semibold transition-transform lg:-ml-1",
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
