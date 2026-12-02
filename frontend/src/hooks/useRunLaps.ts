import { useQuery } from "@tanstack/react-query";
import {
  IdealLapResponseSchema,
  LapListResponseSchema,
  type IdealLapResponse,
  type LapResponse,
} from "@schemas/lap.schema";
import axios from "@api/client";
import { runDataKeys } from "@api/queryKeys";
import type { DataQueryOptions } from "@api/queryOptions";
import { apiUrls } from "@utils/urls";

// Hook for the lap step's output (OrionDB `laps`): every lap of one run, in lap
// order. Empty until the lap step has run. Under runDataKeys, so it refreshes when
// a pipeline job for the run finishes.
export const useRunLaps = <TData = LapResponse[]>(
  runId: string | undefined,
  options: DataQueryOptions<LapResponse[], TData> = {},
) => {
  const query = useQuery({
    ...options,
    queryKey: runDataKeys.laps(runId),
    queryFn: async (): Promise<LapResponse[]> => {
      if (!runId) {
        throw new Error("Run ID is required");
      }

      const { data } = await axios.get(apiUrls.laps(runId));

      const result = LapListResponseSchema.safeParse(data);
      if (!result.success) {
        throw new Error(`Data validation failed: ${result.error.message}`);
      }
      return result.data;
    },
    enabled: !!runId && (options.enabled ?? true),
  });

  return {
    runLaps: query.data,
    runLapsIsLoading: query.isLoading,
    runLapsError: query.error,
  };
};

// Hook for the run's ideal lap (docs/lap_progress.md), rebuilt by the backend on
// each request (about a second for a long run), so it's cached until a pipeline
// job for the run finishes. 404 when the run has fewer than 3 laps.
export const useIdealLap = <TData = IdealLapResponse>(
  runId: string | undefined,
  options: DataQueryOptions<IdealLapResponse, TData> = {},
) => {
  const query = useQuery({
    ...options,
    queryKey: runDataKeys.idealLap(runId),
    queryFn: async (): Promise<IdealLapResponse> => {
      if (!runId) {
        throw new Error("Run ID is required");
      }

      const { data } = await axios.get(apiUrls.idealLap(runId));

      const result = IdealLapResponseSchema.safeParse(data);
      if (!result.success) {
        throw new Error(`Data validation failed: ${result.error.message}`);
      }
      return result.data;
    },
    staleTime: Infinity,
    enabled: !!runId && (options.enabled ?? true),
  });

  return {
    idealLap: query.data,
    idealLapIsLoading: query.isLoading,
    idealLapError: query.error,
  };
};
