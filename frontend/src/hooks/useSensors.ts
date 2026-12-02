import { useQueries, useQuery, type QueryObserverResult } from "@tanstack/react-query";
import {
  LapSensorDataResponseSchema,
  SensorDataResponseSchema,
  SensorResponseSchema,
  type LapSensorDataQuery,
  type LapSensorDataResponse,
  type SensorDataQuery,
  type SensorDataResponse,
  type SensorResponse,
} from "@schemas/sensor.schema";
import axios from "@api/client";
import { runDataKeys, sensorKeys } from "@api/queryKeys";
import type { DataQueryOptions } from "@api/queryOptions";
import { apiUrls } from "@utils/urls";
import { z } from "zod";

const SensorListSchema = z.array(SensorResponseSchema);
const LapSensorListSchema = z.array(LapSensorDataResponseSchema);

// Both routes read Penelope directly: they fail with 503 if it isn't configured,
// or 502 if it's unreachable (VPN off).

// Hook for listing Penelope's sensor types (`data_type`), each with its unit.
export const useSensors = () => {
  const query = useQuery({
    queryKey: sensorKeys.all,
    queryFn: async (): Promise<SensorResponse[]> => {
      const { data } = await axios.get(apiUrls.sensors());

      const result = SensorListSchema.safeParse(data);
      if (!result.success) {
        throw new Error(`Data validation failed: ${result.error.message}`);
      }
      return result.data;
    },
    staleTime: Infinity,
  });

  return {
    sensors: query.data,
    sensorsIsLoading: query.isLoading,
    sensorsError: query.error,
    sensorsRefetch: query.refetch,
  };
};

// Hook for raw readings of `range.sensors` (Penelope `dataTypeName`s) for one run
// between `start` and `end`, as the car sent them, not downsampled.
export const useSensorData = <TData = SensorDataResponse>(
  runId: string | undefined,
  range: SensorDataQuery | undefined,
  options: DataQueryOptions<SensorDataResponse, TData> = {},
) => {
  const query = useQuery({
    ...options,
    queryKey: runDataKeys.sensors(runId, range),
    queryFn: async (): Promise<SensorDataResponse> => {
      if (!runId || !range) {
        throw new Error("Run ID and range are required");
      }

      const { data } = await axios.get(apiUrls.sensorData(runId), {
        params: { ...range, sensors: range.sensors.join(",") },
      });

      const result = SensorDataResponseSchema.safeParse(data);
      if (!result.success) {
        throw new Error(`Data validation failed: ${result.error.message}`);
      }
      return result.data;
    },
    enabled: !!runId && !!range && range.sensors.length > 0 && (options.enabled ?? true),
  });

  return {
    sensorData: query.data,
    sensorDataIsLoading: query.isLoading,
    sensorDataIsFetching: query.isFetching,
    sensorDataIsPlaceholderData: query.isPlaceholderData,
    sensorDataError: query.error,
    sensorDataRefetch: query.refetch,
  };
};

// Hook for readings of each query's `sensors` over one whole lap, each reading with
// its `lap_percent`: one request (and cache entry) per lap, so picking another lap
// fetches only that one. Results come back in the order of `queries`. A lap that
// has no percentages (the run has fewer than 3 laps, or isn't processed) is a 404.
// Keep `queries` and `combine` stable (memoised).
export const useLapSensorData = <TCombined>(
  runId: string | undefined,
  queries: readonly LapSensorDataQuery[],
  combine: (results: QueryObserverResult<LapSensorDataResponse>[]) => TCombined,
) =>
  useQueries({
    queries: queries.map((query) => ({
      queryKey: runDataKeys.lapSensors(runId, query),
      queryFn: async (): Promise<LapSensorDataResponse> => {
        if (!runId) {
          throw new Error("Run ID is required");
        }

        const { data } = await axios.get(apiUrls.lapSensorData(runId), {
          params: { sensors: query.sensors.join(","), lap_ids: query.lapId },
        });

        const result = LapSensorListSchema.safeParse(data);
        if (!result.success) {
          throw new Error(`Data validation failed: ${result.error.message}`);
        }
        return result.data[0];
      },
      enabled: !!runId && query.sensors.length > 0,
    })),
    combine,
  });
