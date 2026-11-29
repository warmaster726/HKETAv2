import { useEffect, useRef } from "react";
import { describeLoadError } from "./api.js";
import type { ThemePreference } from "./theme.js";
import { LANGUAGES, translate, useLanguage, useT, type Lang, type MessageKey } from "./i18n.js";

/**
 * One message in both languages, English above Traditional Chinese.
 *
 * This notice is not localized the way the rest of the interface is. Everything else follows
 * the reader's selection, which is right for an interface and wrong for a farewell: a reader
 * who set English would never learn what the Chinese said, and the announcement is the one
 * thing every reader should get in full. So it asks the table for each language by name, and
 * each line carries its own `lang` so a screen reader pronounces the Chinese as Chinese
 * instead of reading it aloud with English phonetics.
 *
 * The Chinese still lives only in the message table — `translations.test.ts` fails the build
 * if a CJK character appears anywhere in this directory, and it should.
 */
function Bilingual({ messageKey }: { messageKey: MessageKey }) {
  return (
    <>
      <span lang="en-HK">{translate("en", messageKey)}</span>
      <span lang="zh-Hant-HK" className="mt-1 block text-muted">
        {translate("tc", messageKey)}
      </span>
    </>
  );
}

/**
 * The withdrawal notice, on every launch.
 *
 * Nothing here is remembered. A dismissal has to survive a reload to be worth storing, and
 * storing one would defeat the point: this is the only channel the app has for telling the
 * people who installed it that it is going away, so it speaks every time until it stops
 * speaking at all. The version banner is the opposite case — it stores nothing either, but it
 * has a job to do once the reload happens, so it can be dismissed for good.
 *
 * `showModal()` rather than a positioned div: the browser traps focus inside, closes it on
 * Escape, marks it `aria-modal`, and restores focus to whatever had it before. Building that
 * by hand is how a notice ends up readable on screen and unreachable by keyboard.
 */
export function ShutdownNotice() {
  const ref = useRef<HTMLDialogElement | null>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    /*
     * On open the browser hands focus to the dismissal button, which sits at the bottom of a
     * scrollable dialog, so it scrolls the button into view and the notice opens with its own
     * heading clipped off the top. Take the focus back onto the dialog — `tabIndex={-1}` is what
     * makes it a legal target — and put the scroll back at the first line. Tab still reaches the
     * button first, and closing still returns focus to whatever had it before.
     */
    dialog.scrollTop = 0;
    dialog.focus({ preventScroll: true });
  }, []);
  return (
    <dialog ref={ref} tabIndex={-1} className="shutdown-dialog">
      <div className="space-y-3">
        <h2 className="text-center text-[16px] font-semibold leading-snug tracking-tight">
          <Bilingual messageKey="app.shutdownTitle" />
        </h2>
        <p className="text-center text-[13px] leading-relaxed">
          <Bilingual messageKey="app.shutdownBody" />
        </p>
        <div className="space-y-2 border-t border-border pt-3 text-[12.5px] leading-relaxed">
          <p>
            <Bilingual messageKey="app.shutdownDetail1" />
          </p>
          <p>
            <Bilingual messageKey="app.shutdownDetail2" />
          </p>
          <p>
            <Bilingual messageKey="app.shutdownDetail3" />
          </p>
        </div>
        {/* Sticky so the way out never ends up below the dialog's own scroll: on a small phone
            the detail is taller than the sheet, and a dismissal the reader has to scroll to
            find is a dismissal they may never find. The background matches the sheet so the
            text passes behind it instead of colliding with it. */}
        <form method="dialog" className="sticky -bottom-5 flex justify-center bg-raised pb-2 pt-3">
          {/* One line, not a stack: "Dismiss" and "關閉" are the same two-syllable word, and a
              button tall enough for both would outweigh the notice it closes. */}
          <button
            type="submit"
            className="rounded-lg bg-accent px-4 py-2 text-[13px] font-semibold text-white"
          >
            <span lang="en-HK">{translate("en", "app.dismiss")}</span>
            <span aria-hidden="true">{" · "}</span>
            <span lang="zh-Hant-HK">{translate("tc", "app.dismiss")}</span>
          </button>
        </form>
      </div>
    </dialog>
  );
}

/** One segmented control. The two switches share it so they cannot drift apart. */
function Segmented({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex shrink-0 rounded-lg border border-border bg-sunken p-0.5"
    >
      {children}
    </div>
  );
}

function SegmentedOption({
  active,
  title,
  onClick,
  children,
}: {
  active: boolean;
  title: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      title={title}
      onClick={onClick}
      className={`rounded-[7px] px-2 py-1 text-xs font-medium transition-colors ${
        active ? "bg-raised text-text shadow-card" : "text-muted hover:text-text"
      }`}
    >
      {children}
    </button>
  );
}

export function ThemeSwitch({
  value,
  onChange,
}: {
  value: ThemePreference;
  onChange: (v: ThemePreference) => void;
}) {
  const t = useT();
  const options: Array<{ id: ThemePreference; label: string; title: string }> = [
    { id: "system", label: t("theme.system"), title: t("theme.system.title") },
    { id: "light", label: t("theme.light"), title: t("theme.light.title") },
    { id: "dark", label: t("theme.dark"), title: t("theme.dark.title") },
  ];
  return (
    <Segmented label={t("settings.appearance")}>
      {options.map((o) => (
        <SegmentedOption
          key={o.id}
          active={value === o.id}
          title={o.title}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </SegmentedOption>
      ))}
    </Segmented>
  );
}

/** The language switch. Same control, same row as the appearance one. */
export function LanguageSwitch() {
  const { lang, setLang } = useLanguage();
  const t = useT();
  return (
    <Segmented label={t("settings.language")}>
      {LANGUAGES.map((l) => (
        <SegmentedOption
          key={l.id}
          active={lang === l.id}
          title={l.title}
          onClick={() => setLang(l.id as Lang)}
        >
          {l.label}
        </SegmentedOption>
      ))}
    </Segmented>
  );
}

/**
 * The one place settings live.
 *
 * Language and appearance are two answers to the same question — how the screen should look
 * to *this* reader — so they sit in one row, in the header, and stay there on every screen.
 * Splitting them (appearance in the header, language in a menu) is how a Chinese reader ends
 * up hunting for the switch that turns the interface Chinese.
 */
export function SettingsBar({
  theme,
  onThemeChange,
}: {
  theme: ThemePreference;
  onThemeChange: (v: ThemePreference) => void;
}) {
  return (
    <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5">
      <LanguageSwitch />
      <ThemeSwitch value={theme} onChange={onThemeChange} />
    </div>
  );
}


export function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-sunken px-2 py-2.5 text-center">
      <dd className="font-mono text-[17px] font-semibold leading-none tabular-nums">{value}</dd>
      <dt className="mt-1 text-[11px] font-medium tracking-wide text-faint">{label}</dt>
    </div>
  );
}

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <section className={`overflow-hidden rounded-2xl border border-border bg-raised shadow-card ${className}`}>
      {children}
    </section>
  );
}

export function SectionHeader({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
      <h2 className="text-[13px] font-semibold uppercase tracking-wider text-muted">{title}</h2>
      {action ?? (hint ? <span className="shrink-0 text-xs text-faint">{hint}</span> : null)}
    </div>
  );
}

export function Chevron({ open = false }: { open?: boolean }) {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      className={`h-4 w-4 shrink-0 text-faint transition-transform ${open ? "rotate-90" : ""}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M7.5 4.5 13 10l-5.5 5.5" />
    </svg>
  );
}

/**
 * The bar above a detail view: one way back, and the place you came from named in full.
 *
 * Both detail screens open the same way, so the bar is written once — the two copies had
 * already drifted apart in padding before this.
 */
export function BackBar({ label, onBack }: { label: string; onBack: () => void }) {
  const t = useT();
  return (
    <div className="flex items-start gap-2 p-4 pb-0">
      <button
        type="button"
        onClick={onBack}
        aria-label={`${t("app.home")} — ${label}`}
        className="-ml-1 flex min-w-0 max-w-full items-start gap-1 rounded-lg px-1.5 py-1 text-left text-[13px] font-semibold text-accent hover:bg-sunken"
      >
        <svg
          viewBox="0 0 20 20"
          aria-hidden="true"
          className="mt-0.5 h-4 w-4 shrink-0"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12.5 4.5 7 10l5.5 5.5" />
        </svg>
        <span className="min-w-0 break-words">{label}</span>
      </button>
    </div>
  );
}

/**
 * Failure surface for the one thing the app cannot work without: the stop directory.
 * It names the cause, offers a retry, and — because a corrupt IndexedDB copy is a real
 * failure mode — a "clear cache" path that does not require devtools.
 */
export function LoadErrorCard({
  error,
  onRetry,
  onClearCache,
}: {
  error: unknown;
  onRetry: () => void;
  onClearCache: () => void;
}) {
  const t = useT();
  const { message, detail } = describeLoadError(error, t);
  return (
    <div className="px-4 py-4">
      <p className="text-[14px] font-semibold text-danger">{message}</p>
      <p className="mt-1 text-[12px] leading-relaxed text-muted">{detail}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onRetry}
          className="rounded-lg bg-accent px-3 py-1.5 text-[13px] font-semibold text-accent-contrast hover:opacity-90"
        >
          {t("error.retry")}
        </button>
        <button
          type="button"
          onClick={onClearCache}
          className="rounded-lg border border-border bg-raised px-3 py-1.5 text-[13px] font-semibold text-muted hover:text-text"
        >
          {t("error.clearCache")}
        </button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------- brand --- */

/**
 * HKETA's route mark: a simple connected path with a highlighted live-arrival point.
 * Brand tokens keep the mark legible in both appearances and at navigation-icon sizes.
 */
export function LogoMark({ size = 26 }: { size?: number }) {
  const t = useT();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      role="img"
      aria-label={t("app.title")}
      className="shrink-0"
    >
      <rect width="512" height="512" rx="120" fill="var(--brand-mark)" />
      <rect x="144" y="142" width="44" height="228" rx="22" fill="var(--brand-mark-ink)" />
      <rect x="144" y="142" width="224" height="44" rx="22" fill="var(--brand-mark-ink)" />
      <rect x="324" y="142" width="44" height="172" rx="22" fill="var(--brand-mark-ink)" />
      <circle cx="166" cy="366" r="30" fill="var(--brand-mark-ink)" />
      <circle cx="346" cy="314" r="42" fill="var(--brand-signal)" />
      <circle cx="346" cy="314" r="14" fill="var(--brand-mark)" />
    </svg>
  );
}

/* ----------------------------------------------------------------- loading --- */

/**
 * Placeholder rows shaped like the content that is coming.
 *
 * A spinner tells you nothing about what is about to appear; a skeleton that mirrors the
 * real row (badge, two lines, right-aligned number) keeps the layout still, so the list
 * does not jump when data lands.
 */
export function SkeletonRows({
  rows = 4,
  showBadge = true,
}: {
  rows?: number;
  showBadge?: boolean;
}) {
  return (
    <ul className="divide-y divide-border" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-center gap-3 px-4 py-3">
          {showBadge && <div className="h-8 w-16 shrink-0 animate-pulse rounded-lg bg-sunken" />}
          <div className="min-w-0 flex-1 space-y-2">
            <div
              className="h-3 animate-pulse rounded bg-sunken"
              style={{ width: `${70 - i * 7}%` }}
            />
            <div className="h-2.5 w-1/3 animate-pulse rounded bg-sunken" />
          </div>
          <div className="h-3.5 w-10 shrink-0 animate-pulse rounded bg-sunken" />
        </li>
      ))}
    </ul>
  );
}

/**
 * Indeterminate progress for the one genuinely slow thing: the 3.2 MB stop directory.
 * It sits above the board and never blocks interaction with what is already there.
 */
export function TopProgress({ label }: { label: string }) {
  return (
    <div className="space-y-1.5" role="status" aria-live="polite">
      <div className="h-0.5 w-full overflow-hidden rounded-full bg-sunken">
        <div className="h-full w-1/3 animate-[slide_1.1s_ease-in-out_infinite] rounded-full bg-accent" />
      </div>
      <p className="text-[11px] text-faint">{label}</p>
    </div>
  );
}
