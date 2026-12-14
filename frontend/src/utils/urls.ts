// Every backend path the frontend calls, relative to the axios baseURL (/api/v1).
const run = (runId: string) => `/runs/${encodeURIComponent(runId)}`;

export const apiUrls = {
  runs: () => "/runs",
  run,
  penelopeRuns: () => "/penelope/runs",
  sensors: () => "/sensors",
  pipelineRuns: () => "/pipeline/runs",
  pipelineRun: (jobId: number) => `/pipeline/runs/${jobId}`,
  graphTabProfiles: () => "/graph-tab-profiles",
  graphTabProfile: (id: number) => `/graph-tab-profiles/${id}`,
  graphTabProfileTabs: (id: number) => `/graph-tab-profiles/${id}/tabs`,
  graphTabShares: () => "/graph-tab-shares",
  graphTabShare: (id: string) => `/graph-tab-shares/${encodeURIComponent(id)}`,

  // A run's data: raw readings from Penelope, then pipeline stage outputs
  sensorData: (runId: string) => `${run(runId)}/sensors/data`,
  lapSensorData: (runId: string) => `${run(runId)}/laps/sensors/data`,
  lapSummary: (runId: string) => `${run(runId)}/laps/summary`,
  state: (runId: string) => `${run(runId)}/state`,
  laps: (runId: string) => `${run(runId)}/laps`,
  idealLap: (runId: string) => `${run(runId)}/ideal-lap`,
  referenceLap: (runId: string) => `${run(runId)}/reference-lap`,
};
