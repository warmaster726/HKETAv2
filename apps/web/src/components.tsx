import { useRef, type KeyboardEvent } from "react";
import { describeLoadError } from "./api.js";
import type { ThemePreference } from "./theme.js";
import { LANGUAGES, useLanguage, useT, type Lang } from "./i18n.js";

type SegmentChoice<T extends string> = { id: T; label: string; title: string };

/** The radio-group arrow-key model, shared by language and appearance preferences. */
export function nextSegmentedIndex(current: number, key: string, count: number): number | null {
  if (count < 1 || current < 0 || current >= count) return null;
  if (key === "ArrowRight") return (current + 1) % count;
  if (key === "ArrowLeft") return (current + count - 1) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

/** One accessible segmented radio control. The two switches share it so they cannot drift apart. */
function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly SegmentChoice<T>[];
  onChange: (value: T) => void;
}) {
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const current = buttons.current.findIndex((button) => button === event.target);
    const next = nextSegmentedIndex(current, event.key, options.length);
    if (next === null) return;
    event.preventDefault();
    const option = options[next];
    if (!option) return;
    onChange(option.id);
    buttons.current[next]?.focus();
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-orientation="horizontal"
      onKeyDown={handleKeyDown}
      className="flex shrink-0 rounded-lg border border-border bg-sunken p-0.5"
    >
      {options.map((option, index) => {
        const active = value === option.id;
        return (
          <button
            key={option.id}
            ref={(button) => {
              buttons.current[index] = button;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            title={option.title}
            onClick={() => onChange(option.id)}
            className={`rounded-[7px] px-2 py-1 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-1 ${
              active ? "bg-raised text-text shadow-card" : "text-muted hover:text-text"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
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
    <Segmented
      label={t("settings.appearance")}
      value={value}
      options={options}
      onChange={onChange}
    />
  );
}

/** The language switch. Same control, same row as the appearance one. */
export function LanguageSwitch() {
  const { lang, setLang } = useLanguage();
  const t = useT();
  const options: Array<SegmentChoice<Lang>> = LANGUAGES.map((language) => ({
    id: language.id,
    label: language.label,
    title: language.title,
  }));
  return (
    <Segmented label={t("settings.language")} value={lang} options={options} onChange={setLang} />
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
    <div className="settings-bar ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5">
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

export function Card({
  children,
  className = "",
  id,
}: {
  children: React.ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section
      id={id}
      className={`overflow-hidden rounded-2xl border border-border bg-raised shadow-card ${className}`}
    >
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
 * HKETA's live-transit mark: a clear vehicle front with a clock badge for arrival times.
 * Theme tokens keep the silhouette legible in both appearances and at favicon scale.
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
      <path
        d="M112 364V202c0-45 36-81 81-81h126c45 0 81 36 81 81v162c0 21-17 38-38 38H150c-21 0-38-17-38-38Z"
        fill="var(--brand-mark-ink)"
      />
      <rect x="151" y="153" width="210" height="127" rx="31" fill="var(--brand-mark)" />
      <rect x="252" y="170" width="8" height="92" rx="4" fill="var(--brand-mark-ink)" />
      <rect x="151" y="316" width="49" height="29" rx="14.5" fill="var(--brand-signal)" />
      <rect x="312" y="316" width="49" height="29" rx="14.5" fill="var(--brand-signal)" />
      <rect x="168" y="365" width="176" height="15" rx="7.5" fill="var(--brand-mark)" />
      <circle
        cx="376"
        cy="133"
        r="68"
        fill="var(--brand-signal)"
        stroke="var(--brand-mark)"
        strokeWidth="16"
      />
      <rect x="370" y="103" width="12" height="36" rx="6" fill="var(--brand-mark)" />
      <polygon points="371,127 380,125 399,143 392,151" fill="var(--brand-mark)" />
      <circle cx="376" cy="133" r="6" fill="var(--brand-mark)" />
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
