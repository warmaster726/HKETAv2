/**
 * The last line of defence: a render fault must not leave a white screen.
 *
 * Without a boundary, one thrown error anywhere in the tree unmounts the whole app and
 * the rider sees an empty page with no way forward. This boundary catches the fault,
 * says so in the reader's language, and offers the reload that fixes most causes.
 *
 * The fault it expects most in production is the stale-chunk one: a tab or installed copy
 * left open across a deploy still runs the old entry bundle, and its lazy
 * `import("./views/…")` asks for a hashed file the new deploy no longer serves. That is
 * not a bug to report — it is an old build asking for its missing half — so the boundary
 * recognises it and reloads onto the latest build by itself, exactly once. A session
 * flag stops a reload loop if the new build fails the same way; the flag is cleared on
 * the next successful mount.
 */
import { Component, type ReactNode } from "react";
import { useLanguage, type Lang, type Translate } from "./i18n.js";
import { reloadOntoLatest, runningVersion, shortVersion } from "./version.js";
import { dismissBootSplash } from "./bootSplash.js";

/** Session flag: one automatic recovery reload per tab session, never a loop. */
const RECOVERY_FLAG = "hkbus.boundary.recovered";

/**
 * The shapes the three big engines give a failed dynamic import. Matched on message
 * because the error type differs per browser and none of them exports a stable class.
 */
export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /failed to fetch dynamically imported module|loading chunk \d+ failed|importing a module script failed|error loading dynamically imported module/i.test(
    message,
  );
}

function readFlag(): boolean {
  try {
    return sessionStorage.getItem(RECOVERY_FLAG) === "1";
  } catch {
    // Storage blocked: treat as "already tried" so a broken build cannot loop reloads.
    return true;
  }
}

function writeFlag(): void {
  try {
    sessionStorage.setItem(RECOVERY_FLAG, "1");
  } catch {
    /* storage blocked — readFlag already fails safe */
  }
}

function clearFlag(): void {
  try {
    sessionStorage.removeItem(RECOVERY_FLAG);
  } catch {
    /* storage blocked */
  }
}

interface Props {
  lang: Lang;
  t: Translate;
  children: ReactNode;
}

interface State {
  error: unknown;
  /** True while the one automatic stale-chunk reload is on its way. */
  recovering: boolean;
}

class Boundary extends Component<Props, State> {
  override state: State = { error: null, recovering: false };

  override componentDidMount(): void {
    // A HEALTHY mount means whatever the last recovery was for, it worked. When the
    // boundary itself mounted holding a caught error, the flag must survive: clearing
    // it here would let the next identical fault start another automatic reload.
    if (this.state.error === null) clearFlag();
  }

  static getDerivedStateFromError(error: unknown): State {
    return { error, recovering: false };
  }

  override componentDidCatch(error: unknown): void {
    // Structured enough for the console to be useful in a bug report; no remote telemetry
    // exists or is implied (see docs/hardening.md, privacy).
    console.error("[hkbus] render fault", error);
    // A fault on the very first render means App's own effect never ran, so the boot splash
    // would otherwise keep covering the error card. Hand-over is idempotent.
    dismissBootSplash();
    if (isChunkLoadError(error) && !readFlag()) {
      writeFlag();
      this.setState({ recovering: true });
      void reloadOntoLatest();
    }
  }

  override render(): ReactNode {
    const { error, recovering } = this.state;
    if (error === null) return this.props.children;

    const { lang, t } = this.props;
    const build = shortVersion(runningVersion());
    const detail = error instanceof Error ? error.message : String(error);

    return (
      <div
        className="grid min-h-dvh place-items-center bg-surface px-6 py-10"
        role="alert"
        lang={lang === "tc" ? "zh-Hant-HK" : "en-HK"}
      >
        <div className="w-full max-w-[26rem] rounded-2xl border border-border bg-raised p-6 shadow-card">
          <p className="text-[15px] font-semibold text-danger">{t("error.boundary.title")}</p>
          <p className="mt-2 text-[13px] leading-relaxed text-muted">
            {recovering ? t("error.boundary.newVersion") : t("error.boundary.detail")}
          </p>
          {!recovering && (
            <button
              type="button"
              onClick={() => void reloadOntoLatest()}
              className="mt-4 rounded-lg bg-accent px-3 py-1.5 text-[13px] font-semibold text-accent-contrast hover:opacity-90"
            >
              {t("error.boundary.reload")}
            </button>
          )}
          <details className="mt-4 text-[12px] text-faint">
            <summary className="cursor-pointer select-none">{t("error.boundary.details")}</summary>
            <p className="mt-2 break-words font-mono text-[11px] leading-relaxed">{detail}</p>
            {build && <p className="mt-1 font-mono text-[11px]">{build}</p>}
          </details>
        </div>
      </div>
    );
  }
}

/**
 * The boundary wired to the reader's language. It sits INSIDE the language provider and
 * OUTSIDE everything that can throw, so the fallback itself speaks the chosen language
 * and cannot be taken down by the fault it is reporting.
 */
export function AppErrorBoundary({ children }: { children: ReactNode }) {
  const { lang, t } = useLanguage();
  return (
    <Boundary lang={lang} t={t}>
      {children}
    </Boundary>
  );
}
