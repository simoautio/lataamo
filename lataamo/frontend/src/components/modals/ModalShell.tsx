import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

export function ModalShell({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressed = useRef<EventTarget | null>(null);

  // Native modal: focus trap, Esc (-> close event) and inert background come from the browser.
  // No close() on unmount: removing the node ends the modal, and a queued close event would
  // re-fire onClose under StrictMode's effect replay.
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onPointerDown={(e) => (pressed.current = e.target)}
      // Backdrop click only when press and release both land outside the card (e.g. not a slider drag).
      onClick={(e) => {
        if (e.target === e.currentTarget && pressed.current === e.currentTarget) onClose();
      }}
      className="fixed inset-0 size-full max-h-none max-w-none items-end justify-center bg-black/60 p-0 text-inherit backdrop-blur-xs backdrop:bg-transparent open:flex sm:items-center sm:p-4"
    >
      <div className="evcc-card max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl p-5 shadow-2xl sm:rounded-2xl sm:p-6">
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold tracking-tight">{title}</h2>
            {subtitle && (
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="evcc-inset rounded-xl p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
