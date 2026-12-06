import { MapPinOff, SatelliteDish } from "lucide-react";
import type { MissingReason } from "@schemas/state.schema";
import styles from "./TrackMap.module.css";

// Why the run has no track, in the user's words. Keys mirror MissingReason in
// services/backend/.../schemas/state_schema.py.
const REASONS: Record<MissingReason, string> = {
  pipeline_running: "The pipeline is still processing this run.",
  pipeline_failed: "The pipeline failed on this run. Queue it again from Runs.",
  not_processed: "This run hasn't been processed yet. Queue its pipeline from Runs.",
  no_gps: "The GPS wasn't logging on this run: no GPS readings were recorded.",
  gps_no_fix: "The GPS was on but never got a satellite fix, so no x/y coordinates were recorded.",
  car_not_moving:
    "The car stayed parked, so there's no track to draw.",
  gps_dropouts:
    "The GPS lost its fix too often: its coordinates are too far apart in time to draw a track.",
  outside_window: "No positions in the selected window.",
};

// The track map's place when the run has no positions: a quiet placeholder and a
// line at the bottom saying why. 
export function NoTrackData({ reason }: { reason: MissingReason | null }) {
  return (
    <div className={styles.container}>
      <div className={styles.noTrack}>
        <MapPinOff aria-hidden="true" />
        <p>No track data for this run</p>
      </div>
      <div className={styles.footer}>
        <p className={styles.hint} role="status">
          {reason ? REASONS[reason] : "No position data for this run."} Sensor charts still show the
          run over time.
        </p>
      </div>
    </div>
  );
}

// Shorter stretches without a fix are too brief to call out.
const MIN_NO_FIX_S = 5;

// "45 s", or "12 min" from a minute on.
function roughDuration(seconds: number): string {
  return seconds < 60 ? `${Math.round(seconds)} s` : `${Math.round(seconds / 60)} min`;
}

// Under a drawn track: how long the GPS had no fix. While it has none the track
// is dead reckoned from speed and gyro, so it can look solid but drift, or it
// breaks into a gap. Nothing for a run with GPS throughout.
export function GpsNoFixNote({ noFixS, durationS }: { noFixS: number; durationS: number }) {
  if (noFixS < MIN_NO_FIX_S) return null;
  const share = durationS > 0 ? Math.min(100, Math.round((noFixS / durationS) * 100)) : null;
  return (
    <p className={styles.gpsNote} role="status">
      <SatelliteDish aria-hidden="true" />
      <span>
        GPS had no fix for {roughDuration(noFixS)}
        {share !== null && ` (${share}%)`} of this run. The track there is estimated from speed and
        gyro, or missing.
      </span>
    </p>
  );
}
