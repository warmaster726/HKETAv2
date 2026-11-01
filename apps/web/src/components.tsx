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

export function StarButton({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-pressed={active}
      aria-label={label}
      title={label}
      className={`shrink-0 rounded-lg px-1.5 py-1 text-[17px] leading-none transition-colors ${
        active ? "text-warn" : "text-faint hover:text-text"
      }`}
    >
      {active ? "★" : "☆"}
    </button>
  );
}

export function StateNote({ state, realtimeOnlyHidden }: { state: string; realtimeOnlyHidden?: number }) {
  if (realtimeOnlyHidden && realtimeOnlyHidden > 0) {
    return <span className="text-warn">No live prediction · {realtimeOnlyHidden} scheduled</span>;
  }
  if (state === "no-signal") return <span className="text-faint">No prediction</span>;
  if (state === "suspended") return <span className="text-danger">Suspended</span>;
  return null;
}
