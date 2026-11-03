import { describeLoadError } from "./api.js";
import type { ThemePreference } from "./theme.js";

export function ThemeSwitch({
  value,
  onChange,
}: {
  value: ThemePreference;
  onChange: (v: ThemePreference) => void;
}) {
  const options: Array<{ id: ThemePreference; label: string; title: string }> = [
    { id: "system", label: "Auto", title: "Follow system appearance" },
    { id: "light", label: "Light", title: "Light appearance" },
    { id: "dark", label: "Dark", title: "Dark appearance" },
  ];
  return (
    <div
      role="radiogroup"
      aria-label="Appearance"
      className="flex shrink-0 rounded-lg border border-border bg-sunken p-0.5"
    >
      {options.map((o) => (
        <button
          key={o.id}
          role="radio"
          aria-checked={value === o.id}
          title={o.title}
          onClick={() => onChange(o.id)}
          className={`rounded-[7px] px-2.5 py-1 text-xs font-medium transition-colors ${
            value === o.id ? "bg-raised text-text shadow-card" : "text-muted hover:text-text"
          }`}
        >
          {o.label}
        </button>
      ))}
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
  return (
    <div className="flex items-start gap-2 p-4 pb-0">
      <button
        type="button"
        onClick={onBack}
        aria-label={`Back to ${label}`}
        className="-ml-1 flex items-center gap-1 rounded-lg px-1.5 py-1 text-[13px] font-semibold text-accent hover:bg-sunken"
      >
        <svg
          viewBox="0 0 20 20"
          aria-hidden="true"
          className="h-4 w-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12.5 4.5 7 10l5.5 5.5" />
        </svg>
        <span className="max-w-[9.5rem] truncate">{label}</span>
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
  const { message, detail } = describeLoadError(error);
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
          Try again
        </button>
        <button
          type="button"
          onClick={onClearCache}
          className="rounded-lg border border-border bg-raised px-3 py-1.5 text-[13px] font-semibold text-muted hover:text-text"
        >
          Clear cached data
        </button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------- brand --- */

/**
 * The mark, drawn from the app's own tokens so it is correct in both themes: a white bus
 * front on an accent tile, with a windscreen and two wheels — five shapes, no lettering,
 * legible down to a 16 px favicon.
 */
export function LogoMark({ size = 26 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      role="img"
      aria-label="HK Bus ETA"
      className="shrink-0"
    >
      <rect width="512" height="512" rx="116" fill="var(--accent)" />
      <rect x="120" y="112" width="272" height="288" rx="62" fill="var(--accent-contrast)" />
      <rect x="156" y="150" width="200" height="80" rx="26" fill="var(--accent)" />
      <circle cx="194" cy="344" r="30" fill="var(--accent)" />
      <circle cx="318" cy="344" r="30" fill="var(--accent)" />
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
