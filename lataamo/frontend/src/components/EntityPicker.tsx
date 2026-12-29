import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, Search, X } from "lucide-react";
import { useI18n } from "../i18n/I18nContext";
import { inputCls, RequiredMark } from "./settings/Field";
import type { HaEntityItem } from "../types/api";

export function EntityPicker({
  label,
  value,
  onChange,
  entities,
  categories,
  placeholder,
  help,
  required,
  dropdown,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  entities: HaEntityItem[];
  categories?: string[];
  placeholder?: string;
  help?: string;
  required?: boolean;
  dropdown?: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const [manual, setManual] = useState(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);

  const match = value ? entities.find((e) => e.entity_id === value) : undefined;
  const hasCategories = Boolean(categories && categories.length > 0);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const matchingByCategory = useMemo(() => {
    if (!hasCategories || !categories) return entities;
    return entities.filter((e) => categories.some((c) => e.categories.includes(c)));
  }, [entities, categories, hasCategories]);

  const pool = showAll || !hasCategories ? entities : matchingByCategory;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? pool.filter(
          (e) =>
            e.entity_id.toLowerCase().includes(q) || e.friendly_name.toLowerCase().includes(q)
        )
      : pool;
    return list.slice(0, 50);
  }, [pool, query]);

  const openDropdown = () => {
    if (entities.length === 0) return;
    setQuery("");
    setShowAll(false);
    setOpen(true);
  };

  return (
    <div data-field={label} ref={containerRef} className="relative min-w-0">
      <label htmlFor={id} className="mb-1.5 block text-xs font-medium text-[var(--evcc-muted)]">
        {label}
        {required && <RequiredMark />}
      </label>
      {dropdown && !manual ? (
        <select
          id={id}
          className={inputCls}
          value={value}
          onChange={(e) => {
            if (e.target.value === ":manual") setManual(true);
            else onChange(e.target.value);
          }}
        >
          <option value="">{value ? t.settings.clearSensor : t.settings.chooseSensor}</option>
          {value && !matchingByCategory.some((e) => e.entity_id === value) && (
            <option value={value}>{value}</option>
          )}
          <option value=":manual">{t.settings.searchOrEnter}</option>
          {matchingByCategory.map((e) => (
            <option key={e.entity_id} value={e.entity_id}>
              {e.friendly_name} · {e.state} {e.unit} · {e.entity_id}
            </option>
          ))}
        </select>
      ) : (
        <div className="relative flex items-center">
          <input
            id={id}
            autoFocus={manual}
            value={value}
            onChange={(e) => {
              onChange(e.target.value);
              setQuery(e.target.value);
              if (entities.length > 0) setOpen(true);
            }}
            onFocus={() => {
              if (!open && entities.length > 0) openDropdown();
            }}
            placeholder={placeholder}
            className="evcc-inset w-full rounded-xl py-2 pr-14 pl-3.5 text-sm transition hover:border-[var(--evcc-border-strong)] focus:border-emerald-500 focus:outline-none"
          />
          <div className="absolute right-2 flex items-center gap-1">
            {value && (
              <button
                type="button"
                onClick={() => onChange("")}
                className="rounded-lg p-1 text-[var(--evcc-muted)] transition hover:text-rose-500"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            {entities.length > 0 && (
              <button
                type="button"
                onClick={() => (open ? setOpen(false) : openDropdown())}
                className="rounded-lg p-1 text-[var(--evcc-muted)] transition hover:text-emerald-500"
              >
                <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
              </button>
            )}
          </div>
        </div>
      )}
      {manual && (
        <button type="button" className="mt-1 text-xs underline" onClick={() => {
          setOpen(false);
          setManual(false);
        }}>
          {t.settings.backToList}
        </button>
      )}

      {match ? (
        <p className="mt-1 text-caption text-emerald-600 tabular-nums dark:text-emerald-400">
          {t.settings.liveValue}: {match.state} {match.unit}
        </p>
      ) : value && entities.length > 0 ? (
        <p className="mt-1 text-caption text-amber-600 dark:text-amber-400">
          {t.settings.entityNotFound}
        </p>
      ) : null}
      {help && (
        <p className="mt-1 text-caption text-[var(--evcc-muted)] opacity-85">{help}</p>
      )}

      {open && entities.length > 0 && (
        <div className="evcc-card absolute right-0 left-0 z-30 mt-1.5 overflow-hidden rounded-xl shadow-2xl">
          <div className="border-b border-[var(--evcc-border)] p-1.5">
            <div className="evcc-inset flex items-center gap-1.5 rounded-lg px-2.5 py-1.5">
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--evcc-muted)]" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t.settings.entityFilter}
                className="w-full bg-transparent text-xs focus:outline-none"
              />
            </div>
          </div>

          <div className="max-h-56 overflow-y-auto p-1.5">
            {filtered.length === 0 ? (
              <div className="px-2 py-4 text-center text-xs text-[var(--evcc-muted)]">
                {t.settings.entityNoMatch}
              </div>
            ) : (
              filtered.map((item) => {
                const selected = item.entity_id === value;
                return (
                  <button
                    key={item.entity_id}
                    type="button"
                    onClick={() => {
                      onChange(item.entity_id);
                      setManual(false);
                      setOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                      selected
                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : "hover:bg-emerald-500/10"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium">{item.friendly_name}</div>
                      <div className="truncate font-mono text-caption text-[var(--evcc-muted)]">
                        {item.entity_id}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-caption text-emerald-600 tabular-nums dark:text-emerald-400">
                      {item.state} {item.unit}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {hasCategories && matchingByCategory.length < entities.length && (
            <div className="flex items-center justify-between border-t border-[var(--evcc-border)] bg-[var(--evcc-surface-alt)]/60 px-2.5 py-1.5 text-caption text-[var(--evcc-muted)]">
              <span className="tabular-nums">
                {showAll
                  ? `${entities.length}`
                  : `${matchingByCategory.length} / ${entities.length}`}
              </span>
              <button
                type="button"
                onClick={() => setShowAll((v) => !v)}
                className="font-medium text-emerald-600 hover:underline dark:text-emerald-400"
              >
                {showAll ? t.settings.entityShowMatching : t.settings.entityShowAll}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
