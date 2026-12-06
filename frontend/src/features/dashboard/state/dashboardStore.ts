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
  // Lap mode: lap percent under the pointer in a lap chart; drives the ghost car.
  hoverPercent: number | null;
  // Where the car is while it's dragged on the map, in the charts' x units (run
  // time, or lap percent in lap mode); null when it isn't. Charts mark it.
  carCursor: number | null;
  // Lap under the pointer in the lap list or on the map.
  hoverLap: number | null;
  // Live while a brush is dragged; committed to the URL on release.
  draftWindow: TimeWindow | null;
  // Whether the track map overlays the raw GPS readings on the road.
  showGps: boolean;
  // The last zoom step: the window the zoom started from (null: the whole run) and
  // the one it wrote. Zooming out stops at `base` while the URL still holds `at`.
  zoom: { base: TimeWindow | null; at: TimeWindow | null } | null;

  setHoverTime: (time: RunTime | null) => void;
  setHoverPercent: (percent: number | null) => void;
  setCarCursor: (x: number | null) => void;
  setHoverLap: (lap: number | null) => void;
  setDraftWindow: (window: TimeWindow | null) => void;
  setShowGps: (show: boolean) => void;
  setZoom: (zoom: DashboardInteraction["zoom"]) => void;
};

export type DashboardStore = StoreApi<DashboardInteraction>;

// One store per opened run (DashboardStoreProvider is keyed by run id), so hover
// and drafts never carry over to another run.
export const createDashboardStore = (): DashboardStore =>
  createStore<DashboardInteraction>()((set) => ({
    hoverTime: null,
    hoverPercent: null,
    carCursor: null,
    hoverLap: null,
    draftWindow: null,
    showGps: false,
    zoom: null,
    setHoverTime: (hoverTime) => set({ hoverTime }),
    setHoverPercent: (hoverPercent) => set({ hoverPercent }),
    setCarCursor: (carCursor) => set({ carCursor }),
    setHoverLap: (hoverLap) => set({ hoverLap }),
    setDraftWindow: (draftWindow) => set({ draftWindow }),
    setShowGps: (showGps) => set({ showGps }),
    setZoom: (zoom) => set({ zoom }),
  }));

export const DashboardStoreContext = createContext<DashboardStore | null>(null);

export const useDashboardStoreApi = (): DashboardStore => {
  const store = useContext(DashboardStoreContext);
  if (!store) {
    throw new Error("Dashboard hooks must be used inside <DashboardStoreProvider>");
  }
  return store;
};
