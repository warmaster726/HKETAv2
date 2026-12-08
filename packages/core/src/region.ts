import type { Lang } from "./i18n.js";

/**
 * Who may use the app, decided from the visitor's network location.
 *
 * The input is Cloudflare's country code for the connecting IP — the same value as the
 * `CF-IPCountry` header, derived from IPinfo's data. It is a statement about where the traffic
 * entered the internet, never about where the person is standing: a Hong Kong resident on a
 * VPN, a roaming SIM or a company proxy looks exactly like a visitor in another country, and
 * that is a deliberate, accepted cost of this rule.
 *
 * Two pseudo-codes are treated as "we do not know", not as countries:
 *   `T1`  a Tor exit — the location is deliberately unlinkable
 *   `XX`  no location at all (broken network, missing data, an unsupported middlebox)
 * and an absent code is the same case. The app fails closed on all three.
 */

/** The only country whose network may use the app. One entry, on purpose. */
export const REGION_ALLOWLIST = ["HK"] as const;

export interface RegionDecision {
  /** Whether the request may proceed. */
  allowed: boolean;
  /** The code the decision was made on, normalised. `XX` when nothing was known. */
  country: string;
  /** Why — so a log line or an error page can say more than "no". */
  reason: "allowed" | "outside" | "unknown";
}

/**
 * Decide a request from its country code.
 *
 * Codes are compared case-insensitively: the platform sends upper case, a proxy in front of a
 * test run may not, and a lower-case `hk` is still Hong Kong.
 */
export function regionDecision(
  country: string | null | undefined,
  allowlist: readonly string[] = REGION_ALLOWLIST,
): RegionDecision {
  const code = (country ?? "").trim().toUpperCase();
  if (code === "" || code === "XX" || code === "T1") {
    return { allowed: false, country: "XX", reason: "unknown" };
  }
  const allowed = allowlist.some((entry) => entry.toUpperCase() === code);
  return { allowed, country: code, reason: allowed ? "allowed" : "outside" };
}

/** A country name for a code, for the page a blocked visitor sees. Never throws. */
export function countryName(country: string, lang: Lang = "en"): string {
  if (country === "XX") return lang === "tc" ? "未知地區" : "an unknown location";
  try {
    const name = new Intl.DisplayNames([lang === "tc" ? "zh-Hant-HK" : "en"], {
      type: "region",
    }).of(country);
    if (name) return name;
  } catch {
    // `Intl.DisplayNames` missing or the code unrecognised: the code alone still means something.
  }
  return country;
}
