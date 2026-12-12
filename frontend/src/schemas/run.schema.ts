import { z } from "zod";
import { DateTimeSchema } from "@schemas/common.schema";

// Mirrors RunResponse in services/backend/.../schemas/run_schema.py.
export const RunResponseSchema = z.object({
  run_id: z.string(),
  // User-chosen display name, unique ignoring case; null if unnamed.
  name: z.string().nullable(),
  start_time: DateTimeSchema.nullable(),
  end_time: DateTimeSchema.nullable(),
  created_at: DateTimeSchema,
  duration_s: z.number().nullable(),
  // Penelope run.time; null when Penelope is not configured or unreachable.
  run_time: DateTimeSchema.nullable(),
});

export type RunResponse = z.infer<typeof RunResponseSchema>;

// Mirrors RunLapSummaryResponse in services/backend/.../schemas/run_schema.py.
// Before the lap step has run: lap_count 0 and both best-lap fields null.
export const RunLapSummaryResponseSchema = z.object({
  run_id: z.string(),
  lap_count: z.number().int(),
  best_lap_id: z.number().int().nullable(),
  best_lap_time_s: z.number().nullable(),
  // The lap the user picked to build the ideal lap from; null means automatic.
  requested_lap_id: z.number().int().nullable(),
  // The lap the lap progress step last built it from; null if it hasn't run since
  // the run was processed. Differs from requested_lap_id when the pick isn't
  // applied yet, or couldn't be (that lap no longer exists).
  used_lap_id: z.number().int().nullable(),
});

export type RunLapSummaryResponse = z.infer<typeof RunLapSummaryResponseSchema>;

// Mirrors ReferenceLapResponse in services/backend/.../schemas/run_schema.py
// (PUT /runs/{id}/reference-lap).
export const ReferenceLapResponseSchema = z.object({
  run_id: z.string(),
  requested_lap_id: z.number().int().nullable(),
  used_lap_id: z.number().int().nullable(),
});

export type ReferenceLapResponse = z.infer<typeof ReferenceLapResponseSchema>;

// Mirrors RUN_NAME_MAX_LENGTH in services/backend/.../schemas/run_schema.py.
export const RUN_NAME_MAX_LENGTH = 100;

export type RunListFilters = {
  // Only runs with a pipeline job that succeeded with no error.
  processed?: boolean;
};
