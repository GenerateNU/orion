import { z } from "zod";
import { DateTimeSchema, EpochTimesSchema } from "@schemas/common.schema";

// Why a response has no positions: MissingReason in state_schema.py.
export const MissingReasonSchema = z.enum([
  "pipeline_running",
  "pipeline_failed",
  "not_processed",
  "no_gps",
  "gps_no_fix",
  "car_not_moving",
  "gps_dropouts",
  "outside_window",
]);

export type MissingReason = z.infer<typeof MissingReasonSchema>;

// Mirrors StateDataResponse in services/backend/.../schemas/state_schema.py.
export const StateDataResponseSchema = z.object({
  run_id: z.string(),
  start: DateTimeSchema,
  end: DateTimeSchema,
  // Epoch ms, ascending (parsed from the ISO strings the route sends).
  time: EpochTimesSchema,
  // [latitude, longitude], same length as `time`.
  positions: z.array(z.tuple([z.number(), z.number()])),
  // How far around the run's ideal lap each position is (0-100), same length as
  // `time`; null off track, or when the pipeline hasn't computed lap percents.
  lap_percent: z.array(z.number().nullable()).default([]),
  // Why `positions` is empty; null when it isn't. 
  missing_reason: MissingReasonSchema.nullish().transform((reason) => reason ?? null),
  // Seconds between start and end with no GPS coordinate for over 2 s. 
  gps_no_fix_s: z.number().default(0),
});

export type StateDataResponse = z.infer<typeof StateDataResponseSchema>;

export type StateDataQuery = {
  start: string;
  end: string;
};
