import { useEffect, useState } from "react";
import { CalendarClock, Gauge, Leaf, Save, Trash2, Zap } from "lucide-react";
import { api } from "../../api/client";
import { formatDuration, formatTime } from "../../i18n/formatReason";
import { useI18n } from "../../i18n/I18nContext";
import { PlanProgress } from "../PlanProgress";
import { ModalShell } from "./ModalShell";
import type { SessionSample, SessionSummary, VehicleProfile } from "../../types/api";

export function SessionDetailModal({
  canEdit,
  session,
  vehicles,
  timeZone,
  onClose,
  onChanged,
}: {
  canEdit: boolean;
  session: SessionSummary;
  vehicles: VehicleProfile[];
  timeZone?: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { lang, locale } = useI18n();
  const fi = lang === "fi";
  const [samples, setSamples] = useState<SessionSample[]>([]);
  const [loadingSamples, setLoadingSamples] = useState(true);
  const [vehicleId, setVehicleId] = useState(session.vehicle_id || vehicles[0]?.id || "");
  const [odometer, setOdometer] = useState(
    session.odometer_km !== null ? String(Math.round(session.odometer_km)) : ""
  );
  const [notes, setNotes] = useState(session.notes || "");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let active = true;
    setLoadingSamples(true);
    api
      .getSessionSamples(session.id)
      .then((res) => {
        if (active) setSamples(res);
      })
      .catch(() => {
        if (active) setSamples([]);
      })
      .finally(() => {
        if (active) setLoadingSamples(false);
      });
    return () => {
      active = false;
    };
  }, [session.id]);

  const durationS = session.ended_at
    ? Math.max(0, (Date.parse(session.ended_at) - Date.parse(session.started_at)) / 1000)
    : Math.max(0, (Date.now() - Date.parse(session.started_at)) / 1000);

  const maxSampleKwh = Math.max(0.05, ...samples.map((s) => s.ev_kwh_delta));

  const save = async () => {
    setSaving(true);
    try {
      const odoNum = odometer.trim() === "" ? undefined : Number(odometer);
      await api.patchSession(session.id, {
        vehicle_id: vehicleId || undefined,
        odometer_km: Number.isFinite(odoNum) ? odoNum : undefined,
        notes,
      });
      onChanged();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await api.deleteSession(session.id);
      onChanged();
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  const inputCls =
    "evcc-inset w-full rounded-xl px-3 py-2 text-xs focus:border-emerald-500 focus:outline-none";

  return (
    <ModalShell
      title={`${fi ? "Latausistunto" : "Charging Session"} #${session.id}`}
      subtitle={`${formatTime(session.started_at, locale, timeZone, {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })}${
        session.ended_at
          ? ` → ${formatTime(session.ended_at, locale, timeZone, {
              hour: "2-digit",
              minute: "2-digit",
            })}`
          : ""
      }`}
      onClose={onClose}
    >
      <div className="space-y-4">
        {/* Session KPIs */}
        <div className="grid grid-cols-2 gap-2.5 tabular-nums sm:grid-cols-4">
          <div className="evcc-inset rounded-xl p-3">
            <div className="flex items-center gap-1 text-caption text-[var(--evcc-muted)]">
              <Zap className="h-3 w-3 text-sky-400" />
              {fi ? "Energia" : "Energy"}
            </div>
            <div className="mt-1 text-base font-bold">{session.total_kwh.toFixed(2)} kWh</div>
            <div className="text-caption text-[var(--evcc-muted)]">
              {session.solar_kwh.toFixed(1)} ☀ / {session.grid_kwh.toFixed(1)}{" "}
              {fi ? "verkko" : "grid"}
            </div>
          </div>

          <div className="evcc-inset rounded-xl p-3">
            <div className="flex items-center gap-1 text-caption text-[var(--evcc-muted)]">
              <Leaf className="h-3 w-3 text-emerald-500" />
              {fi ? "Aurinko-osuus" : "Solar Share"}
            </div>
            <div className="mt-1 text-base font-bold text-emerald-500">
              {session.solar_share_pct.toFixed(0)}%
            </div>
            <div className="text-caption text-[var(--evcc-muted)]">
              {session.avg_price_c_kwh.toFixed(1)} {fi ? "snt/kWh" : "c/kWh"}
            </div>
          </div>

          <div className="evcc-inset rounded-xl p-3">
            <div className="flex items-center gap-1 text-caption text-[var(--evcc-muted)]">
              <CalendarClock className="h-3 w-3 text-amber-400" />
              {fi ? "Kesto" : "Duration"}
            </div>
            <div className="mt-1 text-base font-bold">{formatDuration(durationS)}</div>
            <div className="text-caption text-[var(--evcc-muted)]">
              {session.start_soc_pct !== null || session.end_soc_pct !== null
                ? `${session.start_soc_pct !== null ? Math.round(session.start_soc_pct) : "—"}% → ${
                    session.end_soc_pct !== null ? Math.round(session.end_soc_pct) : "—"
                  }%`
                : session.driver}
            </div>
          </div>

          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
            <div className="text-caption text-emerald-700 dark:text-emerald-300">
              {fi ? "Hinta / Säästö" : "Cost / Saved"}
            </div>
            <div className="mt-1 text-base font-bold">€{session.total_cost.toFixed(2)}</div>
            <div className="text-caption font-semibold text-emerald-600 dark:text-emerald-400">
              {session.estimated_savings >= 0 ? "+" : ""}€{session.estimated_savings.toFixed(2)}
            </div>
          </div>
        </div>

        {session.status === "completed" && session.planned_grid_cost != null && session.planned_kwh != null && (
          <div className="evcc-inset space-y-1 rounded-xl p-3.5 text-xs tabular-nums">
            <div className="flex flex-wrap justify-between gap-1">
              <span>{fi ? "Alkuperäinen arvio verkko-ostoista" : "Initial grid estimate"}</span>
              <strong>€{session.planned_grid_cost.toFixed(2)} · {session.planned_kwh.toFixed(2)} kWh</strong>
            </div>
            <div className="flex flex-wrap justify-between gap-1">
              <span>{fi ? "Toteutuneet verkko-ostot" : "Recorded grid cost"}</span>
              <strong>€{session.total_cost.toFixed(2)} · {session.total_kwh.toFixed(2)} kWh</strong>
            </div>
            <p className="text-[var(--evcc-muted)]">
              {fi
                ? "Energia sisältää myös aurinkosähkön. Hinta sisältää vain verkosta ostetun sähkön."
                : "Energy includes solar. Both costs cover only grid purchases."}
            </p>
          </div>
        )}

        {!loadingSamples && samples.length > 0 && <PlanProgress session={session} samples={samples} timeZone={timeZone} />}

        {/* Interval Breakdown Chart */}
        <div className="evcc-inset rounded-xl p-3.5">
          <div className="mb-2 flex items-center justify-between text-caption text-[var(--evcc-muted)]">
            <span className="font-medium">
              {fi ? "Latausprofiili (aurinko vs. verkko)" : "Charging Profile (solar vs. grid)"}
            </span>
            <span className="tabular-nums">
              {samples.length} {fi ? "näytettä" : "samples"}
            </span>
          </div>
          {loadingSamples ? (
            <div className="py-6 text-center text-xs text-[var(--evcc-muted)]">…</div>
          ) : samples.length === 0 ? (
            <div className="py-6 text-center text-xs text-[var(--evcc-muted)]">
              {fi ? "Ei tallennettuja näytteitä." : "No interval samples recorded."}
            </div>
          ) : (
            <div className="flex h-24 items-end gap-[2px] border-b border-[var(--evcc-border)] pb-1">
              {samples.slice(-96).map((s) => {
                const solH = (s.solar_kwh_delta / maxSampleKwh) * 100;
                const grdH = (s.grid_kwh_delta / maxSampleKwh) * 100;
                return (
                  <div
                    key={s.id}
                    className="flex h-full flex-1 flex-col justify-end overflow-hidden rounded-t-xs"
                    title={`${formatTime(s.timestamp, locale, timeZone)} · ${s.ev_kwh_delta.toFixed(2)} kWh (${s.offered_current_a} A · ${s.total_price_c_kwh.toFixed(1)} c/kWh)`}
                  >
                    {grdH > 0 && (
                      <div
                        className="w-full bg-slate-400/90 dark:bg-slate-600"
                        style={{ height: `${grdH}%` }}
                      />
                    )}
                    {solH > 0 && (
                      <div
                        className="w-full bg-emerald-500"
                        style={{ height: `${solH}%` }}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {canEdit && <>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-caption font-medium text-[var(--evcc-muted)]">
              {fi ? "Ajoneuvo" : "Vehicle"}
            </span>
            <select
              value={vehicleId}
              onChange={(e) => setVehicleId(e.target.value)}
              className={inputCls}
            >
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 flex items-center gap-1 text-caption font-medium text-[var(--evcc-muted)]">
              <Gauge className="h-3 w-3" />
              {fi ? "Matkamittari (km)" : "Odometer (km)"}
            </span>
            <input
              type="number"
              min={0}
              value={odometer}
              placeholder="e.g. 42500"
              onChange={(e) => setOdometer(e.target.value)}
              className={inputCls}
            />
          </label>
        </div>

        <label className="block">
          <span className="mb-1 block text-caption font-medium text-[var(--evcc-muted)]">
            {fi ? "Muistiinpanot" : "Notes"}
          </span>
          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={fi ? "Lisää muistiinpano..." : "Add a note..."}
            className={inputCls}
          />
        </label>

        {/* Footer: Delete + Save */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--evcc-border)] pt-4">
          <div>
            {session.status !== "active" &&
              (confirmDelete ? (
                <div className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => void handleDelete()}
                    className="rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                  >
                    {deleting ? "…" : fi ? "Vahvista poisto" : "Confirm delete"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="evcc-inset rounded-xl px-3 py-1.5 text-xs"
                  >
                    {fi ? "Peruuta" : "Cancel"}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-600 transition hover:bg-rose-500/15 dark:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {fi ? "Poista istunto" : "Delete session"}
                </button>
              ))}
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="evcc-inset rounded-xl px-4 py-2 text-xs font-medium transition hover:border-emerald-500/40"
            >
              {fi ? "Sulje" : "Close"}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void save()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-b from-emerald-400 to-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 shadow-sm transition hover:brightness-105 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? (fi ? "Tallennetaan..." : "Saving...") : fi ? "Tallenna" : "Save"}
            </button>
          </div>
        </div>
        </>}
      </div>
    </ModalShell>
  );
}
