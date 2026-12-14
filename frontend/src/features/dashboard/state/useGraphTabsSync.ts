import { useCallback, useEffect } from "react";
import { getRouteApi } from "@tanstack/react-router";
import { create } from "zustand";
import { ApiError } from "@api/client";
import { showToast } from "@components/ui/toastStore";
import {
  fetchGraphTabProfile,
  fetchGraphTabShare,
  saveGraphTabProfileTabs,
} from "@hooks/useGraphTabProfiles";
import type { DashboardSearch } from "@features/dashboard/utils/search";
import { useGraphViews } from "@features/dashboard/state/graphViews";

// Connects the graph tab store (graphViews.ts) to the backend's profiles. Once per
// page load it opens a share link's setup (?setup=) unsaved, or else the profile
// this browser last had open; after that the store is the source of truth and
// every tab change to a profile is saved, debounced. An anonymous setup (no
// profile) is never saved.
//
// Module state rather than a hook's: the store is app-wide, and switchProfile is
// called from outside the chart panel (the profile menu).

// Quick edits, like typing a tab name, go out as one save.
const SAVE_DEBOUNCE_MS = 500;

// The id of the profile this browser has open, so it reopens on the next visit.
const PROFILE_STORAGE_KEY = "orion-graph-profile";

const isNotFound = (error: unknown) => error instanceof ApiError && error.status === 404;
const toError = (error: unknown) => (error instanceof Error ? error : new Error(String(error)));

function readStoredProfileId(): number | undefined {
  try {
    const id = Number(localStorage.getItem(PROFILE_STORAGE_KEY));
    return Number.isInteger(id) && id > 0 ? id : undefined;
  } catch {
    // Storage blocked: open anonymous.
    return undefined;
  }
}

function storeProfileId(id: number | null) {
  try {
    if (id === null) localStorage.removeItem(PROFILE_STORAGE_KEY);
    else localStorage.setItem(PROFILE_STORAGE_KEY, String(id));
  } catch {
    // Storage blocked: the profile just won't reopen next visit.
  }
}

// Load and save errors, for the chart panel's notices.
const useSyncStatus = create<{ loadError: Error | null; saveError: Error | null }>(() => ({
  loadError: null,
  saveError: null,
}));

// --- Saving -------------------------------------------------------------------

// A change waiting on the debounce, and the profile it belongs to.
let pending: { timer: ReturnType<typeof setTimeout>; profileId: number } | undefined;
// Saves go out one at a time, in order, so an older save can't land after a newer one.
let saveChain: Promise<void> = Promise.resolve();

function sendSave(profileId: number) {
  const tabs = useGraphViews.getState().tabs;
  saveChain = saveChain.then(async () => {
    try {
      await saveGraphTabProfileTabs(profileId, tabs);
      useSyncStatus.setState({ saveError: null });
    } catch (error) {
      const { profile, detachProfile } = useGraphViews.getState();
      if (isNotFound(error) && profile?.id === profileId) {
        // Someone deleted the profile: keep the tabs on screen, unsaved.
        detachProfile();
        storeProfileId(null);
        showToast("error", `Profile "${profile.name}" was deleted. Your tabs are now unsaved.`);
      } else if (!isNotFound(error)) {
        useSyncStatus.setState({ saveError: toError(error) });
      }
    }
  });
}

// Sends a save still waiting on the debounce right away, for the profile it was
// made in. Called before another profile replaces the tabs.
function flushPendingSave() {
  if (!pending) return;
  clearTimeout(pending.timer);
  const { profileId } = pending;
  pending = undefined;
  sendSave(profileId);
}

let subscribed = false;

function subscribeToChanges() {
  if (subscribed) return;
  subscribed = true;
  useGraphViews.subscribe((state, prev) => {
    // Skips the load itself (prev not loaded), changes that leave the tabs as they
    // were (switching the active tab, renaming the profile), a switch to another
    // profile, and anonymous setups.
    if (!prev.loaded || state.tabs === prev.tabs) return;
    const profileId = state.profile?.id;
    if (profileId === undefined || profileId !== prev.profile?.id) return;
    if (pending) clearTimeout(pending.timer);
    pending = {
      profileId,
      timer: setTimeout(() => {
        pending = undefined;
        sendSave(profileId);
      }, SAVE_DEBOUNCE_MS),
    };
  });
}

// --- Loading ------------------------------------------------------------------

let loadStarted = false;

// Opens a share link's setup unsaved, if there is one; else the profile this
// browser last had open, or an anonymous setup if there is none or it was
// deleted. Runs once per page load.
async function loadInitialSetup(shareId: string | undefined) {
  if (loadStarted) return;
  loadStarted = true;
  subscribeToChanges();

  const { load } = useGraphViews.getState();
  if (shareId !== undefined) {
    try {
      const share = await fetchGraphTabShare(shareId);
      // The stored profile id is kept, so the profile is still there to go back to.
      load(share.tabs, null);
      return;
    } catch (error) {
      if (!isNotFound(error)) {
        useSyncStatus.setState({ loadError: toError(error) });
        return;
      }
      showToast("error", "Shared setup not found. Opening your own tabs.");
    }
  }

  const storedId = readStoredProfileId();
  if (storedId === undefined) {
    load([], null);
    return;
  }
  try {
    const profile = await fetchGraphTabProfile(storedId);
    load(profile.tabs, { id: profile.id, name: profile.name });
  } catch (error) {
    if (isNotFound(error)) {
      storeProfileId(null);
      load([], null);
    } else {
      // Left unloaded, so nothing is saved over the profile.
      useSyncStatus.setState({ loadError: toError(error) });
    }
  }
}

// Opens a profile's tabs, or with null a fresh anonymous setup, and remembers the
// choice in this browser. A change still waiting to save goes to the profile it
// was made in first. Rejects (leaving the current tabs) if the profile can't be
// loaded, e.g. with a 404 ApiError if it was deleted.
export async function switchProfile(id: number | null): Promise<void> {
  flushPendingSave();
  const { load } = useGraphViews.getState();
  if (id === null) {
    load([], null);
  } else {
    const profile = await fetchGraphTabProfile(id);
    load(profile.tabs, { id: profile.id, name: profile.name });
  }
  storeProfileId(id);
  useSyncStatus.setState({ loadError: null, saveError: null });
}

// Keeps the open tabs but stops saving them, and forgets the profile in this
// browser: for after it's deleted. A save still waiting is dropped.
export function forgetProfile() {
  if (pending) clearTimeout(pending.timer);
  pending = undefined;
  useGraphViews.getState().detachProfile();
  storeProfileId(null);
}

const dashboardRoute = getRouteApi("/runs/$runId/dashboard");

// switchProfile, also dropping ?setup= from the URL so a refresh doesn't reopen the
// shared setup over the profile just chosen.
export function useSwitchProfile() {
  const navigate = dashboardRoute.useNavigate();
  return useCallback(
    async (id: number | null) => {
      await switchProfile(id);
      void navigate({
        search: (prev: DashboardSearch): DashboardSearch => ({ ...prev, setup: undefined }),
        replace: true,
        resetScroll: false,
      });
    },
    [navigate],
  );
}

// Starts the sync (once per page load) and reports its state to the chart panel.
export function useGraphTabsSync() {
  const loaded = useGraphViews((state) => state.loaded);
  const { loadError, saveError } = useSyncStatus();
  const shareId = dashboardRoute.useSearch({ select: (search) => search.setup });

  useEffect(() => {
    // Runs once per page load, so only the page's first ?setup= counts.
    void loadInitialSetup(shareId);
  }, [shareId]);

  return {
    isLoading: !loaded && !loadError,
    loadError,
    saveError,
  };
}
