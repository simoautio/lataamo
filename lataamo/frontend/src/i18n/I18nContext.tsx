import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { translations, type Lang, type TranslationDict } from "./translations";

const STORAGE_KEY = "lataamo_lang";

function detectInitialLang(): Lang {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "fi" || saved === "en") return saved;
  } catch {
    // ignore storage restrictions in embedded iframes
  }
  const nav = (navigator.language || "").toLowerCase();
  return nav.startsWith("fi") ? "fi" : "en";
}

interface I18nContextValue {
  lang: Lang;
  locale: string;
  setLang: (next: Lang) => void;
  t: TranslationDict;
}

const I18nContext = createContext<I18nContextValue>({
  lang: "en",
  locale: "en-GB",
  setLang: () => {},
  t: translations.en,
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(detectInitialLang);

  const setLang = (next: Lang) => {
    setLangState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const value: I18nContextValue = {
    lang,
    locale: lang === "fi" ? "fi-FI" : "en-GB",
    setLang,
    t: translations[lang],
  };

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}
