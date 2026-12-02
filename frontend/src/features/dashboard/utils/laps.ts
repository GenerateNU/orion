import type { Series } from "@components/charts/series";
import type { LapResponse } from "@schemas/lap.schema";
import { toRunTime, type RunTimeline, type TimeWindow } from "@features/dashboard/utils/time";

// A lap as the dashboard uses it: its id, where it sits in the run, and its time.
export type Lap = {
  id: number;
  window: TimeWindow;
  durationS: number;
};

export function lapsFromResponse(laps: readonly LapResponse[], timeline: RunTimeline): Lap[] {
  return laps.map((lap) => ({
    id: lap.lap_id,
    window: [toRunTime(timeline, lap.start_time), toRunTime(timeline, lap.end_time)],
    durationS: lap.duration_s,
  }));
}

// The chart colors picked laps take, in lap order. Series 2 (brand red) is the car
// and series 3 (near black/white) is plot furniture, so laps skip both.
const LAP_SERIES: readonly Series[] = [1, 4, 5, 6, 7, 8];

// A picked lap's color: by its place among the picked laps (ascending), so the
// lap chips, the chart lines and the map's lines all match. Null if not picked.
export function lapSeries(pickedLaps: readonly number[], lapId: number): Series | null {
  const index = pickedLaps.indexOf(lapId);
  return index < 0 ? null : LAP_SERIES[index % LAP_SERIES.length];
}
