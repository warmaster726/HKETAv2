/**
 * Language in the browser: the stored choice, `<html lang>`, and React's context.
 *
 * The words themselves are in `@hkbus/core` (`packages/core/src/i18n.ts`), where a test can
 * walk the whole table. What is left here needs a browser — `localStorage`, `navigator`, the
 * document element — and nothing else does.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  LANGUAGES,
  pickName,
  translate,
  type Lang,
  type MessageKey,
  type Translate,
} from "@hkbus/core";

/**
 * Re-exported for the app's own call sites.
 *
 * `ui.tsx`, the views and the tests all talk to one module for language, and that module is
 * this one — where the table comes from is an implementation detail.
 */
export { LANGUAGES, pickName, translate };
export type { Lang, MessageKey, Translate };

/**
 * The language to start in, the first time.
 *
 * A reader whose browser asks for Chinese gets Chinese without hunting for a switch; everyone
 * else gets English. `zh-Hant`, `zh-TW`, `zh-HK` and `zh-MO` are Traditional; `zh-CN`/`zh-SG`
 * are not, and are left to English rather than shown a script they did not ask for.
 */
function guessLang(): Lang {
  try {
    const tags = [...(navigator.languages ?? []), navigator.language].filter(Boolean);
    for (const tag of tags) {
      const lower = tag.toLowerCase();
      if (lower.startsWith("zh")) {
        return /hant|tw|hk|mo/.test(lower) ? "tc" : "en";
      }
      if (lower.startsWith("en")) return "en";
    }
  } catch {
    /* no navigator */
  }
  return "en";
}

const KEY = "hkbus.lang";

function readLang(): Lang {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "en" || v === "tc") return v;
  } catch {
    /* storage blocked */
  }
  return guessLang();
}

interface LanguageValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: Translate;
}

const LanguageContext = createContext<LanguageValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(readLang);

  useEffect(() => {
    // The `lang` attribute is what tells the browser how to break lines and which font to
    // pick — the difference between 「中環」 rendering in a font that has the glyphs and
    // falling back to something that does not.
    document.documentElement.lang = lang === "tc" ? "zh-Hant-HK" : "en-HK";
    // The tab title is interface text too, and `index.html` can only hold one language.
    document.title = translate(lang, "app.title");
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute("content", translate(lang, "app.description"));
    document
      .querySelector('link[rel="manifest"]')
      ?.setAttribute("href", lang === "tc" ? "/manifest-tc.webmanifest" : "/manifest.webmanifest");
    try {
      localStorage.setItem(KEY, lang);
    } catch {
      /* storage blocked */
    }
  }, [lang]);

  const setLang = useCallback((next: Lang) => setLangState(next), []);
  const t = useCallback<Translate>((key, vars) => translate(lang, key, vars), [lang]);

  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

/** The current language and its translator. Throws outside the provider, which is a bug. */
export function useLanguage(): LanguageValue {
  const value = useContext(LanguageContext);
  if (!value) throw new Error("useLanguage() outside <LanguageProvider>");
  return value;
}

/** Shorthand for the common case: `const t = useT()`. */
export function useT(): Translate {
  return useLanguage().t;
}
