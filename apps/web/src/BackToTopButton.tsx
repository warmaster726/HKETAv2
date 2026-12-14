import { useEffect, useState } from "react";
import { useT } from "./i18n.js";

const SHOW_AFTER_PX = 420;

export function BackToTopButton({
  hidden = false,
  updateNotice = false,
}: {
  hidden?: boolean;
  updateNotice?: boolean;
}) {
  const t = useT();
  const [scrolled, setScrolled] = useState(false);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    const updateVisibility = () => setScrolled(window.scrollY > SHOW_AFTER_PX);
    updateVisibility();
    window.addEventListener("scroll", updateVisibility, { passive: true });
    return () => window.removeEventListener("scroll", updateVisibility);
  }, []);

  const visible = (scrolled || focused) && !hidden;

  return (
    <div
      className="pointer-events-none fixed inset-0 z-30"
      hidden={!visible}
      aria-hidden={!visible}
    >
      <button
        type="button"
        aria-label={t("app.backToTop")}
        title={t("app.backToTop")}
        tabIndex={visible ? 0 : -1}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onClick={() =>
          window.scrollTo({
            top: 0,
            behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
              ? "auto"
              : "smooth",
          })
        }
        className="pointer-events-auto fixed right-3 flex h-10 w-10 items-center justify-center rounded-full border border-border bg-raised/95 text-text shadow-card transition-colors hover:bg-sunken focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent sm:right-5"
        style={{
          bottom: updateNotice
            ? "calc(env(safe-area-inset-bottom, 0px) + 5.25rem)"
            : "calc(env(safe-area-inset-bottom, 0px) + 1rem)",
        }}
      >
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="h-5 w-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 19V5M6 11l6-6 6 6" />
        </svg>
      </button>
    </div>
  );
}
