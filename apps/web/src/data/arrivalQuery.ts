import type { QueryClient, QueryKey } from "@tanstack/react-query";

/** Reachable predictions plus failed feeds: retry, without discarding the reachable data. */
export class PartialArrivalError<T> extends Error {
  constructor(readonly data: T, readonly failures: readonly string[]) {
    super("Some arrival requests failed");
    this.name = "PartialArrivalError";
  }
}

/** Use the query's existing retry/poll lifecycle; never add a second request loop. */
export function arrivalQueryFn<T>(client: QueryClient, key: QueryKey, load: (signal: AbortSignal) => Promise<T>) {
  return async ({signal}: {signal: AbortSignal}): Promise<T> => {
    try {
      const data = await load(signal);
      signal.throwIfAborted();
      return data;
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof PartialArrivalError) client.setQueryData<T>(key, error.data);
      throw error;
    }
  };
}
