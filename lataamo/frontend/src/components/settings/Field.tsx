import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { useI18n } from "../../i18n/I18nContext";

export const inputCls =
  "evcc-inset w-full rounded-xl px-3.5 py-2 text-sm transition hover:border-[var(--evcc-border-strong)] focus:border-emerald-500 focus:outline-none";

export function RequiredMark() {
  const { t } = useI18n();
  return (
    <span title={t.settings.required} className="ml-0.5 text-rose-500">
      *
    </span>
  );
}

/** Label + one form control; wrapping the control links the label to it. */
export function Field({
  label,
  help,
  required,
  children,
}: {
  label: ReactNode;
  help?: ReactNode;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <label data-field={typeof label === "string" ? label : undefined} className="block">
      <span className="mb-1.5 block text-xs font-medium text-[var(--evcc-muted)]">
        {label}
        {required && <RequiredMark />}
      </span>
      {children}
      {help && (
        <span className="mt-1.5 block text-caption text-[var(--evcc-muted)]">{help}</span>
      )}
    </label>
  );
}

export function CheckField({
  label,
  help,
  checked,
  onChange,
}: {
  label: ReactNode;
  help?: ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label data-field={typeof label === "string" ? label : undefined} className="block cursor-pointer">
      <span className="flex items-center gap-2.5 text-sm font-medium">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="h-4 w-4 rounded accent-emerald-500"
        />
        {label}
      </span>
      {help && (
        <span className="mt-1 ml-6.5 block text-caption text-[var(--evcc-muted)]">
          {help}
        </span>
      )}
    </label>
  );
}

/** Collapsed-by-default group of rarely needed fields. */
export function Advanced({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <details className="group border-t border-[var(--evcc-border)] pt-3">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-[var(--evcc-muted)] transition hover:text-[var(--evcc-text)]">
        <ChevronRight className="h-3.5 w-3.5 transition-transform group-open:rotate-90" />
        {t.settings.advanced}
      </summary>
      <div className="mt-3.5 grid gap-4 sm:grid-cols-2">{children}</div>
    </details>
  );
}

export function Card({
  plain,
  title,
  purpose,
  actions,
  children,
}: {
  plain?: boolean;
  title: ReactNode;
  purpose?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  if (plain) return <section className="space-y-4">{children}</section>;
  return (
    <section className="evcc-card space-y-4 rounded-2xl p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--evcc-border)] pb-3.5">
        <div>
          <h3 className="text-sm font-semibold tracking-tight">{title}</h3>
          {purpose && <p className="mt-0.5 text-xs text-[var(--evcc-muted)]">{purpose}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}
