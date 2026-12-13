import type { ReactNode } from "react";
import { useI18n } from "../../i18n/I18nContext";

export const inputCls =
  "evcc-inset w-full rounded-xl px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none";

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
    <label className="block">
      <span className="mb-1 block text-xs text-slate-500">
        {label}
        {required && <RequiredMark />}
      </span>
      {children}
      {help && <span className="mt-1 block text-caption text-slate-500">{help}</span>}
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
    <label className="block">
      <span className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="h-4 w-4 accent-emerald-500"
        />
        {label}
      </span>
      {help && <span className="mt-1 block text-caption text-slate-500">{help}</span>}
    </label>
  );
}

/** Collapsed-by-default group of rarely needed fields. */
export function Advanced({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <details className="group">
      <summary className="cursor-pointer text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white">
        {t.settings.advanced}
      </summary>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">{children}</div>
    </details>
  );
}

export function Card({
  title,
  purpose,
  actions,
  children,
}: {
  title: ReactNode;
  purpose?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="evcc-card space-y-4 rounded-2xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">{title}</h3>
          {purpose && <p className="mt-0.5 text-xs text-slate-500">{purpose}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}
