/**
 * The network layer's resilience contract.
 *
 * A feed request must have a deadline, identical concurrent requests must share one
 * fetch, one caller cancelling must not cancel another's answer, and retry classification
 * must separate transient faults from answers that will not change. These are the
 * behaviours a rider on a flaky mobile network actually experiences.
 */
import { afterEach, expect, it, vi } from "vitest";
import {
  DataLoadError,
  UpstreamError,
  getJson,
  getStaticJson,
  isRetryableError,
} from "../src/api.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** A fetch that never answers on its own; it rejects only when its signal aborts. */
function hangingFetch() {
  return vi.fn(
    (_url: unknown, init?: { signal?: AbortSignal }) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("The operation was aborted.", "AbortError")),
        );
      }),
  );
}

it("coalesces identical concurrent requests into one fetch", async () => {
  const fetchSpy = vi.fn(
    async () =>
      new Response(JSON.stringify({ data: [1] }), {
        headers: { "content-type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", fetchSpy);
  const url = "https://data.etabus.gov.hk/v1/transport/kmb/stop-eta/001145";
  const [a, b] = await Promise.all([getJson(url), getJson(url)]);
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  expect(a).toEqual({ data: [1] });
  expect(b).toEqual({ data: [1] });

  // Once settled, a later request is a fresh fetch — coalescing is in-flight only.
  await getJson(url);
  expect(fetchSpy).toHaveBeenCalledTimes(2);
});

it("one caller aborting does not cancel the answer another caller still wants", async () => {
  let resolveFetch!: (value: Response) => void;
  const fetchSpy = vi.fn(
    () =>
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      }),
  );
  vi.stubGlobal("fetch", fetchSpy);

  const controller = new AbortController();
  const url = "https://data.etabus.gov.hk/v1/transport/kmb/stop-eta/001146";
  const leaving = getJson(url, controller.signal);
  const staying = getJson(url);
  const leavingOutcome = leaving.catch((err: unknown) => err);

  controller.abort();
  const outcome = await leavingOutcome;
  expect(outcome).toBeInstanceOf(DOMException);
  expect((outcome as DOMException).name).toBe("AbortError");

  resolveFetch(
    new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json" } }),
  );
  await expect(staying).resolves.toEqual({ ok: true });
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});

it("a feed request that never answers times out as a retryable 408", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", hangingFetch());
  const promise = getJson("https://data.etabus.gov.hk/v1/transport/kmb/stop-eta/001147");
  const outcome = expect(promise).rejects.toMatchObject({ name: "UpstreamError", status: 408 });
  await vi.advanceTimersByTimeAsync(12_000);
  await outcome;
});

it("a static directory read times out with the temporary-unavailability card", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", hangingFetch());
  const promise = getStaticJson("/data/stops.index.json");
  const outcome = promise.catch((err: unknown) => err);
  await vi.advanceTimersByTimeAsync(30_000);
  const err = await outcome;
  expect(err).toBeInstanceOf(DataLoadError);
  expect((err as DataLoadError).key).toBe("error.http");
});

it("a caller cancelling a directory read is not turned into a load error", async () => {
  vi.stubGlobal("fetch", hangingFetch());
  const controller = new AbortController();
  const promise = getStaticJson("/data/stops.index.json", controller.signal);
  const outcome = promise.catch((err: unknown) => err);
  controller.abort();
  const err = await outcome;
  expect(err).not.toBeInstanceOf(DataLoadError);
  expect((err as DOMException).name).toBe("AbortError");
});

it("classifies which failures are worth retrying", () => {
  const url = "https://data.etabus.gov.hk/x";
  expect(isRetryableError(new UpstreamError(500, url))).toBe(true);
  expect(isRetryableError(new UpstreamError(502, url))).toBe(true);
  expect(isRetryableError(new UpstreamError(429, url))).toBe(true);
  expect(isRetryableError(new UpstreamError(408, url))).toBe(true);
  expect(isRetryableError(new UpstreamError(404, url))).toBe(false);
  expect(isRetryableError(new UpstreamError(451, url))).toBe(false);
  expect(isRetryableError(new TypeError("Failed to fetch"))).toBe(true);
  expect(isRetryableError(new DataLoadError("m", "d"))).toBe(false);
  expect(isRetryableError(new DOMException("aborted", "AbortError"))).toBe(false);
  expect(isRetryableError(new Error("schema mismatch"))).toBe(false);
  expect(isRetryableError("string fault")).toBe(false);
});

it("reports a non-ok feed answer as an UpstreamError with its status", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("gone", { status: 404 })),
  );
  await expect(getJson("https://data.etabus.gov.hk/v1/missing")).rejects.toMatchObject({
    name: "UpstreamError",
    status: 404,
  });
});
