import { isStale, shortVersion } from "@hkbus/core";

export { isStale, shortVersion };

/**
 * Which build is on screen, and whether a newer one has been published.
 *
 * The page is a single HTML file pointing at one hashed bundle, and Cloudflare serves it
 * `no-cache`, so a plain reload always picks up a new build. What does *not* reload is an
 * installed copy — an "Add to Home Screen" app or a tab left open for a day keeps running
 * the JavaScript it started with, and the only clue is that a shipped change never appears.
 *
 * So the running page compares itself against `/version.json`, which the build writes next
 * to the bundle and which is always fetched with `cache: "no-store"`. Same hash means
 * nothing to do; a different one means the reader is looking at an old build and is offered
 * the reload that fixes it.
 */

/** The bundle this page is actually executing, e.g. `/assets/index-8rt2f7Rv.js`. */
export function runningVersion(): string | null {
  if (typeof document === "undefined") return null;
  const script = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]');
  return script?.src ?? null;
}

/** Short identifier of the JavaScript currently on screen, or an explicit dev/unknown label. */
export function runningBuildNumber(): string {
  return shortVersion(runningVersion()) ?? (import.meta.env.DEV ? "dev" : "unknown");
}

/** What the server is serving now. Null when it cannot be read (offline, sandboxed frame). */
export async function publishedVersion(signal?: AbortSignal): Promise<string | null> {
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, {
      cache: "no-store",
      signal,
      headers: { accept: "application/json" },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { version?: string };
    return typeof body.version === "string" ? body.version : null;
  } catch {
    return null;
  }
}

/**
 * Reload onto the new build.
 *
 * Anything the browser put in Cache Storage is dropped first: the bundle's own filename is
 * content-hashed, so a stale copy of it can only be reached through a service-worker cache,
 * and there is no reason to trust one. The IndexedDB directories are left alone — they are
 * keyed by a hash of the data itself, so they cannot go stale.
 */
export async function reloadOntoLatest(): Promise<void> {
  try {
    if (typeof caches !== "undefined") {
      const names = await caches.keys();
      await Promise.all(names.map((name) => caches.delete(name)));
    }
  } catch {
    // Storage blocked: a plain reload is still the right move.
  }
  window.location.reload();
}

