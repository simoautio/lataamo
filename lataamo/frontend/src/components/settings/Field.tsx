import type { ReactNode } from "react";

export const inputCls =
  "evcc-inset w-full rounded-xl px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none";

/** Label + one form control; wrapping the control links the label to it. */
export function Field({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-slate-500">{label}</span>
      {children}
    </label>
  );
}
