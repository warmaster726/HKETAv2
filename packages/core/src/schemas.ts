/**
 * Zod schemas for every upstream payload we consume.
 *
 * These exist because the official feeds are inconsistent in ways that WILL bite:
 *   - KMB sends `service_type: 1` (number) in ETA but `"1"` (string) in route-stop.
 *   - KMB/CTB send lat/long as strings.
 *   - GMB nests coordinates under `coordinates.wgs84`, and also ships `hk80`
 *     (a projected grid, NOT lat/lng — using it puts your pins in the sea).
 *   - Every feed returns `null` for predictions it doesn't have.
 * So: coerce defensively, then never touch a raw payload anywhere else.
 */
import { z } from "zod";

const localized = {
  name_en: z.string().nullish(),
  name_tc: z.string().nullish(),
  name_sc: z.string().nullish(),
};

const coordinate = z.coerce.number();

/* ------------------------------------------------------------------ KMB / LWB */

export const kmbEnvelope = z
  .object({
    type: z.string(),
    version: z.string(),
    generated_timestamp: z.string(),
  })
  .passthrough();

export const kmbStopList = kmbEnvelope.extend({
  data: z.array(
    z
      .object({
        stop: z.string(),
        lat: coordinate,
        long: coordinate,
        ...localized,
      })
      .passthrough(),
  ),
});

export const kmbStopEta = kmbEnvelope.extend({
  data: z.array(
    z
      .object({
        co: z.enum(["KMB", "LWB"]),
        route: z.string(),
        dir: z.enum(["O", "I"]),
        service_type: z.coerce.number(),
        seq: z.coerce.number().nullish(),
        eta_seq: z.coerce.number().nullish(),
        eta: z.string().nullish(),
        data_timestamp: z.string().nullish(),
        dest_en: z.string().nullish(),
        dest_tc: z.string().nullish(),
        dest_sc: z.string().nullish(),
        rmk_en: z.string().nullish(),
        rmk_tc: z.string().nullish(),
        rmk_sc: z.string().nullish(),
      })
      .passthrough(),
  ),
});

export const kmbRouteStop = kmbEnvelope.extend({
  data: z.array(
    z
      .object({
        route: z.string(),
        bound: z.enum(["O", "I"]),
        service_type: z.coerce.number(),
        seq: z.coerce.number(),
        stop: z.string(),
      })
      .passthrough(),
  ),
});

/* -------------------------------------------------------------------- Citybus */

export const ctbStop = kmbEnvelope.extend({
  data: z
    .object({
      stop: z.string(),
      lat: coordinate,
      long: coordinate,
      ...localized,
    })
    .passthrough(),
});

export const ctbStopEta = kmbEnvelope.extend({
  data: z.array(
    z
      .object({
        co: z.enum(["CTB"]),
        route: z.string(),
        dir: z.enum(["O", "I"]),
        seq: z.coerce.number().nullish(),
        eta_seq: z.coerce.number().nullish(),
        eta: z.string().nullish(),
        data_timestamp: z.string().nullish(),
        dest_en: z.string().nullish(),
        dest_tc: z.string().nullish(),
        dest_sc: z.string().nullish(),
        rmk_en: z.string().nullish(),
        rmk_tc: z.string().nullish(),
        rmk_sc: z.string().nullish(),
      })
      .passthrough(),
  ),
});

export const ctbRouteStop = kmbEnvelope.extend({
  data: z.array(
    z
      .object({
        co: z.enum(["CTB"]),
        route: z.string(),
        dir: z.enum(["O", "I"]),
        seq: z.coerce.number(),
        stop: z.string(),
      })
      .passthrough(),
  ),
});

/* ---------------------------------------------------------------- Green minibus */

export const gmbStopEta = kmbEnvelope.extend({
  data: z.array(
    z
      .object({
        route_id: z.coerce.number(),
        route_seq: z.coerce.number(),
        stop_seq: z.coerce.number().nullish(),
        /** false = service suspended / not operating right now. */
        enabled: z.boolean().nullish(),
        eta: z
          .array(
            z
              .object({
                eta_seq: z.coerce.number(),
                diff: z.coerce.number().nullish(),
                timestamp: z.string().nullish(),
                remarks_en: z.string().nullish(),
                remarks_tc: z.string().nullish(),
                remarks_sc: z.string().nullish(),
              })
              .passthrough(),
          )
          .nullish(),
      })
      .passthrough(),
  ),
});

export const gmbRouteStop = kmbEnvelope.extend({
  data: z
    .object({
      route_stops: z.array(
        z
          .object({
            stop_seq: z.coerce.number(),
            stop_id: z.union([z.string(), z.number()]).transform(String),
            ...localized,
          })
          .passthrough(),
      ),
    })
    .passthrough(),
});

export const gmbStop = kmbEnvelope.extend({
  data: z
    .object({
      coordinates: z
        .object({
          wgs84: z
            .object({
              latitude: coordinate,
              longitude: coordinate,
            })
            .passthrough(),
          hk80: z.unknown().optional(),
        })
        .passthrough(),
      enabled: z.boolean().nullish(),
    })
    .passthrough(),
});

export type KmbStopEtaPayload = z.infer<typeof kmbStopEta>;
export type CtbStopEtaPayload = z.infer<typeof ctbStopEta>;
export type GmbStopEtaPayload = z.infer<typeof gmbStopEta>;
