import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { useI18n } from "../../i18n/I18nContext";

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
  const { lang } = useI18n();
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
      className="fixed inset-0 size-full max-h-none max-w-none items-end justify-center bg-black/65 p-0 text-inherit backdrop-blur-sm backdrop:bg-transparent open:flex sm:items-center sm:p-4"
    >
      <div className="evcc-card modal-animate outline-none max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-t-3xl p-5 shadow-2xl sm:rounded-2xl sm:p-6">
        <div className="mb-5 flex items-start justify-between gap-4 border-b border-[var(--evcc-border)] pb-4">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
            {subtitle && (
              <p className="mt-1 text-xs text-[var(--evcc-muted)]">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === "fi" ? "Sulje" : "Close"}
            className="evcc-inset rounded-xl p-1.5 text-[var(--evcc-muted)] transition hover:border-emerald-500/40 hover:text-[var(--evcc-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
