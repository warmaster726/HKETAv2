import { rootCertificates } from "node:tls";
import { Agent, fetch as undiciFetch } from "undici";

/** The subset of fetch used by the raw-source builder. */
export type RawSourceFetch = (
  sourceUrl: string,
  init: { signal: AbortSignal; headers: Record<string, string> },
) => Promise<Response>;

const additionalCaFetches = new Map<string, RawSourceFetch>();

/**
 * Fetch with additional CA certificates appended to Node's normal trust roots.
 *
 * This is for upstreams that omit a required intermediate certificate from their
 * TLS handshake. It never disables certificate, hostname, or expiry validation;
 * callers should scope the extra trust to the affected source only.
 */
export function createAdditionalCaFetch(
  additionalCaCertificates: readonly string[],
): RawSourceFetch {
  const key = additionalCaCertificates.join("\u0000");
  const cached = additionalCaFetches.get(key);
  if (cached) return cached;

  const dispatcher = new Agent({
    connect: { ca: [...rootCertificates, ...additionalCaCertificates] },
  });
  const fetchWithAdditionalCa: RawSourceFetch = async (sourceUrl, init) => {
    const response = await undiciFetch(sourceUrl, {
      headers: init.headers,
      signal: init.signal,
      dispatcher,
    });
    return response as unknown as Response;
  };
  additionalCaFetches.set(key, fetchWithAdditionalCa);
  return fetchWithAdditionalCa;
}
