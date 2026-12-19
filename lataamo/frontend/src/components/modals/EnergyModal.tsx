import { useI18n } from "../../i18n/I18nContext";
import { Energyflow } from "../Energyflow";
import { ModalShell } from "./ModalShell";
import type { AppSettings, LiveSnapshot, PricesResponse } from "../../types/api";

export function EnergyModal({
  snapshot,
  settings,
  prices,
  onOpenForecast,
  onOpenBattery,
  onClose,
}: {
  snapshot: LiveSnapshot;
  settings: AppSettings | null;
  prices: PricesResponse | null;
  onOpenForecast: () => void;
  onOpenBattery?: () => void;
  onClose: () => void;
}) {
  const { lang } = useI18n();
  const fi = lang === "fi";
  return (
    <ModalShell
      title={fi ? "Energiavirta" : "Energy flow"}
      subtitle={
        fi
          ? "Aurinko, talo, verkko, kotiakku ja auton lataus juuri nyt."
          : "Solar, home, grid, home battery and EV charging right now."
      }
      onClose={onClose}
    >
      <Energyflow
        snapshot={snapshot}
        settings={settings}
        prices={prices}
        onOpenForecast={onOpenForecast}
        onOpenBattery={onOpenBattery}
      />
    </ModalShell>
  );
}
