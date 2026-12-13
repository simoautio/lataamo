import { useMemo, useState } from "react";
import { ChevronDown, Search, X } from "lucide-react";
import type { HaEntityItem } from "../types/api";

export function EntityPicker({
  label,
  value,
  onChange,
  entities,
  categories,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  entities: HaEntityItem[];
  categories?: string[];
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = entities.filter((e) => {
      const catMatch =
        !categories ||
        categories.length === 0 ||
        categories.some((c) => e.categories.includes(c));
      if (!q) return catMatch;
      return (
        e.entity_id.toLowerCase().includes(q) || e.friendly_name.toLowerCase().includes(q)
      );
    });
    return list.slice(0, 40);
  }, [entities, categories, query]);

  return (
    <div className="relative">
      <label className="mb-1 block text-xs text-slate-500 dark:text-slate-400">{label}</label>
      <div className="relative flex items-center">
        <input
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setQuery(e.target.value);
          }}
          onFocus={() => {
            if (entities.length > 0) setOpen(true);
          }}
          placeholder={placeholder}
          className="evcc-inset w-full rounded-xl py-2 pr-14 pl-3 text-sm focus:border-emerald-500 focus:outline-none"
        />
        <div className="absolute right-2 flex items-center gap-1">
          {value && (
            <button
              type="button"
              onClick={() => onChange("")}
              className="rounded p-0.5 text-slate-400 hover:text-rose-500"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          {entities.length > 0 && (
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="rounded p-0.5 text-slate-400 hover:text-emerald-500"
            >
              <ChevronDown className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {open && entities.length > 0 && (
        <div className="evcc-card absolute right-0 left-0 z-30 mt-1 max-h-60 overflow-y-auto rounded-xl p-1.5 shadow-xl">
          <div className="evcc-inset mb-1.5 flex items-center gap-1.5 rounded-lg px-2 py-1">
            <Search className="h-3.5 w-3.5 text-slate-400" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter HA entities..."
              className="w-full bg-transparent text-xs focus:outline-none"
            />
          </div>
          {filtered.length === 0 ? (
            <div className="px-2 py-3 text-center text-xs text-slate-500">No matching entities</div>
          ) : (
            filtered.map((item) => (
              <button
                key={item.entity_id}
                type="button"
                onClick={() => {
                  onChange(item.entity_id);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-emerald-500/10"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium">{item.friendly_name}</div>
                  <div className="truncate font-mono text-caption text-slate-500">
                    {item.entity_id}
                  </div>
                </div>
                <span className="shrink-0 font-mono text-caption text-emerald-600 dark:text-emerald-400">
                  {item.state} {item.unit}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
