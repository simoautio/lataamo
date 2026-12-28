import { LayoutDashboard, List, Monitor, RotateCcw } from "lucide-react";
import { defaults, type DashboardView } from "../dashboardView";
import { useI18n } from "../i18n/I18nContext";
import { ModalShell } from "./modals/ModalShell";

export function DashboardOptions({ view, change, onClose, saved, accent }: {
  view: DashboardView;
  change: (next: DashboardView) => void;
  onClose: () => void;
  saved: boolean;
  accent: string;
}) {
  const fi = useI18n().lang === "fi";
  const layouts = [
    ["standard", LayoutDashboard, fi ? "Tavallinen" : "Standard"],
    ["compact", List, fi ? "Tiivis" : "Compact"],
    ["wall", Monitor, fi ? "Seinänäyttö" : "Wall display"],
  ] as const;
  const cards = [
    ["quick", fi ? "Pikatoiminnot" : "Quick actions"],
    ["metrics", fi ? "Latauskerran mittarit" : "Session metrics"],
    ["savings", fi ? "Säästöt" : "Savings"],
    ["chart", fi ? "Hinta- ja latauskaavio" : "Price and charging chart"],
  ] as const;
  return <ModalShell title={fi ? "Kojelaudan näkymä" : "Dashboard view"} onClose={onClose}
    subtitle={fi ? "Muutokset näkyvät heti tässä selaimessa." : "Changes apply immediately in this browser."}>
    <div className="space-y-4 text-sm">
      <div className="grid grid-cols-3 gap-1.5">
        {layouts.map(([layout, Icon, title]) => (
          <button type="button" key={layout} aria-pressed={view.layout === layout}
            onClick={() => change({ ...view, layout })}
            className="evcc-inset view-choice flex min-w-0 flex-col items-center gap-2 rounded-xl py-3 text-caption font-medium max-[359px]:text-[11px] sm:text-sm">
            <Icon className="size-5" />{title}
          </button>
        ))}
      </div>
      {view.layout === "wall" ? (
        <p className="evcc-inset rounded-xl p-3">{fi
          ? "Suuret lukemat ja lataustilan valinta. Korttivalintasi säilyvät, kun palaat tavalliseen tai tiiviiseen näkymään."
          : "Large readings and charging mode controls. Your card choices are kept for Standard and Compact."}</p>
      ) : (
        <fieldset>
          <legend className="font-semibold">{fi ? "Näytä kojelaudalla" : "Show on dashboard"}</legend>
          {cards.map(([name, label]) => (
            <label key={name} className="flex min-h-11 cursor-pointer items-center justify-between gap-2 border-b border-[var(--evcc-border)]">
              {label}
              <input type="checkbox" className="size-5" checked={view[name]}
                onChange={event => change({ ...view, [name]: event.target.checked })} />
            </label>
          ))}
        </fieldset>
      )}
      {accent && <label className="flex min-h-11 cursor-pointer items-center gap-2">
        <span className="size-4 shrink-0 rounded-full" style={{ backgroundColor: accent }} />
        {fi ? "Home Assistantin korostusväri" : "Home Assistant accent color"}
        <input type="checkbox" className="ml-auto size-5" checked={view.accent}
          onChange={event => change({ ...view, accent: event.target.checked })} />
      </label>}
      {!saved && <p role="status">{fi ? "Selain estää tallennuksen. Valinta säilyy sivun päivitykseen asti."
        : "Browser storage is disabled. Your selection lasts until reload."}</p>}
      <div className="flex items-center justify-between gap-2">
        <button type="button" className="flex min-h-11 items-center gap-2 text-xs" onClick={() => change(defaults)}>
          <RotateCcw className="size-4" />{fi ? "Palauta oletukset" : "Reset view"}
        </button>
        <button type="button" className="view-choice min-h-11 rounded-xl border px-5 font-semibold" onClick={onClose}>
          {fi ? "Valmis" : "Done"}
        </button>
      </div>
    </div>
  </ModalShell>;
}
