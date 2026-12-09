"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";

type Tone = "success" | "error" | "info";
interface Toast {
  readonly id: number;
  readonly tone: Tone;
  readonly message: string;
}

const ToastContext = createContext<((message: string, tone?: Tone) => void) | null>(null);

const toneClass: Record<Tone, string> = {
  success: "bg-mint text-card",
  error: "bg-tomato text-card",
  info: "bg-marigold text-ink",
};

let nextId = 1;

// little printed slips that pop up in the corner
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const push = useCallback((message: string, tone: Tone = "success") => {
    const id = nextId++;
    setToasts((current) => [...current, { id, tone, message }]);
    setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), 4500);
  }, []);

  return (
    <ToastContext.Provider value={push}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-3"
      >
        {toasts.map((toast, index) => (
          <p
            key={toast.id}
            role="status"
            className={cn(
              "border-ink shadow-print animate-rise pointer-events-auto border-2 px-4 py-3 font-mono text-sm",
              index % 2 ? "rotate-1" : "-rotate-1",
              toneClass[toast.tone],
            )}
          >
            {toast.message}
          </p>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => {
  const push = useContext(ToastContext);
  if (!push) throw new Error("useToast must be used inside <ToastProvider>");
  return push;
};
