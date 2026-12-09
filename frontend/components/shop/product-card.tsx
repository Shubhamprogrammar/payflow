import type { Product, ProductType } from "@/types/api";
import Link from "next/link";
import { cn } from "@/lib/cn";
import { PRODUCT_TYPE_LABELS } from "@/lib/constants";
import { formatMoney } from "@/lib/format";

const typeTone: Record<ProductType, string> = {
  PHYSICAL: "bg-marigold",
  DIGITAL: "bg-cobalt text-card",
  SERVICE: "bg-rose",
};

const typeGlyph: Record<ProductType, string> = { PHYSICAL: "▲", DIGITAL: "◆", SERVICE: "●" };

const placeholderTone: Record<ProductType, string> = {
  PHYSICAL: "bg-marigold-soft",
  DIGITAL: "bg-cobalt-soft",
  SERVICE: "bg-rose-soft",
};

// product image, or a printed placeholder with the product's initial
export function ProductImage({
  product,
  className,
}: {
  product: Pick<Product, "images" | "title" | "type">;
  className?: string;
}) {
  const image = product.images[0];
  if (image) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- images come from seller storage on any host
      <img
        src={image.url}
        alt={product.title}
        width={image.width}
        height={image.height}
        loading="lazy"
        className={cn("h-full w-full object-cover", className)}
      />
    );
  }
  return (
    <div
      aria-hidden
      className={cn(
        "halftone grid h-full w-full place-items-center",
        placeholderTone[product.type],
        className,
      )}
    >
      <span className="font-display text-ink text-6xl font-black italic">
        {product.title.slice(0, 1)}
      </span>
    </div>
  );
}

export function TypeTag({ type, className }: { type: ProductType; className?: string }) {
  return (
    <span
      className={cn(
        "border-ink inline-flex items-center gap-1 rounded-full border-2 px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider uppercase",
        typeTone[type],
        className,
      )}
    >
      <span aria-hidden>{typeGlyph[type]}</span>
      {PRODUCT_TYPE_LABELS[type]}
    </span>
  );
}

const compareAt = (product: Product) =>
  product.physical?.variants.find((v) => v.pricePaise === product.pricePaise)
    ?.compareAtPricePaise ??
  product.digital?.compareAtPricePaise ??
  product.service?.compareAtPricePaise ??
  null;

// a product as a price tag pinned to the market board
export function ProductCard({ product, index = 0 }: { product: Product; index?: number }) {
  const was = compareAt(product);
  const fromPrice = product.physical && product.physical.variants.length > 1;
  return (
    <Link
      href={`/products/${product.slug}`}
      className={cn(
        "group border-ink bg-card shadow-print hover:shadow-print-lg flex flex-col rounded-[3px] border-2 transition-transform hover:-translate-y-1",
        index % 3 === 1 ? "hover:rotate-1" : "hover:-rotate-1",
      )}
    >
      <div className="border-ink relative aspect-[4/3] overflow-hidden border-b-2">
        <ProductImage product={product} className="transition-transform group-hover:scale-105" />
        <TypeTag type={product.type} className="absolute top-2 left-2" />
      </div>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <p className="text-ink-faint font-mono text-[10px] tracking-widest uppercase">
          {product.category}
        </p>
        <h3 className="font-display line-clamp-2 text-lg leading-tight font-bold">
          {product.title}
        </h3>
        <div className="mt-auto flex items-end justify-between gap-2 pt-2">
          <p className="font-display text-2xl font-black">
            {fromPrice && <span className="mr-1 font-mono text-[10px] font-bold">FROM</span>}
            {formatMoney(product.pricePaise, product.currency)}
          </p>
          {was && was > product.pricePaise && (
            <p className="text-ink-faint text-sm line-through">
              {formatMoney(was, product.currency)}
            </p>
          )}
        </div>
      </div>
    </Link>
  );
}
