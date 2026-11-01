import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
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
 */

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

export async function listPins(): Promise<Pin[]> {
  try {
    return await db.pins.orderBy("createdAt").toArray();
  } catch {
    return [];
  }
}

export async function putPin(pin: Pin): Promise<void> {
  await db.pins.put(pin);
}

export async function deletePin(id: string): Promise<void> {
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

  const add = useCallback(
    async (pin: Pin) => {
      await putPin(pin);
      await invalidate();
    },
    [invalidate],
  );

  const remove = useCallback(
    async (id: string) => {
      await deletePin(id);
      await invalidate();
    },
    [invalidate],
  );

  const has = useCallback((id: string) => pins.some((p) => p.id === id), [pins]);

  return { pins, ready: isSuccess, add, remove, has };
}
