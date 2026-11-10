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

const kmbEnvelope = z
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

/** Empty numeric flags mean unknown, not zero/GPS-present. Keep numeric-string support. */
const nlbFlag = z.preprocess(
  value => typeof value === "string" && !value.trim() ? null : value,
  z.coerce.number().nullish(),
);

/**
 * NLB's real-time feed, which is the batch service's envelope in front of NLB's own rows.
 *
 * `dir` and `seq` exist here and are always null — NLB publishes neither — and the extra
 * fields the batch service adds (`noGPS`, `departed`, `routeVariantName`) are the ones that
 * matter: `departed` means left the FIRST stop, not this stop. Together with `noGPS` it
 * distinguishes scheduled trips from in-service predictions. Empty `eta` means no prediction.
 */
export const nlbStopEta = kmbEnvelope.extend({
  data: z.array(
    z
      .object({
        co: z.enum(["NLB"]),
        route: z.string(),
        dir: z.enum(["O", "I"]).nullish(),
        seq: z.coerce.number().nullish(),
        eta_seq: z.coerce.number().nullish(),
        stop: z.string().nullish(),
        eta: z.string().nullish(),
        dest: z.string().nullish(),
        rmk: z.string().nullish(),
        routeVariantName: z.string().nullish(),
        departed: nlbFlag,
        noGPS: nlbFlag,
        wheelChair: z.coerce.number().nullish(),
        data_timestamp: z.string().nullish(),
      })
      .passthrough(),
  ),
});

/** NLB's native route-ID-scoped ETA response. Missing array is a failure, not an empty feed. */
export const nlbNativeEta = z.object({
  estimatedArrivals: z.array(z.object({
    estimatedArrivalTime: z.string().nullish(),
    routeVariantName: z.string().nullish(),
    departed: nlbFlag,
    noGPS: nlbFlag,
    generateTime: z.string().nullish(),
  }).passthrough()),
  message: z.string().nullish(),
});

/** The stop list of one NLB journey, carrying the boarding fare at each stop. */
export const nlbRouteStops = z.object({
  stops: z.array(
    z
      .object({
        stopId: z.coerce.number(),
        stopName_e: z.string(),
        stopName_c: z.string().nullish(),
        stopName_s: z.string().nullish(),
        stopLocation_e: z.string().nullish(),
        latitude: z.coerce.number(),
        longitude: z.coerce.number(),
        fare: z.coerce.number().nullish(),
        fareHoliday: z.coerce.number().nullish(),
        someDepartureObserveOnly: z.coerce.number().nullish(),
      })
      .passthrough(),
  ),
});

/** NLB's route list: one row per published journey, not per number. */
export const nlbRoutes = z.object({
  routes: z.array(
    z
      .object({
        routeId: z.coerce.number(),
        routeNo: z.string(),
        routeName_e: z.string(),
        routeName_c: z.string().nullish(),
        routeName_s: z.string().nullish(),
        overnightRoute: z.coerce.number().nullish(),
        specialRoute: z.coerce.number().nullish(),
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

