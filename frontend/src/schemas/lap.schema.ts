import { z } from "zod";
import { DateTimeSchema } from "@schemas/common.schema";

// Mirrors LapResponse in services/backend/.../schemas/lap_schema.py: one lap of
// GET /runs/{run_id}/laps, in lap order.
export const LapResponseSchema = z.object({
  lap_id: z.number().int(),
  start_time: DateTimeSchema,
  end_time: DateTimeSchema,
  duration_s: z.number(),
});

export const LapListResponseSchema = z.array(LapResponseSchema);

export type LapResponse = z.infer<typeof LapResponseSchema>;

// Mirrors IdealLapResponse: the ruler every lap percent is measured along, one
// point a meter from the start/finish line. The loop closes from the last point
// back to the first.
export const IdealLapResponseSchema = z.object({
  run_id: z.string(),
  length_m: z.number(),
  // [latitude, longitude].
  positions: z.array(z.tuple([z.number(), z.number()])),
  // 0–100, ascending, same length as `positions`.
  lap_percent: z.array(z.number()),
});

export type IdealLapResponse = z.infer<typeof IdealLapResponseSchema>;
