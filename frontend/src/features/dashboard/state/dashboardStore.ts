import { createContext, useContext } from "react";
import { createStore, type StoreApi } from "zustand";
import type { RunTime, TimeWindow } from "@features/dashboard/utils/time";

// Transient interaction state shared by the dashboard's panels: what the pointer is
// over and the window being dragged. Durable selection (laps, committed window)
// lives in the URL instead (utils/search.ts). Panels reach both through
// useDashboard.ts, never through this store directly.
export type DashboardInteraction = {
  // Run time under the pointer in any chart or the track map; drives synced
  // crosshairs and the car marker. Changes up to once a frame.
  hoverTime: RunTime | null;
  // Lap percent (0–100) under the pointer in a % chart, while laps are picked;
  // drives the map's hover marker on the ideal lap.
  hoverPercent: number | null;
  // Lap under the pointer in the lap list or on the map.
  hoverLap: number | null;
  // Live while a brush is dragged; committed to the URL on release.
  draftWindow: TimeWindow | null;
  // Whether the track map overlays the raw GPS readings on the road.
  showGps: boolean;
  // The picked lap the lap stepper moves: the one picked last. Ignored once it's
  // no longer picked (useActiveLap falls back to the highest picked lap).
  activeLap: number | null;

  setHoverTime: (time: RunTime | null) => void;
  setHoverPercent: (percent: number | null) => void;
  setHoverLap: (lap: number | null) => void;
  setDraftWindow: (window: TimeWindow | null) => void;
  setShowGps: (show: boolean) => void;
  setActiveLap: (lap: number | null) => void;
};

export type DashboardStore = StoreApi<DashboardInteraction>;

// One store per opened run (DashboardStoreProvider is keyed by run id), so hover
// and drafts never carry over to another run.
export const createDashboardStore = (): DashboardStore =>
  createStore<DashboardInteraction>()((set) => ({
    hoverTime: null,
    hoverPercent: null,
    hoverLap: null,
    draftWindow: null,
    showGps: false,
    activeLap: null,
    setHoverTime: (hoverTime) => set({ hoverTime }),
    setHoverPercent: (hoverPercent) => set({ hoverPercent }),
    setHoverLap: (hoverLap) => set({ hoverLap }),
    setDraftWindow: (draftWindow) => set({ draftWindow }),
    setShowGps: (showGps) => set({ showGps }),
    setActiveLap: (activeLap) => set({ activeLap }),
  }));

export const DashboardStoreContext = createContext<DashboardStore | null>(null);

export const useDashboardStoreApi = (): DashboardStore => {
  const store = useContext(DashboardStoreContext);
  if (!store) {
    throw new Error("Dashboard hooks must be used inside <DashboardStoreProvider>");
  }
  return store;
};
