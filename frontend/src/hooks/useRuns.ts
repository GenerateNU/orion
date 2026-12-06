import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  RunLapSummaryResponseSchema,
  RunResponseSchema,
  RunSyncResponseSchema,
  type RunLapSummaryResponse,
  type RunListFilters,
  type RunResponse,
  type RunSyncResponse,
} from "@schemas/run.schema";
import axios from "@api/client";
import { penelopeRunKeys, runDataKeys, runKeys } from "@api/queryKeys";
import type { DataQueryOptions } from "@api/queryOptions";
import { apiUrls } from "@utils/urls";
import { z } from "zod";

const RunListSchema = z.array(RunResponseSchema);

// Hook for listing runs stored in OrionDB. `{ processed: true }` limits it to runs
// with a pipeline job that succeeded with no error.
export const useRuns = (filters: RunListFilters = {}) => {
  const query = useQuery({
    queryKey: runKeys.list(filters),
    queryFn: async (): Promise<RunResponse[]> => {
      const { data } = await axios.get(apiUrls.runs(), { params: filters });

      const result = RunListSchema.safeParse(data);
      if (!result.success) {
        throw new Error(`Data validation failed: ${result.error.message}`);
      }
      return result.data;
    },
  });

  return {
    runs: query.data,
    runsIsLoading: query.isLoading,
    runsError: query.error,
    runsRefetch: query.refetch,
  };
};

// Hook for copying Penelope's run list into OrionDB (POST /runs/sync), then refreshing
// the run lists. Fails with 503 if Penelope isn't configured, or 502 if it's
// unreachable (VPN off); the runs already in OrionDB are still listed either way.
export const useSyncRuns = () => {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: async (): Promise<RunSyncResponse> => {
      const { data } = await axios.post(apiUrls.runsSync());

      const result = RunSyncResponseSchema.safeParse(data);
      if (!result.success) {
        throw new Error(`Data validation failed: ${result.error.message}`);
      }
      return result.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: runKeys.all });
    },
  });

  return {
    syncRuns: mutation.mutate,
    isSyncingRuns: mutation.isPending,
    syncRunsError: mutation.error,
  };
};

// Hook for getting a single run
export const useRun = <TData = RunResponse>(
  runId: string | undefined,
  options: DataQueryOptions<RunResponse, TData> = {},
) => {
  const query = useQuery({
    ...options,
    queryKey: runKeys.detail(runId),
    queryFn: async (): Promise<RunResponse> => {
      if (!runId) {
        throw new Error("Run ID is required");
      }

      const { data } = await axios.get(apiUrls.run(runId));

      const result = RunResponseSchema.safeParse(data);
      if (!result.success) {
        throw new Error(`Data validation failed: ${result.error.message}`);
      }
      return result.data;
    },
    enabled: !!runId && (options.enabled ?? true),
  });

  return {
    run: query.data,
    runIsLoading: query.isLoading,
    runIsFetching: query.isFetching,
    runError: query.error,
    runRefetch: query.refetch,
  };
};

// Hook for a run's lap count and fastest lap (OrionDB `laps`). Under runDataKeys, so
// it refreshes when a pipeline job for the run finishes.
export const useRunLapSummary = <TData = RunLapSummaryResponse>(
  runId: string | undefined,
  options: DataQueryOptions<RunLapSummaryResponse, TData> = {},
) => {
  const query = useQuery({
    ...options,
    queryKey: runDataKeys.lapSummary(runId),
    queryFn: async (): Promise<RunLapSummaryResponse> => {
      if (!runId) {
        throw new Error("Run ID is required");
      }

      const { data } = await axios.get(apiUrls.lapSummary(runId));

      const result = RunLapSummaryResponseSchema.safeParse(data);
      if (!result.success) {
        throw new Error(`Data validation failed: ${result.error.message}`);
      }
      return result.data;
    },
    enabled: !!runId && (options.enabled ?? true),
  });

  return {
    lapSummary: query.data,
    lapSummaryIsLoading: query.isLoading,
    lapSummaryError: query.error,
  };
};

// Hook for run mutations. Runs are created by the pipeline, so only delete exists.
export const useRunMutations = () => {
  const queryClient = useQueryClient();

  const deleteMutation = useMutation({
    mutationFn: async (runId: string) => {
      await axios.delete(apiUrls.run(runId));
    },
    onSuccess: (_data, runId) => {
      queryClient.removeQueries({ queryKey: runKeys.detail(runId) });
      queryClient.removeQueries({ queryKey: runDataKeys.all(runId) });
      queryClient.invalidateQueries({ queryKey: runKeys.lists() });
      queryClient.invalidateQueries({ queryKey: penelopeRunKeys.all });
    },
  });

  return {
    deleteRun: deleteMutation.mutateAsync,
    isDeletingRun: deleteMutation.isPending,
    deleteRunError: deleteMutation.error,
  };
};
