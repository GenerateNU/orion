import { z } from "zod";
import { DateTimeSchema } from "@schemas/common.schema";

// Mirrors RunLapsResponse in services/backend/.../schemas/run_schema.py (GET
// /runs/{id}/laps): one row per lap with its time bounds. Which other per-lap
// metrics to compute is still open (docs/ARCHITECTURE.md).
export const LapMetricsSchema = z.object({
  lap_id: z.number().int(),
  start_time: DateTimeSchema,
  end_time: DateTimeSchema,
});

export const MetricsResponseSchema = z.object({
  run_id: z.string(),
  laps: z.array(LapMetricsSchema),
});

export type LapMetrics = z.infer<typeof LapMetricsSchema>;
export type MetricsResponse = z.infer<typeof MetricsResponseSchema>;
