import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { LogoMark } from "./components.js";
import { useT } from "./i18n.js";

type NavPage = "nearby" | null;
const SHOW_BACK_TO_TOP_AFTER_PX = 420;
export type SidebarSection =
  "location" | "rail-arrivals" | "saved-lines" | "bus-stops" | "minibus-stops";
type IconName = "nearby" | "search" | "panel" | "close" | "bus" | "saved" | "rail" | "top";

export function Sidebar({
  expanded,
  mobileOpen,
  currentPage,
  sections,
  triggerRef,
  onToggleExpanded,
  onCloseMobile,
  onOpenNearby,
  onOpenSearch,
  onJumpToSection,
}: {
  expanded: boolean;
  mobileOpen: boolean;
  currentPage: NavPage;
  sections: SidebarSection[];
  triggerRef: { current: HTMLButtonElement | null };
  onToggleExpanded: () => void;
  onCloseMobile: () => void;
  onOpenNearby: () => void;
  onOpenSearch: () => void;
  onJumpToSection: (section: SidebarSection) => void;
}) {
  const t = useT();
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const [pageScrolled, setPageScrolled] = useState(false);
  const [backToTopFocused, setBackToTopFocused] = useState(false);

  useEffect(() => {
    const updateScrollState = () => setPageScrolled(window.scrollY > SHOW_BACK_TO_TOP_AFTER_PX);
    updateScrollState();
    window.addEventListener("scroll", updateScrollState, { passive: true });
    return () => window.removeEventListener("scroll", updateScrollState);
  }, []);

  const onBackToTop = useCallback(() => {
    window.scrollTo({
      top: 0,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }, []);
  const showBackToTop = pageScrolled || backToTopFocused;

  // A mobile drawer behaves like a dialog: lock the page behind it, close on Escape, and
  // return keyboard focus to the menu button when it closes.
  useEffect(() => {
    if (!mobileOpen) return;
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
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
        <div
          className={`flex h-16 shrink-0 items-center ${expanded ? "justify-between px-4" : "justify-center px-2"}`}
        >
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
          sections={sections}
          onOpenNearby={onOpenNearby}
          onOpenSearch={onOpenSearch}
          onJumpToSection={onJumpToSection}
          onCloseMobile={onCloseMobile}
          showBackToTop={showBackToTop}
          onBackToTop={onBackToTop}
          onBackToTopFocus={() => setBackToTopFocused(true)}
          onBackToTopBlur={() => setBackToTopFocused(false)}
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
              sections={sections}
              onOpenNearby={onOpenNearby}
              onOpenSearch={onOpenSearch}
              onJumpToSection={onJumpToSection}
              onCloseMobile={onCloseMobile}
              showBackToTop={showBackToTop}
              onBackToTop={onBackToTop}
              onBackToTopFocus={() => setBackToTopFocused(true)}
              onBackToTopBlur={() => setBackToTopFocused(false)}
            />
          </aside>
        </div>
      )}
    </>
  );

  function trapTab(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key !== "Tab") return;
    const controls = [
      ...event.currentTarget.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ];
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
  sections,
  onOpenNearby,
  onOpenSearch,
  onJumpToSection,
  onCloseMobile,
  showBackToTop,
  onBackToTop,
  onBackToTopFocus,
  onBackToTopBlur,
}: {
  expanded: boolean;
  currentPage: NavPage;
  sections: SidebarSection[];
  onOpenNearby: () => void;
  onOpenSearch: () => void;
  onJumpToSection: (section: SidebarSection) => void;
  onCloseMobile: () => void;
  showBackToTop: boolean;
  onBackToTop: () => void;
  onBackToTopFocus: () => void;
  onBackToTopBlur: () => void;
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
        {showBackToTop && (
          <NavItem
            icon="top"
            label={t("app.backToTop")}
            expanded={expanded}
            onClick={() => {
              onBackToTop();
              onCloseMobile();
            }}
            onFocus={onBackToTopFocus}
            onBlur={onBackToTopBlur}
          />
        )}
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
      {sections.length > 0 && (
        <>
          {expanded && (
            <p className="mb-2 mt-5 px-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
              {t("sidebar.sections")}
            </p>
          )}
          <div className="flex flex-col gap-1">
            {sections.map((section) => {
              const details = sectionDetails[section];
              return (
                <NavItem
                  key={section}
                  icon={details.icon}
                  label={t(details.label)}
                  expanded={expanded}
                  onClick={() => {
                    onJumpToSection(section);
                    onCloseMobile();
                  }}
                />
              );
            })}
          </div>
        </>
      )}
      {/*
       * The planned second feature is deliberately not listed here. It is still a plan, and a
       * disabled "coming soon" row spent attention on a screen that does not exist. Its wording
       * and keys stay in the message table, so revealing the plan again is a one-entry change
       * when the screen ships; nothing is shown to riders in the meantime.
       */}
    </nav>
  );
}

const sectionDetails: Record<
  SidebarSection,
  {
    icon: IconName;
    label:
      "sidebar.location" | "rail.title" | "saved.title" | "board.busStops" | "board.minibusStops";
  }
> = {
  location: { icon: "nearby", label: "sidebar.location" },
  "rail-arrivals": { icon: "rail", label: "rail.title" },
  "saved-lines": { icon: "saved", label: "saved.title" },
  "bus-stops": { icon: "bus", label: "board.busStops" },
  "minibus-stops": { icon: "bus", label: "board.minibusStops" },
};

function NavItem({
  icon,
  label,
  hint,
  expanded,
  active = false,
  disabled = false,
  onClick,
  onFocus,
  onBlur,
}: {
  icon: IconName;
  label: string;
  hint?: string;
  expanded: boolean;
  active?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      onFocus={onFocus}
      onBlur={onBlur}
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
      <span
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${active ? "bg-raised/70" : ""}`}
      >
        <Icon name={icon} />
      </span>
      {expanded && (
        <span className="min-w-0 flex-1">
          <span className="block break-words leading-snug">{label}</span>
          {hint && (
            <span className="mt-0.5 block break-words text-[10px] font-normal leading-snug text-faint">
              {hint}
            </span>
          )}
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
  if (name === "close") {
    return (
      <svg {...common}>
        <path d="m6 6 12 12M18 6 6 18" />
      </svg>
    );
  }
  if (name === "bus") {
    return (
      <svg {...common}>
        <path d="M5 16V6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5V16" />
        <path d="M5 12h14M7.5 16v2m9-2v2M5 16h14" />
        <circle cx="8" cy="14" r=".7" fill="currentColor" />
        <circle cx="16" cy="14" r=".7" fill="currentColor" />
      </svg>
    );
  }
  if (name === "saved") {
    return (
      <svg {...common}>
        <path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z" />
      </svg>
    );
  }
  if (name === "rail") {
    return (
      <svg {...common}>
        <rect x="5" y="3" width="14" height="15" rx="4" />
        <path d="M8 18l-2 3m10-3 2 3M8 8h8M8 13h8" />
        <circle cx="8.5" cy="15.5" r=".6" fill="currentColor" />
        <circle cx="15.5" cy="15.5" r=".6" fill="currentColor" />
      </svg>
    );
  }
  if (name === "top") {
    return (
      <svg {...common}>
        <path d="M12 19V5M6 11l6-6 6 6" />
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
