/**
 * Injected by Vite (`define`): a hash of `data/stops.index.json` as it stood at build
 * time. Used as the `?v=` cache key so a rebuilt index is always a new URL.
 */
declare const __INDEX_TAG__: string;
/** Content hash of data/routes.index.json — busts the catalogue cache on rebuild. */
declare const __ROUTES_TAG__: string;
/** Content hash of data/rail-stations.index.json — busts the rail index cache on rebuild. */
declare const __RAIL_TAG__: string;
/** Hash of all default reference-data datasets bundled with this client. */
declare const __REFERENCE_TAG__: string;
/** Full byte hashes for each bundled dataset, used to reuse unchanged static fallback objects. */
declare const __REFERENCE_DATASET_HASHES__: {
  stops: string;
  routes: string;
  rail: string;
  relationships: string;
  holidays: string;
};
/** Base URL of the running copy's source repository, for the AGPL-3.0 source offer. */
declare const __SOURCE_REPO_URL__: string;
