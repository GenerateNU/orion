import { z } from "zod";

// Mirrors IdealLapResponse in services/backend/.../schemas/ideal_lap_schema.py: the
// line every lap percent is measured along, a closed loop from the start/finish line.
export const IdealLapResponseSchema = z.object({
  run_id: z.string(),
  length_m: z.number(),
  // [latitude, longitude], one every meter round the loop.
  positions: z.array(z.tuple([z.number(), z.number()])),
  // How far round each point is (0-100), same length as `positions`.
  lap_percent: z.array(z.number()),
});

export type IdealLapResponse = z.infer<typeof IdealLapResponseSchema>;
