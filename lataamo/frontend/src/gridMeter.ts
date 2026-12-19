import type { AppSettings } from "./types/api";

type Meter = AppSettings["home_assistant"];

export function validGridPair(ha: Meter): boolean {
  const from = ha.grid_import_entity.trim();
  const to = ha.grid_export_entity.trim();
  return !!from && !!to && from !== to;
}

export function hasGridMeter(ha: Meter): boolean {
  return ha.grid_meter_mode === "split" ? validGridPair(ha) : !!ha.grid_power_entity?.trim();
}

export function gridPairHint(fi: boolean) {
  return fi
    ? "Valitse kaksi eri tehoanturia verkosta otetulle ja verkkoon syötetylle teholle."
    : "Select two different power sensors, one for import and one for export.";
}
