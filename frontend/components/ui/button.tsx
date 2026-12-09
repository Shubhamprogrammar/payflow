import Link from "next/link";
import type { ButtonHTMLAttributes, ComponentProps } from "react";
import { cn } from "@/lib/cn";

export type ButtonTone =
  "ink" | "rose" | "cobalt" | "marigold" | "mint" | "paper" | "danger" | "ghost";
type Size = "sm" | "md" | "lg";

const toneClass: Record<ButtonTone, string> = {
  ink: "bg-ink text-card",
  rose: "bg-rose text-ink",
  cobalt: "bg-cobalt text-card",
  marigold: "bg-marigold text-ink",
  mint: "bg-mint text-card",
  paper: "bg-card text-ink",
  danger: "bg-tomato text-card",
  ghost: "border-transparent bg-transparent shadow-none hover:bg-paper-deep active:translate-0",
};

const sizeClass: Record<Size, string> = {
  sm: "px-2.5 py-1 text-xs",
  md: "px-4 py-2 text-sm",
  lg: "px-6 py-3 text-base",
};

// chunky printed button that "presses" into the page
export const buttonClass = (tone: ButtonTone = "ink", size: Size = "md", className?: string) =>
  cn(
    "border-ink shadow-print-sm inline-flex items-center justify-center gap-2 rounded-[3px] border-2 font-bold tracking-tight transition-[transform,box-shadow] select-none",
    "hover:-translate-x-px hover:-translate-y-px hover:shadow-print active:translate-x-0.5 active:translate-y-0.5 active:shadow-none",
    "disabled:pointer-events-none disabled:opacity-45",
    toneClass[tone],
    sizeClass[size],
    className,
  );

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: ButtonTone;
  size?: Size;
  busy?: boolean;
};

export function Button({ tone, size, busy, className, children, disabled, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      {...props}
      disabled={disabled || busy}
      className={buttonClass(tone, size, className)}
    >
      {busy && (
        <span
          aria-hidden
          className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      )}
      {children}
    </button>
  );
}

type ButtonLinkProps = ComponentProps<typeof Link> & { tone?: ButtonTone; size?: Size };

export function ButtonLink({ tone, size, className, ...props }: ButtonLinkProps) {
  return <Link {...props} className={buttonClass(tone, size, className)} />;
}
