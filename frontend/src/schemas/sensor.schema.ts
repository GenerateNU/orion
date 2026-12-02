import { z } from "zod";
import { DateTimeSchema, EpochTimesSchema } from "@schemas/common.schema";

// Mirrors SensorResponse in services/backend/.../schemas/sensor_schema.py:
// one Penelope `data_type` row.
export const SensorResponseSchema = z.object({
  // Penelope `dataTypeName`, e.g. "TPU/GPS/Location"; pass it in SensorDataQuery.sensors.
  name: z.string(),
  unit: z.string().nullable(),
});

export type SensorResponse = z.infer<typeof SensorResponseSchema>;

// Mirrors SensorSeries: one sensor's readings, `values[i]` recorded at `time[i]`.
export const SensorSeriesSchema = z.object({
  // Epoch ms, ascending (parsed from the ISO strings the route sends).
  time: EpochTimesSchema,
  // Penelope's `values[]` per reading, unnamed: TPU/GPS/Location is [lat, lon].
  values: z.array(z.array(z.number().nullable())),
});

// Mirrors SensorDataResponse: raw readings straight from Penelope, not downsampled.
export const SensorDataResponseSchema = z.object({
  run_id: z.string(),
  start: DateTimeSchema,
  end: DateTimeSchema,
  // Keyed by `dataTypeName`; a sensor with no readings in the range is empty.
  series: z.record(z.string(), SensorSeriesSchema),
});

export type SensorSeries = z.infer<typeof SensorSeriesSchema>;
export type SensorDataResponse = z.infer<typeof SensorDataResponseSchema>;

// Mirrors LapSensorSeries: a SensorSeries during one lap, with how far round the
// lap (0–100, along the ideal lap) the car was at each reading.
export const LapSensorSeriesSchema = SensorSeriesSchema.extend({
  lap_percent: z.array(z.number()),
});

// Mirrors LapSensorDataResponse: one lap of GET /runs/{id}/laps/sensors/data.
export const LapSensorDataResponseSchema = z.object({
  run_id: z.string(),
  lap_id: z.number().int(),
  // Null when the lap was never in the percent range.
  start: DateTimeSchema.nullable(),
  end: DateTimeSchema.nullable(),
  series: z.record(z.string(), LapSensorSeriesSchema),
});

export type LapSensorSeries = z.infer<typeof LapSensorSeriesSchema>;
export type LapSensorDataResponse = z.infer<typeof LapSensorDataResponseSchema>;

// One lap's readings of `sensors`, over the whole lap.
export type LapSensorDataQuery = {
  sensors: string[];
  lapId: number;
};

export type SensorDataQuery = {
  sensors: string[];
  start: string;
  end: string;
};
