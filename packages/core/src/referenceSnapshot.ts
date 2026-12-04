/** Dataset order is part of the manifest revision protocol; change it only with a client contract. */
export const REFERENCE_DATASET_NAMES = [
  "stops",
  "routes",
  "rail",
  "relationships",
  "holidays",
] as const;

export type ReferenceDatasetName = (typeof REFERENCE_DATASET_NAMES)[number];

/** Schemas and byte limits supported by this client contract; update with a reviewed code release. */
export const REFERENCE_SCHEMA_VERSIONS: Record<ReferenceDatasetName, number> = {
  stops: 6,
  routes: 2,
  rail: 1,
  relationships: 1,
  holidays: 1,
};

export const MAX_REFERENCE_DATASET_BYTES: Record<ReferenceDatasetName, number> = {
  // Workers KV accepts values up to 25 MiB; keep a little headroom for provider-side limits.
  stops: 24 * 1024 * 1024,
  routes: 24 * 1024 * 1024,
  rail: 2 * 1024 * 1024,
  relationships: 4 * 1024 * 1024,
  holidays: 256 * 1024,
};
export const MAX_REFERENCE_MANIFEST_BYTES = 64 * 1024;
export const MAX_REFERENCE_SNAPSHOT_BYTES = 64 * 1024 * 1024;

/**
 * Stable material hashed to derive a release revision from each exact dataset byte stream.
 * The client, builder, and Vite tagger share this function so a bundle can recognize its own
 * default snapshot without re-downloading the same multi-megabyte catalogue from Workers KV.
 */
export function referenceRevisionMaterial(hashes: Record<ReferenceDatasetName, string>): string {
  return `${REFERENCE_DATASET_NAMES.map((name) => `${name}:${hashes[name]}`).join("\n")}\n`;
}
