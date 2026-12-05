import Link from "next/link";

const navigation = [
  { href: "/#platform", label: "Platform" },
  { href: "/status", label: "System status" },
] as const;

export function SiteHeader() {
  return (
    <header className="border-ink-200 sticky top-0 z-10 border-b bg-white/85 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
        <Link href="/" className="flex items-center gap-2.5" aria-label="PayFlow home">
          <span
            aria-hidden
            className="bg-ink-950 grid size-8 place-items-center rounded-lg text-sm font-semibold text-white"
          >
            P
          </span>
          <span className="text-ink-950 text-base font-semibold tracking-tight">PayFlow</span>
        </Link>
        <nav aria-label="Primary">
          <ul className="flex items-center gap-1">
            {navigation.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="text-ink-700 hover:bg-ink-100 hover:text-ink-950 rounded-md px-3 py-2 text-sm font-medium transition-colors"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </header>
  );
}
