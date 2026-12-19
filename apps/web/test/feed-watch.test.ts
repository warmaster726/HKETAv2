import { expect, it, vi, afterEach } from "vitest";
import worker from "../../../workers/api/src/index.js";
import { ctbRuntimeShard, runFeedWatch } from "../../../workers/api/src/feedWatch.js";

/**
 * The feed-change trigger as the Worker actually runs it.
 *
 * These pin the promises the schedule makes: one small probe and one routine runtime dispatch
 * per cycle, GTFS evaluation only when the revision warrants it, a failed dispatch retried next
 * cycle, and a scheduled event that never touches the Hong Kong-only request gate. Cloudflare's
 * clock, KV and the GitHub API are stubbed; nothing here reaches the network.
 */

const REVISION_BODY = (date: string) => `DATA_LAST_UPDATED_DATE\n${date}\n`;

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    get: vi.fn(async (key: string) => data.get(key) ?? null),
    put: vi.fn(async (key: string, value: string) => {
      data.set(key, value);
    }),
  };
}

/** Records requests and answers them from a table, so a test can assert on the whole cycle. */
function stubFetch(handlers: {
  revision?: () => Response | Promise<Response>;
  dispatch?: () => Response | Promise<Response>;
}) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      calls.push({ url: href, init });
      if (href.includes("DATA_LAST_UPDATED_DATE.csv")) {
        return handlers.revision ? handlers.revision() : new Response(REVISION_BODY("2026-11-18"));
      }
      if (href.includes("/actions/workflows/")) {
        return handlers.dispatch ? handlers.dispatch() : new Response(null, { status: 204 });
      }
      throw new Error(`unexpected fetch ${href}`);
    }),
  );
  return calls;
}

const BASE_ENV = {
  GITHUB_REPOSITORY: "warmaster726/HKETAv2",
  GITHUB_DISPATCH_TOKEN: "test-token",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

it("dispatches a new revision, then still runs routine runtime when it is unchanged", async () => {
  const store = memoryStore();
  const calls = stubFetch({});
  const now = new Date("2026-12-01T08:17:00Z");

  const first = await runFeedWatch({ ...BASE_ENV, FEED_WATCH: store }, now);
  expect(first.outcome).toBe("first-observation");
  expect(first.dispatch).toBe(true);
  expect(first.revision).toBe("2026-11-18");

  const dispatchCalls = calls.filter((call) => call.url.includes("/actions/workflows/"));
  expect(dispatchCalls).toHaveLength(1);
  expect(dispatchCalls[0]!.url).toBe(
    "https://api.github.com/repos/warmaster726/HKETAv2/actions/workflows/ctb-pattern-monitor.yml/dispatches",
  );
  const body = JSON.parse(String(dispatchCalls[0]!.init?.body));
  expect(body.ref).toBe("main");
  expect(body.inputs).toMatchObject({ trigger: "feed-revision", revision: "2026-11-18" });
  // The token is sent as a bearer credential and never in the URL.
  expect((dispatchCalls[0]!.init?.headers as Record<string, string>).authorization).toBe(
    "Bearer test-token",
  );
  expect(dispatchCalls[0]!.url).not.toContain("test-token");

  const second = await runFeedWatch(
    { ...BASE_ENV, FEED_WATCH: store },
    new Date(now.getTime() + 2 * 3600_000),
  );
  expect(second.outcome).toBe("unchanged");
  expect(second.dispatch).toBe(true);
  expect(second.reason).toContain("Routine runtime shard");
  const dispatches = calls.filter((call) => call.url.includes("/actions/workflows/"));
  expect(dispatches).toHaveLength(2);
  const runtimeOnly = JSON.parse(String(dispatches[1]!.init?.body));
  expect(runtimeOnly.inputs).toMatchObject({
    trigger: "runtime-schedule",
    runtime_shard: "5",
    runtime_shards: "6",
  });
  const state = JSON.parse(store.data.get("td-headway-revision")!);
  expect(state.lastEvaluatedRevision).toBe("2026-11-18");
  expect(state.lastDispatchedAt).toBe(now.toISOString());
});

it("marks a GTFS evaluation dispatch when the revision advances", async () => {
  const store = memoryStore();
  let revision = "2026-11-18";
  const calls = stubFetch({ revision: () => new Response(REVISION_BODY(revision)) });
  const start = new Date("2026-12-01T08:17:00Z");

  await runFeedWatch({ ...BASE_ENV, FEED_WATCH: store }, start);
  revision = "2026-11-19";
  const cycle = await runFeedWatch(
    { ...BASE_ENV, FEED_WATCH: store },
    new Date(start.getTime() + 2 * 3600_000),
  );

  expect(cycle.outcome).toBe("changed");
  expect(cycle.dispatch).toBe(true);
  expect(cycle.previous).toBe("2026-11-18");
  expect(calls.filter((call) => call.url.includes("/actions/workflows/"))).toHaveLength(2);
  expect(JSON.parse(store.data.get("td-headway-revision")!).lastEvaluatedRevision).toBe(
    "2026-11-19",
  );
});

it("does not park the baseline when GitHub refuses the dispatch", async () => {
  const store = memoryStore();
  stubFetch({ dispatch: () => new Response('{"message":"Bad credentials"}', { status: 401 }) });

  const result = await runFeedWatch(
    { ...BASE_ENV, FEED_WATCH: store },
    new Date("2026-12-01T08:17:00Z"),
  );
  expect(result.dispatch).toBe(false);
  expect(result.reason).toContain("401");

  const state = JSON.parse(store.data.get("td-headway-revision")!);
  // No baseline advance: the next cycle tries again instead of waiting for another feed move.
  expect(state.lastEvaluatedRevision).toBeNull();
  expect(state.lastProbe.outcome).toBe("first-observation");
});

it("treats an unreadable marker as unknown, changes no baseline, and still runs runtime", async () => {
  const store = memoryStore({
    "td-headway-revision": JSON.stringify({
      lastEvaluatedRevision: "2026-11-18",
      lastDispatchedAt: "2026-12-01T06:17:00.000Z",
      lastProbe: null,
    }),
  });
  stubFetch({ revision: () => new Response("<html>503</html>", { status: 503 }) });

  const result = await runFeedWatch(
    { ...BASE_ENV, FEED_WATCH: store },
    new Date("2026-12-01T08:17:00Z"),
  );
  expect(result.outcome).toBe("unreadable");
  expect(result.dispatch).toBe(true);
  expect(result.revision).toBeNull();
  expect(result.reason).toContain("only the GTFS evaluation is gated");
  // The stored baseline survives, so the next real move is still detected.
  expect(JSON.parse(store.data.get("td-headway-revision")!).lastEvaluatedRevision).toBe(
    "2026-11-18",
  );
});

it("keeps the GTFS baseline for an older revision but still dispatches routine runtime", async () => {
  const store = memoryStore({
    "td-headway-revision": JSON.stringify({
      lastEvaluatedRevision: "2026-11-19",
      lastDispatchedAt: "2026-11-30T08:17:00.000Z",
      lastProbe: null,
    }),
  });
  stubFetch({ revision: () => new Response(REVISION_BODY("2026-11-18")) });

  const result = await runFeedWatch(
    { ...BASE_ENV, FEED_WATCH: store },
    new Date("2026-12-01T08:17:00Z"),
  );
  expect(result.outcome).toBe("older-revision");
  expect(result.dispatch).toBe(true);
  expect(result.reason).toContain("Routine runtime shard");
  expect(JSON.parse(store.data.get("td-headway-revision")!).lastEvaluatedRevision).toBe(
    "2026-11-19",
  );
});

it("refuses to dispatch without configuration, and says which piece is missing", async () => {
  const calls = stubFetch({});
  const noRepo = await runFeedWatch(
    { FEED_WATCH: memoryStore(), GITHUB_DISPATCH_TOKEN: "test-token" },
    new Date(),
  );
  expect(noRepo.dispatch).toBe(false);
  expect(noRepo.reason).toContain("GITHUB_REPOSITORY");
  expect(calls.filter((call) => call.url.includes("/actions/workflows/"))).toHaveLength(0);

  const noToken = await runFeedWatch(
    { FEED_WATCH: memoryStore(), GITHUB_REPOSITORY: "o/r" },
    new Date(),
  );
  expect(noToken.dispatch).toBe(false);
  expect(noToken.reason).toContain("GITHUB_DISPATCH_TOKEN");
});

it("dispatches on every scheduled cycle without KV and leaves revision gating to Actions", async () => {
  // KV is optional: the durable evaluation baseline lives in the workflow's Actions cache.
  // Without KV the Worker dispatches each odd-hour cycle; the workflow always scans runtime and
  // skips only the expensive GTFS refresh/tests when the cached revision is unchanged.
  const calls = stubFetch({});
  const start = new Date("2026-12-01T09:00:00Z");
  const result = await runFeedWatch({ ...BASE_ENV, FEED_WATCH: undefined }, start);
  expect(result.dispatch).toBe(true);
  expect(result.outcome).toBe("scheduled");
  expect(result.revision).toBe("2026-11-18");
  expect(result.reason).toContain("FEED_WATCH");
  expect(result.reason).toContain("cached revision gate");

  const next = await runFeedWatch(
    { ...BASE_ENV, FEED_WATCH: undefined },
    new Date(start.getTime() + 2 * 3600_000),
  );
  expect(next.dispatch).toBe(true);
  expect(next.outcome).toBe("scheduled");
  const dispatches = calls.filter((call) => call.url.includes("/actions/workflows/"));
  expect(dispatches).toHaveLength(2);
  expect(
    dispatches.map((call) => JSON.parse(String(call.init?.body)).inputs.runtime_shard),
  ).toEqual(["4", "5"]);
});

it("rotates six runtime shards across the odd-hour routine", () => {
  const hours = [1, 3, 5, 7, 9, 11, 13];
  expect(
    hours.map((hour) =>
      ctbRuntimeShard(new Date(`2026-12-01T${String(hour).padStart(2, "0")}:00:00Z`)),
    ),
  ).toEqual([0, 1, 2, 3, 4, 5, 0]);
  expect(() => ctbRuntimeShard(new Date("invalid"))).toThrow(/valid Date/);
  expect(() => ctbRuntimeShard(new Date(), 0)).toThrow(/positive integer/);
});

it("still dispatches when the Worker probe is unreadable so the workflow can re-probe", async () => {
  const calls = stubFetch({ revision: () => new Response("<html>503</html>", { status: 503 }) });
  const result = await runFeedWatch({ ...BASE_ENV, FEED_WATCH: undefined }, new Date());
  expect(result.dispatch).toBe(true);
  expect(result.outcome).toBe("scheduled");
  expect(result.revision).toBeNull();
  expect(result.reason).toContain("HTTP 503");
  expect(calls.filter((call) => call.url.includes("/actions/workflows/"))).toHaveLength(1);
});

it("a scheduled event dispatches without KV and never reaches the Hong Kong-only request gate", async () => {
  stubFetch({});
  const scheduled: string[] = [];
  const log = vi.spyOn(console, "log").mockImplementation((message) => {
    scheduled.push(String(message));
  });
  const warn = vi.spyOn(console, "warn").mockImplementation((message) => {
    scheduled.push(String(message));
  });
  try {
    // No `cf.country`: a scheduled event has no visitor. If the handler touched the request
    // gate it would have nothing to read a country from, so this also proves it does not.
    await worker.scheduled(
      {
        cron: "0 * * * *",
        scheduledTime: Date.parse("2026-12-01T09:00:00Z"),
        noRetry: () => {},
      } as ScheduledController,
      { ...BASE_ENV, ASSETS: undefined } as never,
      { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext,
    );
  } finally {
    log.mockRestore();
    warn.mockRestore();
  }
  expect(scheduled).toHaveLength(1);
  expect(scheduled[0]).toContain('cron="0 * * * *"');
  expect(scheduled[0]).toContain("outcome=scheduled");
  expect(scheduled[0]).toContain("dispatch=true");
});
