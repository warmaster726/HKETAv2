import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  appendPin,
  movePin,
  orderPins,
  pinKey,
  type LocalizedNames,
  type Pin,
  type ServiceRef,
  type StopInfo,
} from "@hkbus/core";
import { db } from "../api.js";

/**
 * Pins are (service x stop x direction) — the primary UX unit of the app.
 *
 * They are stored with a snapshot of the stop name and destination so the board
 * renders instantly on launch and still reads correctly if a feed is down. Saved
 * pins are what make the app useful without permission to track your location,
 * which is also the only model that works for a desktop widget.
 *
 * The order they are listed in is the rider's own (`order`), not the order they were saved in:
 * a board that can only grow downwards puts the line checked every morning wherever it happened
 * to be saved first. `createdAt` remains the order for pins saved before that existed.
 */

export type { Pin };

export function makePin(
  service: ServiceRef,
  stop: StopInfo,
  destination: LocalizedNames | null,
): Pin {
  return {
    id: pinKey(service, stop),
    service,
    stop: { operator: stop.operator, stopId: stop.stopId },
    stopName: stop.name,
    destination,
    createdAt: new Date().toISOString(),
  };
}

async function listPins(): Promise<Pin[]> {
  try {
    return orderPins(await db.pins.toArray());
  } catch {
    return [];
  }
}

/** Write a whole board in one transaction: a move renumbers every row, so it is not one write. */
async function putPins(pins: readonly Pin[]): Promise<void> {
  await db.transaction("rw", db.pins, async () => {
    for (const pin of pins) await db.pins.put(pin);
  });
}

async function deletePin(id: string): Promise<void> {
  await db.pins.delete(id);
}

export function usePins() {
  const queryClient = useQueryClient();
  const { data: pins = [], isSuccess } = useQuery({
    queryKey: ["pins"],
    queryFn: listPins,
    staleTime: Infinity,
  });

  const invalidate = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ["pins"] }),
    [queryClient],
  );

  /** What the board currently shows, as the database has it — the base for an edit. */
  const current = useCallback(
    () => orderPins(queryClient.getQueryData<Pin[]>(["pins"]) ?? []),
    [queryClient],
  );

  /** Show the board as it will be, then write it: the drag must never wait on IndexedDB. */
  const commit = useCallback(
    async (next: Pin[]) => {
      queryClient.setQueryData(["pins"], next);
      await putPins(next);
      await invalidate();
    },
    [invalidate, queryClient],
  );

  const add = useCallback(
    async (pin: Pin) => {
      await commit(appendPin(current(), pin));
    },
    [commit, current],
  );

  const remove = useCallback(
    async (id: string) => {
      await deletePin(id);
      // The gap a removal leaves is closed here: the remaining rows keep the order they were
      // in, and the numbers stay 0..n-1 like every other write in this file.
      await commit(
        current()
          .filter((pin) => pin.id !== id)
          .map((row, index) => ({ ...row, order: index })),
      );
    },
    [commit, current],
  );

  /**
   * Put a saved line at position `toIndex` on the board.
   *
   * Every row is renumbered and written, so the stored order is the visible order — no
   * fractional positions to drift, and a legacy board (rows with no `order` at all) becomes
   * numbered the first time anything is moved.
   */
  const move = useCallback(
    async (id: string, toIndex: number) => {
      const before = current();
      const from = before.findIndex((pin) => pin.id === id);
      const to = Math.max(0, Math.min(before.length - 1, Math.trunc(toIndex)));
      // Dropping a row where it already is should not write anything.
      if (from === -1 || to === from) return;
      await commit(movePin(before, id, toIndex));
    },
    [commit, current],
  );

  const has = useCallback((id: string) => pins.some((p) => p.id === id), [pins]);

  return { pins, ready: isSuccess, add, remove, move, has };
}
