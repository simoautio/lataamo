import { useState } from "react";
import { api } from "../../api/client";
import { useI18n } from "../../i18n/I18nContext";
import { ModalShell } from "./ModalShell";
import type { AppSettings, LiveSnapshot } from "../../types/api";
import { percent } from "../../i18n/format";

export function BatteryModal({
  settings,
  snapshot,
  onClose,
  onSaved,
}: {
  settings: AppSettings;
  snapshot: LiveSnapshot;
  onClose: () => void;
  onSaved: (snap: LiveSnapshot) => void;
}) {
  const { lang } = useI18n();
  const fi = lang === "fi";
  const bat = settings.battery;
  const [priority, setPriority] = useState(bat.priority_soc_pct);
  const [buffer, setBuffer] = useState(bat.buffer_soc_pct);
  const [bufferStart, setBufferStart] = useState(bat.buffer_start_soc_pct ?? 90);
  const [boostMin, setBoostMin] = useState(bat.boost_min_soc_pct);
  const [boostActive, setBoostActive] = useState(bat.boost_active);
  const [gridLock, setGridLock] = useState(bat.grid_charge_lock);
  const [saving, setSaving] = useState(false);

  const liveSoc = snapshot.telemetry.battery_soc_pct;

  const save = async () => {
    setSaving(true);
    try {
      const next = await api.updateBatterySettings({
        priority_soc_pct: priority,
        buffer_soc_pct: buffer,
        buffer_start_soc_pct: bufferStart,
        boost_min_soc_pct: boostMin,
        boost_active: boostActive,
        grid_charge_lock: gridLock,
      });
      onSaved(next);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      title={fi ? "Kotiakun hallinta" : "Home battery"}
      subtitle={
        fi
          ? "Hallitse aurinkoylijäämän jakoa kotiakun ja sähköauton välillä."
          : "Coordinate solar surplus priority and discharge rules between your home battery and EV."
      }
      onClose={onClose}
    >
      <div className="space-y-3.5 text-xs">
        {/* Visual Home Battery Zone Bar (evcc style) */}
        <div className="evcc-inset space-y-2.5 rounded-xl p-4">
          <div className="flex items-center justify-between text-sm tabular-nums">
            <span className="font-medium text-[var(--evcc-muted)]">
              {fi ? "Kotiakun vyöhykkeet" : "Home battery zones"}
            </span>
            {liveSoc !== null && (
              <strong className="text-lg font-bold text-teal-600 dark:text-teal-300">
                {percent(liveSoc, fi)}
              </strong>
            )}
          </div>
          <div className="relative h-5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            {/* Priority zone (0 -> priority) */}
            <div
              className="absolute top-0 bottom-0 left-0 bg-teal-600/35"
              style={{ width: `${priority}%` }}
            />
            {/* Buffer discharge zone (buffer -> 100%) */}
            <div
              className="absolute top-0 right-0 bottom-0 bg-emerald-500/25"
              style={{ width: `${Math.max(0, 100 - buffer)}%` }}
            />
            {/* Live battery SoC fill */}
            {liveSoc !== null && (
              <div
                className="relative h-full rounded-r-full bg-gradient-to-r from-teal-600 to-teal-400 transition-all duration-300"
                style={{ width: `${Math.max(0, Math.min(100, liveSoc))}%` }}
              />
            )}
            {/* Priority marker */}
            <div
              className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-teal-300"
              style={{ left: `${priority}%` }}
              title={`${fi ? "Prioriteetti" : "Priority"} ${percent(priority, fi)}`}
            />
            {/* Buffer marker */}
            <div
              className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-emerald-400"
              style={{ left: `${buffer}%` }}
              title={`${fi ? "Puskuri" : "Buffer"} ${percent(buffer, fi)}`}
            />
            {/* Buffer Start marker */}
            {bufferStart > 0 && (
              <div
                className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-amber-400"
                style={{ left: `${bufferStart}%` }}
                title={`${fi ? "Puskurin käynnistysraja" : "Buffer start level"} ${percent(bufferStart, fi)}`}
              />
            )}
          </div>
          <div className="flex flex-wrap justify-between gap-2 text-caption text-[var(--evcc-muted)] tabular-nums">
            <span>
              {fi ? "Prioriteetti" : "Priority"} {percent(priority, fi)}
            </span>
            <span>
              {fi ? "Puskuri" : "Buffer"} {percent(buffer, fi)}
            </span>
            <span>
              {fi ? "Puskurin käynnistys" : "Buffer start"}{" "}
              {bufferStart > 0 ? percent(bufferStart, fi) : fi ? "Pois" : "Off"}
            </span>
          </div>
        </div>

        <div className="evcc-inset space-y-2.5 rounded-xl p-4">
          <div className="flex justify-between font-medium tabular-nums">
            <span>
              {fi ? "Kotiakun prioriteettiraja" : "Home battery priority"}
            </span>
            <strong className="font-semibold">{percent(priority, fi)}</strong>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={priority}
            onChange={(e) => setPriority(Number(e.target.value))}
            className="w-full"
          />
          <p className="text-caption text-[var(--evcc-muted)]">
            {fi
              ? "Lataa kotiakkua ensisijaisesti tähän tasoon asti ennen aurinkoylijäämän ohjaamista autolle."
              : "Prioritize charging the home battery up to this level before sending solar surplus to the EV."}
          </p>
        </div>

        <div className="evcc-inset space-y-2.5 rounded-xl p-4">
          <div className="flex justify-between font-medium tabular-nums">
            <span>{fi ? "Puskuriraja" : "EV Cloud-Buffer Level"}</span>
            <strong className="font-semibold">{percent(buffer, fi)}</strong>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={buffer}
            onChange={(e) => setBuffer(Number(e.target.value))}
            className="w-full"
          />
          <p className="text-caption text-[var(--evcc-muted)]">
            {fi
              ? "Tämän rajan yläpuolella kotiakku saa tukea auton latausta pilvien aikana."
              : "Above this level, the home battery may help buffer EV charging during passing clouds."}
          </p>
        </div>

        <div className="evcc-inset space-y-2.5 rounded-xl p-4">
          <div className="flex justify-between font-medium tabular-nums">
            <span>
              {fi ? "Puskurin käynnistysraja" : "Buffer start level"}
            </span>
            <strong className="font-semibold">
              {bufferStart > 0 ? percent(bufferStart, fi) : fi ? "Pois" : "Off"}
            </strong>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={bufferStart}
            onChange={(e) => setBufferStart(Number(e.target.value))}
            className="w-full"
          />
          <p className="text-caption text-[var(--evcc-muted)]">
            {fi
              ? "Kun kotiakku täyttyy tähän tasoon, aloita auton lataus kotiakusta aina puskurirajaan asti (0 % = pois)."
              : "When the home battery reaches this level, start EV charging down to the buffer level (0% = off)."}
          </p>
        </div>

        <label className="evcc-inset flex cursor-pointer items-center justify-between rounded-xl px-4 py-3 font-medium">
          <span>
            {fi ? "Lataus kotiakusta" : "Battery Boost (draw from home battery)"}
          </span>
          <input
            type="checkbox"
            checked={boostActive}
            onChange={(e) => setBoostActive(e.target.checked)}
            className="h-4 w-4 accent-emerald-500"
          />
        </label>

        {boostActive && (
          <div className="evcc-inset space-y-2.5 rounded-xl p-4">
            <div className="flex justify-between font-medium tabular-nums">
              <span>{fi ? "Kotiakun alaraja autoa ladattaessa" : "Battery Boost minimum level"}</span>
              <strong className="font-semibold">{percent(boostMin, fi)}</strong>
            </div>
            <input
              type="range"
              min={10}
              max={80}
              step={5}
              value={boostMin}
              onChange={(e) => setBoostMin(Number(e.target.value))}
              className="w-full"
            />
          </div>
        )}

        <label className="evcc-inset flex cursor-pointer items-center justify-between rounded-xl px-4 py-3 font-medium">
          <span>
            {fi
              ? "Estä kotiakun purku halvan verkkolatauksen aikana"
              : "Lock home battery discharge during cheap grid charging"}
          </span>
          <input
            type="checkbox"
            disabled={!bat.discharge_lock_entity}
            checked={!!bat.discharge_lock_entity && gridLock}
            onChange={(e) => setGridLock(e.target.checked)}
            className="h-4 w-4 accent-emerald-500"
          />
        </label>
        {!bat.discharge_lock_entity && (
          <p className="text-caption text-amber-600 dark:text-amber-400">
            {fi
              ? "Määritä purun estokytkin asetuksissa."
              : "Configure a discharge lock switch in Settings to use this option."}
          </p>
        )}
      </div>

      <div className="mt-5 flex justify-end gap-2 border-t border-[var(--evcc-border)] pt-4">
        <button
          type="button"
          onClick={onClose}
          className="evcc-inset rounded-xl px-4 py-2 text-xs font-medium transition hover:border-emerald-500/40"
        >
          {fi ? "Peruuta" : "Cancel"}
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={save}
          className="rounded-xl bg-gradient-to-b from-emerald-400 to-emerald-500 px-5 py-2 text-xs font-semibold text-slate-950 shadow-sm transition hover:brightness-105 disabled:opacity-50"
        >
          {saving ? (fi ? "Tallennetaan..." : "Saving...") : fi ? "Tallenna" : "Save"}
        </button>
      </div>
    </ModalShell>
  );
}
