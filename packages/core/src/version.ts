/**
 * Build identity, the parts that are pure.
 *
 * The running page and the server both identify a build by the file name of the JavaScript
 * bundle — `index-8rt2f7Rv.js` — because that name is a hash of the code. Comparing the two
 * is how an installed copy of the app, or a tab left open for a day, finds out that a newer
 * build has been published and offers the reload that fixes it.
 */

/** True when the page is running something older than what the server publishes. */
export function isStale(running: string | null, published: string | null): boolean {
  if (!running || !published) return false;
  const name = (value: string) => value.split("?")[0]!.split("/").pop() ?? value;
  return name(running) !== name(published);
}

/** "/assets/index-8rt2f7Rv.js" → "8rt2f7Rv", for a footer nobody has to parse. */
export function shortVersion(version: string | null): string | null {
  if (!version) return null;
  const file = version.split("?")[0]!.split("/").pop()!;
  const match = /^index-([A-Za-z0-9_-]+)\.js$/.exec(file);
  return match?.[1] ?? null;
}
