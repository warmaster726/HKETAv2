import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useLanguage, useT } from "./i18n.js";
import {
  formatFareNoticeDate,
  readFareNoticeAcknowledged,
  shouldShowFareNotice,
  writeFareNoticeAcknowledged,
} from "./data/fareNotice.js";

/**
 * The fare-adjustment popup.
 *
 * A modal dialog over the board: it appears on load while the notice is
 * unacknowledged and unexpired (see `data/fareNotice.ts`), and any dismissal
 * — the acknowledge button, the close button, or Escape — records the
 * acknowledgement on the device, so it does not return on the next load.
 * The backdrop does not dismiss: the rider is meant to read the notice, and
 * a stray tap should not count as having read it.
 *
 * Like the mobile navigation drawer, it locks the page behind it, moves
 * focus to the acknowledge button on open, traps Tab inside the dialog, and
 * returns focus to whatever had it when the dialog closes.
 */
export function FareAdjustmentNotice({ now = Date.now() }: { now?: number }) {
  const t = useT();
  const { lang } = useLanguage();
  const [acknowledged, setAcknowledged] = useState(readFareNoticeAcknowledged);
  const acknowledgeButtonRef = useRef<HTMLButtonElement>(null);

  const visible = shouldShowFareNotice({ now, acknowledged });

  useEffect(() => {
    if (!visible) return;
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const frame = window.requestAnimationFrame(() => acknowledgeButtonRef.current?.focus());
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        acknowledge();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
    // `acknowledge` is stable in practice (it only writes storage and sets
    // state); the effect re-runs when visibility flips, which is the point.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  function acknowledge() {
    writeFareNoticeAcknowledged();
    setAcknowledged(true);
  }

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

  if (!visible) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div aria-hidden="true" className="absolute inset-0 bg-black/45 backdrop-blur-[2px]" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="fare-notice-title"
        aria-describedby="fare-notice-body"
        onKeyDown={trapTab}
        className="relative w-full max-w-[26rem] rounded-2xl border border-border bg-raised p-6 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id="fare-notice-title" className="text-[17px] font-semibold leading-snug">
            {t("fareNotice.title", { date: formatFareNoticeDate(lang) })}
          </h2>
          <button
            type="button"
            onClick={acknowledge}
            aria-label={t("app.dismiss")}
            className="-mr-1 -mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-muted transition-colors hover:bg-sunken hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
              className="h-5 w-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <p id="fare-notice-body" className="mt-2 text-[14px] leading-relaxed text-muted">
          {t("fareNotice.body", { date: formatFareNoticeDate(lang) })}
        </p>
        <button
          ref={acknowledgeButtonRef}
          type="button"
          onClick={acknowledge}
          className="mt-5 w-full rounded-xl bg-accent px-4 py-2.5 text-[14px] font-semibold text-accent-contrast transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2"
        >
          {t("fareNotice.acknowledge")}
        </button>
      </div>
    </div>
  );
}
