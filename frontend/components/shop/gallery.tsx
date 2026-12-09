"use client";

import type { Product } from "@/types/api";
import { useState } from "react";
import { ProductImage } from "@/components/shop/product-card";
import { cn } from "@/lib/cn";

// main picture plus a strip of thumbnails
export function Gallery({ product }: { product: Product }) {
  const [index, setIndex] = useState(0);
  const image = product.images[index];

  return (
    <div className="space-y-3">
      <div className="border-ink shadow-print-lg bg-card aspect-square overflow-hidden rounded-[3px] border-2">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element -- images come from seller storage on any host
          <img
            src={image.url}
            alt={product.title}
            width={image.width}
            height={image.height}
            className="h-full w-full object-cover"
          />
        ) : (
          <ProductImage product={product} />
        )}
      </div>
      {product.images.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {product.images.map((img, i) => (
            <button
              key={img.id}
              type="button"
              aria-label={`Show picture ${i + 1}`}
              aria-pressed={i === index}
              onClick={() => setIndex(i)}
              className={cn(
                "border-ink size-16 shrink-0 overflow-hidden rounded-[3px] border-2",
                i === index ? "shadow-print-sm -rotate-3" : "opacity-70 hover:opacity-100",
              )}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- seller storage */}
              <img src={img.url} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
