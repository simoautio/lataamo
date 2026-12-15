import { useState } from "react";
import { Check, ClipboardCopy } from "lucide-react";
import { api } from "../../api/client";
import { useI18n } from "../../i18n/I18nContext";

/** Copy through a hidden textarea when the clipboard API is unavailable (plain http on a LAN). */
function legacyCopy(text: string): boolean {
  const area = document.createElement("textarea");
  area.value = text;
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

/**
 * Copies one report with the charger state, the OCPP messages and the application log. When the
 * browser refuses to write to the clipboard, the report opens in a text box to copy by hand.
 */
export function CopyReportButton() {
  const { lang } = useI18n();
  const fi = lang === "fi";
  const [state, setState] = useState<"idle" | "busy" | "done" | "failed">("idle");
  const [manual, setManual] = useState<string | null>(null);

  const copy = async () => {
    setState("busy");
    try {
      const { text } = await api.getDiagnosticsReport();
      let ok = false;
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch {
        ok = legacyCopy(text);
      }
      if (ok) {
        setState("done");
        window.setTimeout(() => setState("idle"), 3000);
      } else {
        setManual(text);
        setState("idle");
      }
    } catch {
      setState("failed");
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void copy()}
        disabled={state === "busy"}
        className="evcc-inset inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition hover:border-emerald-500/45 hover:text-emerald-600 disabled:opacity-50 dark:hover:text-emerald-400"
      >
        {state === "done" ? (
          <Check className="h-3.5 w-3.5 text-emerald-500" />
        ) : (
          <ClipboardCopy className="h-3.5 w-3.5" />
        )}
        {state === "done"
          ? fi ? "Kopioitu" : "Copied"
          : state === "failed"
            ? fi ? "Haku epäonnistui" : "Could not load"
            : fi ? "Kopioi kaikki" : "Copy all"}
      </button>
      {manual !== null && (
        <div className="evcc-inset basis-full rounded-xl p-3">
          <p className="mb-2 text-xs text-slate-500">
            {fi
              ? "Selain esti kopioinnin. Valitse teksti (Ctrl+A) ja kopioi se (Ctrl+C)."
              : "The browser blocked copying. Select the text (Ctrl+A) and copy it (Ctrl+C)."}
          </p>
          <textarea
            readOnly
            autoFocus
            value={manual}
            onFocus={(e) => e.currentTarget.select()}
            className="h-48 w-full rounded-lg bg-transparent p-2 font-mono text-caption ring-1 ring-slate-500/30"
          />
          <button type="button" onClick={() => setManual(null)} className="mt-2 text-xs text-slate-500 underline">
            {fi ? "Sulje" : "Close"}
          </button>
        </div>
      )}
    </>
  );
}
