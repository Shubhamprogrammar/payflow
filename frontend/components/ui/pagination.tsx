import type { PaginationMeta } from "@/types/api";
import { Button } from "@/components/ui/button";

export function Pagination({
  meta,
  onPage,
}: {
  meta: PaginationMeta | undefined;
  onPage: (page: number) => void;
}) {
  if (!meta || meta.totalPages <= 1) return null;
  return (
    <nav aria-label="Pages" className="mt-5 flex items-center justify-between gap-3">
      <Button
        tone="paper"
        size="sm"
        disabled={meta.page <= 1}
        onClick={() => onPage(meta.page - 1)}
      >
        ← Prev
      </Button>
      <span className="font-mono text-xs tracking-wider uppercase">
        Page {meta.page} of {meta.totalPages} · {meta.total} total
      </span>
      <Button
        tone="paper"
        size="sm"
        disabled={meta.page >= meta.totalPages}
        onClick={() => onPage(meta.page + 1)}
      >
        Next →
      </Button>
    </nav>
  );
}
