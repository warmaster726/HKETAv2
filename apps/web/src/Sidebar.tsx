import { useEffect, useRef } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { LogoMark } from "./components.js";
import { useT } from "./i18n.js";

type NavPage = "nearby" | null;
type IconName = "nearby" | "search" | "feature" | "panel" | "close";

export function Sidebar({
  expanded,
  mobileOpen,
  currentPage,
  triggerRef,
  onToggleExpanded,
  onCloseMobile,
  onOpenNearby,
  onOpenSearch,
}: {
  expanded: boolean;
  mobileOpen: boolean;
  currentPage: NavPage;
  triggerRef: { current: HTMLButtonElement | null };
  onToggleExpanded: () => void;
  onCloseMobile: () => void;
  onOpenNearby: () => void;
  onOpenSearch: () => void;
}) {
  const t = useT();
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  // A mobile drawer behaves like a dialog: lock the page behind it, close on Escape, and
  // return keyboard focus to the menu button when it closes.
  useEffect(() => {
    if (!mobileOpen) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const frame = window.requestAnimationFrame(() => closeButtonRef.current?.focus());
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseMobile();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
      const focusTarget = triggerRef.current ?? previousFocus;
      if (focusTarget?.isConnected) focusTarget.focus();
    };
  }, [mobileOpen, onCloseMobile]);

  return (
    <>
      {/* Persistent, collapsible rail on larger screens. */}
      <aside
        className={`fixed inset-y-0 left-0 z-20 hidden flex-col border-r border-border bg-raised shadow-card transition-[width] duration-200 md:flex ${
          expanded ? "w-64" : "w-[4.5rem]"
        }`}
        aria-label={t("sidebar.navigation")}
      >
        <div className={`flex h-16 shrink-0 items-center ${expanded ? "justify-between px-4" : "justify-center px-2"}`}>
          {expanded && (
            <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-faint">
              {t("sidebar.navigation")}
            </span>
          )}
          <button
            type="button"
            onClick={onToggleExpanded}
            aria-label={expanded ? t("sidebar.collapse") : t("sidebar.expand")}
            aria-expanded={expanded}
            title={expanded ? t("sidebar.collapse") : t("sidebar.expand")}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-muted transition-colors hover:bg-sunken hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <Icon name="panel" expanded={expanded} />
          </button>
        </div>
        <SidebarNavigation
          expanded={expanded}
          currentPage={currentPage}
          onOpenNearby={onOpenNearby}
          onOpenSearch={onOpenSearch}
          onCloseMobile={onCloseMobile}
        />
      </aside>

      {/* On phones the same navigation becomes an off-canvas drawer. */}
      {mobileOpen && (
        <div className="fixed inset-0 z-[60] md:hidden">
          <button
            type="button"
            aria-label={t("sidebar.close")}
            onClick={onCloseMobile}
            className="absolute inset-0 h-full w-full cursor-default bg-black/45 backdrop-blur-[2px]"
          />
          <aside
            id="mobile-navigation"
            role="dialog"
            aria-modal="true"
            aria-label={t("sidebar.navigation")}
            onKeyDown={trapTab}
            className="absolute inset-y-0 left-0 flex w-72 max-w-[86vw] flex-col border-r border-border bg-raised shadow-2xl"
          >
            <div className="flex h-16 shrink-0 items-center justify-between border-b border-border px-4">
              <div className="flex items-center gap-2.5">
                <LogoMark size={28} />
                <div>
                  <p className="text-sm font-semibold leading-tight">{t("app.title")}</p>
                  <p className="mt-0.5 text-[10px] text-muted">{t("sidebar.navigation")}</p>
                </div>
              </div>
              <button
                ref={closeButtonRef}
                type="button"
                onClick={onCloseMobile}
                aria-label={t("sidebar.close")}
                className="flex h-10 w-10 items-center justify-center rounded-xl text-muted transition-colors hover:bg-sunken hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              >
                <Icon name="close" />
              </button>
            </div>
            <SidebarNavigation
              expanded
              currentPage={currentPage}
              onOpenNearby={onOpenNearby}
              onOpenSearch={onOpenSearch}
              onCloseMobile={onCloseMobile}
            />
          </aside>
        </div>
      )}
    </>
  );

  function trapTab(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key !== "Tab") return;
    const controls = [...event.currentTarget.querySelectorAll<HTMLElement>(
      'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )];
    if (controls.length === 0) return;
    const first = controls[0]!;
    const last = controls.at(-1)!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
}

function SidebarNavigation({
  expanded,
  currentPage,
  onOpenNearby,
  onOpenSearch,
  onCloseMobile,
}: {
  expanded: boolean;
  currentPage: NavPage;
  onOpenNearby: () => void;
  onOpenSearch: () => void;
  onCloseMobile: () => void;
}) {
  const t = useT();
  return (
    <nav aria-label={t("sidebar.pages")} className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
      {expanded && (
        <p className="mb-2 px-3 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
          {t("sidebar.explore")}
        </p>
      )}
      <div className="flex flex-col gap-1">
        <NavItem
          icon="nearby"
          label={t("sidebar.nearby")}
          expanded={expanded}
          active={currentPage === "nearby"}
          onClick={() => {
            onOpenNearby();
            onCloseMobile();
          }}
        />
        <NavItem
          icon="search"
          label={t("sidebar.search")}
          expanded={expanded}
          onClick={() => {
            onOpenSearch();
            onCloseMobile();
          }}
        />
      </div>
      <div className="my-4 border-t border-border" />
      {expanded && (
        <p className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
          {t("sidebar.upNext")}
        </p>
      )}
      <NavItem
        icon="feature"
        label={t("sidebar.feature2")}
        hint={t("sidebar.comingSoon")}
        expanded={expanded}
        disabled
      />
    </nav>
  );
}

function NavItem({
  icon,
  label,
  hint,
  expanded,
  active = false,
  disabled = false,
  onClick,
}: {
  icon: IconName;
  label: string;
  hint?: string;
  expanded: boolean;
  active?: boolean;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={hint ? `${label} — ${hint}` : label}
      aria-current={active ? "page" : undefined}
      title={!expanded ? (hint ? `${label} — ${hint}` : label) : undefined}
      className={`group flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-[13px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
        disabled
          ? "cursor-not-allowed text-faint/70"
          : active
            ? "bg-accent-soft text-accent"
            : "text-muted hover:bg-sunken hover:text-text"
      } ${expanded ? "justify-start" : "justify-center px-0"}`}
    >
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${active ? "bg-raised/70" : ""}`}>
        <Icon name={icon} />
      </span>
      {expanded && (
        <span className="min-w-0 flex-1">
          <span className="block break-words leading-snug">{label}</span>
          {hint && <span className="mt-0.5 block break-words text-[10px] font-normal leading-snug text-faint">{hint}</span>}
        </span>
      )}
    </button>
  );
}

function Icon({ name, expanded }: { name: IconName; expanded?: boolean }) {
  const common = {
    viewBox: "0 0 24 24",
    className: "h-[19px] w-[19px] shrink-0",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
  };
  if (name === "nearby") {
    return (
      <svg {...common}>
        <path d="M19 10.2c0 5.1-7 10.3-7 10.3S5 15.3 5 10.2a7 7 0 1 1 14 0Z" />
        <circle cx="12" cy="10" r="2.2" />
      </svg>
    );
  }
  if (name === "search") {
    return (
      <svg {...common}>
        <circle cx="10.8" cy="10.8" r="6.1" />
        <path d="m15.4 15.4 4.1 4.1" />
      </svg>
    );
  }
  if (name === "feature") {
    return (
      <svg {...common}>
        <path d="M12 3v4M12 17v4M3 12h4m10 0h4M5.6 5.6l2.8 2.8m7.2 7.2 2.8 2.8m0-12.8-2.8 2.8m-7.2 7.2-2.8 2.8" />
        <circle cx="12" cy="12" r="3.2" />
      </svg>
    );
  }
  if (name === "close") {
    return (
      <svg {...common}>
        <path d="m6 6 12 12M18 6 6 18" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <rect x="3.5" y="4" width="17" height="16" rx="2.5" />
      <path d="M9 4v16M14.5 9l-2.5 3 2.5 3" />
      {expanded === false && <path d="M14 9l2.5 3-2.5 3" />}
    </svg>
  );
}
