import { useQuery } from "@tanstack/react-query";
import { IdealLapResponseSchema, type IdealLapResponse } from "@schemas/idealLap.schema";
import axios from "@api/client";
import { runDataKeys } from "@api/queryKeys";
import type { DataQueryOptions } from "@api/queryOptions";
import { apiUrls } from "@utils/urls";

// Hook for a run's ideal lap (GET /runs/{id}/ideal-lap), rebuilt by the backend
// exactly as the pipeline builds it. Fails with 404 for a run with fewer than 3
// laps or one the lap step hasn't processed.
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
    enabled: !!runId && (options.enabled ?? true),
    // Only changes when the run is re-processed.
    staleTime: Infinity,
  });

  return {
    idealLap: query.data,
    idealLapIsLoading: query.isLoading,
    idealLapError: query.error,
  };
};
