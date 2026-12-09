"use client";

import type { DownloadLink } from "@/types/api";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { formatTime } from "@/lib/format";
import { myOrdersApi } from "@/services/shop";

/**
 * Each link uses one of the item's downloads, so we only ask for one when the
 * person clicks, then hand them the short-lived link.
 */
export function DownloadButton({ orderId, itemId }: { orderId: string; itemId: string }) {
  const [link, setLink] = useState<DownloadLink | null>(null);
  const fetchLink = useAction(() => myOrdersApi.download(orderId, itemId), {
    onSuccess: (result) => {
      setLink(result);
      window.open(result.url, "_blank", "noopener");
    },
  });

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        tone="cobalt"
        size="sm"
        busy={fetchLink.isPending}
        onClick={() => fetchLink.mutate(undefined)}
      >
        ↓ Download
      </Button>
      {link && (
        <span className="font-mono text-[11px]">
          <a
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-cobalt font-bold underline"
          >
            {link.fileName}
          </a>{" "}
          · link works until {formatTime(link.expiresAt)} · used {link.downloadsUsed}
          {link.downloadLimit !== null ? ` of ${link.downloadLimit}` : " (no limit)"}
        </span>
      )}
    </div>
  );
}
