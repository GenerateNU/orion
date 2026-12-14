import type { RunLapSummaryResponse } from "@schemas/run.schema";

// A run's reference lap: the lap its ideal lap (the line every lap percentage is
// measured along) is built from, as the lap summary reports it.
export type ReferenceLap = Pick<
  RunLapSummaryResponse,
  "lap_count" | "best_lap_id" | "best_lap_time_s" | "requested_lap_id" | "used_lap_id"
>;

// The button's text: the lap the ideal lap is built from now, e.g. "Reference: Lap 5
// (auto)". Only a run the lap progress step hasn't processed since reference laps were
// added has no lap used yet: then it's the pick, or "Auto" without one.
export function referenceLapLabel({ requested_lap_id, used_lap_id }: ReferenceLap): string {
  if (used_lap_id !== null) {
    return `Reference: Lap ${used_lap_id}${requested_lap_id === null ? " (auto)" : ""}`;
  }
  return requested_lap_id === null ? "Reference: Auto" : `Reference: Lap ${requested_lap_id}`;
}

// Why the user's pick isn't the lap in use, or null when it is (or there's no pick).
// `canApply`: queuing the lap progress step again would apply it.
export function referenceLapWarning({
  lap_count,
  requested_lap_id,
  used_lap_id,
}: ReferenceLap): { message: string; canApply: boolean } | null {
  if (requested_lap_id === null || requested_lap_id === used_lap_id) return null;
  // Laps are numbered from 1, so a higher number is a lap the run no longer has.
  if (requested_lap_id > lap_count) {
    const fallback =
      used_lap_id === null ? "the lap is picked automatically" : `lap ${used_lap_id} is used`;
    return {
      message: `Lap ${requested_lap_id} no longer exists, so ${fallback}. Pick another lap.`,
      canApply: false,
    };
  }
  return {
    message: `Lap ${requested_lap_id} is saved as the reference lap but isn't applied yet.`,
    canApply: true,
  };
}
