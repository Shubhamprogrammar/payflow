"use client";

import { useEffect, useRef, type ReactNode } from "react";

// a native <dialog> styled as a pinned note. not window.confirm/alert.
export function Modal({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
      className="bg-card border-ink shadow-print-lg backdrop:bg-ink/45 m-auto w-[min(32rem,calc(100vw-2rem))] rounded-[3px] border-2 p-0 backdrop:backdrop-blur-[2px]"
    >
      {open && (
        <div className="animate-rise">
          <div className="bg-marigold border-ink flex items-center justify-between border-b-2 px-5 py-3">
            <h2 className="font-display text-lg font-bold">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="hover:bg-ink hover:text-card grid size-7 place-items-center rounded-full font-mono text-lg"
            >
              ×
            </button>
          </div>
          <div className="p-5">{children}</div>
        </div>
      )}
    </dialog>
  );
}
