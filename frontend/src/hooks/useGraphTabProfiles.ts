import {
  GraphTabProfileSchema,
  GraphTabProfileSummarySchema,
  GraphTabShareSchema,
  type GraphTab,
  type GraphTabProfile,
  type GraphTabProfileSummary,
  type GraphTabShare,
} from "@schemas/graphTab.schema";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import axios from "@api/client";
import { graphTabProfileKeys } from "@api/queryKeys";
import { apiUrls } from "@utils/urls";

// Requests for graph tab profiles (OrionDB `graph_tab_profiles`) and shared setups
// (`graph_tab_shares`). Loading and saving an open profile's tabs are plain
// functions, not hooks: the dashboard's store (state/graphViews.ts) is the source of
// truth for them, and state/useGraphTabsSync.ts calls these from outside React. The
// profile list and its edits are react-query hooks, for the profile menu.

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new Error(`Data validation failed: ${result.error.message}`);
  }
  return result.data;
}

// One profile with its tabs. Rejects with a 404 ApiError if it was deleted.
export async function fetchGraphTabProfile(id: number): Promise<GraphTabProfile> {
  const { data } = await axios.get(apiUrls.graphTabProfile(id));
  return parse(GraphTabProfileSchema, data);
}

// Replaces every tab in a profile. Rejects with a 404 ApiError if the profile was
// deleted, or a 422 on invalid tabs or duplicate tab/graph ids.
export async function saveGraphTabProfileTabs(id: number, tabs: GraphTab[]): Promise<void> {
  await axios.put(apiUrls.graphTabProfileTabs(id), tabs);
}

// Stores a frozen copy of `tabs` for a share link, returning its id (?setup=).
export async function createGraphTabShare(tabs: GraphTab[]): Promise<string> {
  const { data } = await axios.post(apiUrls.graphTabShares(), tabs);
  return parse(GraphTabShareSchema, data).id;
}

// A shared setup. Rejects with a 404 ApiError if there's no such share.
export async function fetchGraphTabShare(id: string): Promise<GraphTabShare> {
  const { data } = await axios.get(apiUrls.graphTabShare(id));
  return parse(GraphTabShareSchema, data);
}

const ProfileListSchema = z.array(GraphTabProfileSummarySchema);

// Every profile, without tabs, ordered by name. Refetched whenever a component using
// it mounts, so the profile menu shows profiles others made since.
export const useGraphTabProfiles = () => {
  const query = useQuery({
    queryKey: graphTabProfileKeys.all,
    queryFn: async (): Promise<GraphTabProfileSummary[]> => {
      const { data } = await axios.get(apiUrls.graphTabProfiles());
      return parse(ProfileListSchema, data);
    },
  });

  return {
    profiles: query.data,
    profilesIsLoading: query.isLoading,
    profilesError: query.error,
  };
};

// Profile create, rename and delete. Create and rename reject with a 409 ApiError
// if another profile already has the name (ignoring case); rename and delete with a
// 404 if the profile was deleted.
export const useGraphTabProfileMutations = () => {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: graphTabProfileKeys.all });

  const createMutation = useMutation({
    mutationFn: async ({ name, tabs }: { name: string; tabs: GraphTab[] }) => {
      const { data } = await axios.post(apiUrls.graphTabProfiles(), { name, tabs });
      return parse(GraphTabProfileSchema, data);
    },
    onSuccess: invalidate,
  });

  const renameMutation = useMutation({
    mutationFn: async ({ id, name }: { id: number; name: string }) => {
      const { data } = await axios.patch(apiUrls.graphTabProfile(id), { name });
      return parse(GraphTabProfileSummarySchema, data);
    },
    onSuccess: invalidate,
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await axios.delete(apiUrls.graphTabProfile(id));
    },
    onSettled: invalidate,
  });

  return {
    createProfile: createMutation.mutateAsync,
    renameProfile: renameMutation.mutateAsync,
    deleteProfile: deleteMutation.mutateAsync,
    isSaving: createMutation.isPending || renameMutation.isPending || deleteMutation.isPending,
  };
};
