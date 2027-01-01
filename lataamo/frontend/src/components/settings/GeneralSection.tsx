import { shownName } from "../../i18n/format";
import { validZone } from "./guide";
import { Download } from "lucide-react";
import { api } from "../../api/client";
import { useI18n } from "../../i18n/I18nContext";
import { Card, Field, inputCls } from "./Field";
import type { SectionProps } from "./useSettingsForm";
import type { Lang } from "../../i18n/translations";
import type { ThemeMode } from "../../types/api";

const zones = typeof Intl.supportedValuesOf === "function" ? ["UTC", ...Intl.supportedValuesOf("timeZone")]
  : ["UTC", "Europe/Helsinki", "Europe/Stockholm", "Europe/Oslo", "Europe/Tallinn"];

export function GeneralSection({ form, patch, wizard, onRunSetup }: SectionProps & { onRunSetup?: () => void }) {
  const { t, lang, setLang } = useI18n();
  const fi = lang === "fi";
  const g = t.settings.sections.general;
  return (
    <Card plain={wizard} title={g.title} purpose={g.purpose}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field {...t.fields.language}>
          <select value={form.site.language ?? lang} className={inputCls}
            onChange={(e) => {
              const next = e.target.value as Lang;
              setLang(next);
              patch("site", { language: next });
            }}>
            <option value="fi">Suomi</option>
            <option value="en">English</option>
          </select>
        </Field>
        <Field {...t.fields.timezone}>
          <input value={form.site.timezone} className={inputCls} list="lataamo-timezones"
            autoComplete="off" spellCheck={false} aria-invalid={!validZone(form.site.timezone)}
            onChange={(e) => patch("site", { timezone: e.target.value })} />
          <datalist id="lataamo-timezones">
            {zones.map(zone => <option key={zone} value={zone} />)}
          </datalist>
          {wizard && !validZone(form.site.timezone) && (
            <span role="alert" className="mt-1 block text-xs text-rose-600 dark:text-rose-300">{t.setup.invalidZone}</span>
          )}
        </Field>
        {!wizard && (
          <>
            <Field {...t.fields.theme}>
              <select value={form.site.theme} className={inputCls}
                onChange={(e) => patch("site", { theme: e.target.value as ThemeMode })}>
                <option value="system">{t.settings.themeSystem}</option>
                <option value="dark">{t.settings.themeDark}</option>
                <option value="light">{t.settings.themeLight}</option>
              </select>
            </Field>
            <Field {...t.fields.loadpointName}>
              <input value={shownName(form.site.loadpoint_name, fi)} className={inputCls}
                onChange={(e) => patch("site", { loadpoint_name: e.target.value })} />
            </Field>
          </>
        )}
      </div>
      {!wizard && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {onRunSetup && (
            <button
              type="button"
              onClick={onRunSetup}
              className="evcc-inset rounded-xl px-3.5 py-2 text-xs font-semibold transition hover:border-emerald-500/45"
            >
              {t.settings.runSetup}
            </button>
          )}
          <a
            href={api.exportSettingsJsonUrl()}
            download
            className="evcc-inset inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-emerald-600 transition hover:border-emerald-500/45 dark:text-emerald-400"
          >
            <Download className="h-3.5 w-3.5" />
            {lang === "fi" ? "Vie asetukset (JSON)" : "Export settings (JSON)"}
          </a>
        </div>
      )}
    </Card>
  );
}
