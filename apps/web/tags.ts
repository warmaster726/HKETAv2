import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * The build tags of the generated stop, route and rail data files.
 *
 * `data/stops.index.json` keeps a stable file name but its bytes change whenever the index is
 * rebuilt, and Cloudflare serves assets with `max-age=86400`. A browser — or an edge node — that
 * fetched the file before a rebuild would keep handing back the old copy for a day, which is how
 * a v2 payload once outlived the v3 build. Hashing the bytes changes the URL if and only if the
 * data changed.
 *
 * Each asset gets its own tag: rebuilding one index must not make every client re-download
 * unrelated data files.
 *
 * It lives here, outside `src/`, because it reads the filesystem: only the build configs may
 * import it. **Both** of them do — `vite.config.ts`, which compiles the tags into the app, and
 * `vitest.config.ts`, which has to define the same globals so that a test can import the data
 * modules (`src/data/stopIndex.ts` reads `__ROUTES_TAG__` at module scope). One implementation,
 * so a test can never be checking a different catalogue than the app ships.
 */
const DATA_FILE = fileURLToPath(new URL("../../data/stops.index.json", import.meta.url));
const ROUTES_FILE = fileURLToPath(new URL("../../data/routes.index.json", import.meta.url));
const RAIL_FILE = fileURLToPath(new URL("../../data/rail-stations.index.json", import.meta.url));

const hashOf = (file: string) => {
  try {
    return createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 12);
  } catch {
    return "missing";
  }
};

export const INDEX_TAG = hashOf(DATA_FILE);
export const ROUTES_TAG = hashOf(ROUTES_FILE);
export const RAIL_TAG = hashOf(RAIL_FILE);
