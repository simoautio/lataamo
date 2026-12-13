import { useState } from "react";
import { api } from "../../api/client";
import { useI18n } from "../../i18n/I18nContext";
import { ModalShell } from "./ModalShell";
import type { AppSettings, LiveSnapshot } from "../../types/api";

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
  const [boostMin, setBoostMin] = useState(bat.boost_min_soc_pct);
  const [boostActive, setBoostActive] = useState(bat.boost_active);
  const [gridLock, setGridLock] = useState(bat.grid_charge_lock);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const next = await api.updateBatterySettings({
        priority_soc_pct: priority,
        buffer_soc_pct: buffer,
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
      title={fi ? "Kotiakun hallinta" : "Home Battery Management"}
      subtitle={
        fi
          ? "Hallitse aurinkoylijäämän jakoa kotiakun ja sähköauton välillä."
          : "Coordinate solar surplus priority and discharge rules between your home battery and EV."
      }
      onClose={onClose}
    >
      <div className="space-y-3.5 text-xs">
        {snapshot.telemetry.battery_soc_pct !== null && (
          <div className="flex items-center justify-between rounded-xl border border-teal-500/30 bg-teal-500/10 px-4 py-3 text-sm tabular-nums">
            <span className="font-medium text-teal-700 dark:text-teal-300">
              {fi ? "Kotiakun varaustaso nyt" : "Current Home Battery SoC"}
            </span>
            <strong className="text-lg font-bold text-teal-600 dark:text-teal-300">
              {Math.round(snapshot.telemetry.battery_soc_pct)}%
            </strong>
          </div>
        )}

        <div className="evcc-inset space-y-2.5 rounded-xl p-4">
          <div className="flex justify-between font-medium tabular-nums">
            <span>{fi ? "Kotiakun prioriteettiraja (Priority SoC)" : "Home Battery Priority SoC"}</span>
            <strong className="font-semibold">{priority}%</strong>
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
            <span>{fi ? "Puskuriraja (Buffer SoC)" : "EV Cloud-Buffer SoC"}</span>
            <strong className="font-semibold">{buffer}%</strong>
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

        <label className="evcc-inset flex cursor-pointer items-center justify-between rounded-xl px-4 py-3 font-medium">
          <span>{fi ? "Akku-boost (lataa kotiakusta autoon)" : "Battery Boost (draw from home battery)"}</span>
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
              <span>{fi ? "Akku-boostin alaraja" : "Battery Boost Minimum SoC"}</span>
              <strong className="font-semibold">{boostMin}%</strong>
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
