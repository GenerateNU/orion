import type { PenelopeRunResponse } from "@schemas/penelopeRun.schema";
import type { PipelineRunResponse } from "@schemas/pipeline.schema";
import type { RunResponse } from "@schemas/run.schema";

// A run's pipeline status as the UI shows it (Figma "StatusBadge"):
// loaded = processed and ready to open; queued/processing = in the pipeline;
// not-processed = raw data only; failed = the latest pipeline job errored (it can
// still be opened if its clean step finished: see canOpen).
export type RunStatus = "loaded" | "processing" | "queued" | "not-processed" | "failed";

// One row of the Runs table: a Penelope run joined with its OrionDB run and latest job.
export type RunRow = {
  runId: string;
  // User-chosen name from OrionDB; null if unnamed or not in OrionDB.
  name: string | null;
  time: string | null;
  durationS: number | null;
  status: RunStatus;
  // OrionDB has the run's cleaned sensor data (its bounds are set, as for
  // GET /runs?processed=true), so its dashboard can be opened, even when a later
  // step failed, e.g. no position estimate: it then shows the sensors over time.
  // False for a run with no sensor data, which fails with that as its reason
  // (grayed out, retry only).
  canOpen: boolean;
  // The run is in OrionDB (a job has been queued for it), so it can be renamed,
  // even when it can't be opened.
  inOrion: boolean;
  latestJob: PipelineRunResponse | null;
  // Why the latest job failed (e.g. "Can't estimate position: the GPS never got a
  // fix"); set only while status is "failed".
  failureReason: string | null;
  // 1-based position in the pipeline queue; set only while status is "queued".
  queuePosition: number | null;
};

type RunRowSources = {
  penelopeRuns: PenelopeRunResponse[] | undefined;
  // Every OrionDB run (GET /runs), opened or not.
  orionRuns: RunResponse[] | undefined;
  // Newest first, as GET /pipeline/runs returns them.
  jobs: PipelineRunResponse[] | undefined;
};

// The latest job wins: a failed re-run means the stored data may be incomplete.
function statusFor(latestJob: PipelineRunResponse | null, isProcessed: boolean): RunStatus {
  switch (latestJob?.status) {
    case "queued":
      return "queued";
    case "running":
      return "processing";
    case "failed":
      return "failed";
    default:
      return isProcessed ? "loaded" : "not-processed";
  }
}

// Every source is optional so the table still lists what it can when one is down
// (e.g. Penelope off the VPN still leaves the OrionDB runs).
export function buildRunRows({
  penelopeRuns = [],
  orionRuns = [],
  jobs = [],
}: RunRowSources): RunRow[] {
  const latestJobs = new Map<string, PipelineRunResponse>();
  for (const job of jobs) {
    if (!latestJobs.has(job.run_id)) latestJobs.set(job.run_id, job);
  }

  // The pipeline worker takes queued jobs oldest first.
  const queuePositions = new Map<string, number>();
  jobs
    .filter((job) => job.status === "queued")
    .sort((a, b) => Date.parse(a.queued_at) - Date.parse(b.queued_at))
    .forEach((job, index) => queuePositions.set(job.run_id, index + 1));

  const penelopeById = new Map(penelopeRuns.map((run) => [run.run_id, run]));
  const orionById = new Map(orionRuns.map((run) => [run.run_id, run]));
  const runIds = new Set([...penelopeById.keys(), ...orionById.keys()]);

  const rows = [...runIds].map((runId): RunRow => {
    const penelopeRun = penelopeById.get(runId);
    const run = orionById.get(runId) ?? null;
    const latestJob = latestJobs.get(runId) ?? null;
    const canOpen = run?.start_time != null;
    const status = statusFor(latestJob, canOpen || penelopeRun?.processed === true);

    return {
      runId,
      name: run?.name ?? null,
      time: penelopeRun?.time ?? run?.run_time ?? run?.start_time ?? null,
      durationS: run?.duration_s ?? null,
      status,
      canOpen,
      inOrion: run !== null,
      latestJob,
      failureReason: status === "failed" ? (latestJob?.error ?? "Pipeline failed") : null,
      queuePosition: status === "queued" ? (queuePositions.get(runId) ?? null) : null,
    };
  });

  const timeOf = (row: RunRow) => (row.time ? Date.parse(row.time) : 0);
  return rows.sort((a, b) => timeOf(b) - timeOf(a));
}
