# Architecture

How Orion is put together today, why it is built that way, and what is still
missing. For setup, commands, configuration and per-folder layout, see
[DevREADME.md](../DevREADME.md).

Orion reads NER's raw telemetry from **Penelope**, processes each run through a
pipeline of steps, stores the results in its own database (**OrionDB**), and
serves them to a React dashboard.

---

## System overview

```mermaid
flowchart LR
    UI["frontend<br/><i>React + Vite</i>"]
    API["orion-backend<br/><i>async FastAPI</i>"]
    PAPI["orion-pipeline-api<br/><i>FastAPI</i>"]
    WORKER["orion-pipeline-worker<br/><i>sync, pandas</i>"]
    ODB[("OrionDB<br/>Postgres, ours")]
    PEN[("Penelope<br/>Postgres, read-only")]

    UI -->|"/api/v1 (nginx or Vite proxy)"| API
    API -->|"read/write"| ODB
    API -->|"read"| PEN
    API -->|"HTTP: trigger / status"| PAPI
    PAPI -->|"insert queued job,<br/>read job status"| ODB
    WORKER -->|"claim job,<br/>write step outputs"| ODB
    WORKER -->|"read readings"| PEN
```

Four processes, run by three containers defined in `docker-compose.yml`:

| Process                 | Code                               | Container  | Role                                                         |
| ----------------------- | ---------------------------------- | ---------- | ------------------------------------------------------------ |
| frontend                | `frontend/`                        | `frontend` | Runs calendar, pipeline trigger, run dashboard. Built static files on nginx, which forwards `/api/*` to `backend` |
| orion-backend           | `services/backend/` (`orion_backend`) | `backend` | The only API the browser talks to (container port 8000, host 8100) |
| orion-pipeline-api      | `services/pipeline/` (`orion-pipeline api`) | `backend` | Queues pipeline jobs and reports their status (127.0.0.1:8200, not exposed) |
| orion-pipeline-worker   | `services/pipeline/` (`orion-pipeline worker`) | `backend` | Claims queued jobs and runs the pipeline steps   |
| OrionDB                 | `postgres:16-alpine`               | `orion-db` | Local OrionDB (can be swapped for Neon via `ORION_DATABASE_URL`) |

All Python services share one package, `packages/orion_core`, which owns the
settings, every table definition, the Alembic migrations, and the SQL statement
builders. The three Python processes run in one image
(`docker/backend.Dockerfile`). Its entrypoint (`docker/entrypoint.sh`) runs
`alembic upgrade head`, seeds the sensor catalog, then starts all three, and stops
the container if any of them exits. The frontend has its own image
(`docker/frontend.Dockerfile`).

### Rules the design keeps

1. **Penelope is never written.** This is enforced three ways: a read-only DB
   role, `default_transaction_read_only=on` on every Penelope engine
   (`orion_core/db/engines.py`), and Penelope clients and repositories that have
   no write methods.
2. **The backend never runs pipeline code.** It reaches the pipeline only over
   HTTP (`PIPELINE_API_URL`), so a slow or crashing job can't take the API down.
3. **The pipeline API never does pipeline work.** It only inserts and reads
   rows in `pipeline_runs`. The worker is the only process that runs steps.
4. **One schema owner.** Only `orion_core` defines tables and migrations.
   Penelope's tables are declared on a separate `MetaData`, so Alembic can never
   touch them.
5. **Statement builders are shared, execution is not.** `orion_core/queries/`
   builds SQLAlchemy statements without running them. The async backend
   (asyncpg) and the sync pipeline (psycopg) both execute the same builders.

---

## Data model

### Penelope (source, read-only)

Declared by hand in `orion_core/models/penelope/penelope_tables.py`. The same
definitions work for the real Penelope (NER VPN) and `penelope2` (a Neon copy).

| Table       | Columns used                                    | Notes                                           |
| ----------- | ----------------------------------------------- | ----------------------------------------------- |
| `run`       | `id`, `time`                                    | `id` (uuid text) is Orion's `run_id`. `run."runId"` is a counter that is **not unique**, so Orion ignores it. |
| `data`      | `time`, `dataTypeName`, `runId`, `values[]`     | One row per reading. `runId` holds `run.id`. `values` is an unnamed float array (e.g. `[lat, lon]` for GPS). |
| `data_type` | `name`, `unit`                                  | Penelope's sensor list.                         |

### OrionDB (ours)

```mermaid
erDiagram
    runs ||--o{ pipeline_runs : "jobs for"
    runs ||--o| reference_lap : "picked lap"
    runs ||--o{ ideal_lap : "output of"
    runs ||--o{ estimated_car_state : "output of"
    runs ||--o{ laps : "output of"
    runs ||--o{ cleaned_data : "output of"
    laps ||--o{ lap_progress : "positions in"
    estimated_car_state ||--o| lap_progress : "percent of"
    sensors ||--o{ sensor_sources : "mapped from"
    sensors ||--o{ cleaned_data : "readings of"

    runs {
        string run_id PK
        timestamptz created_at
        timestamptz start_time
        timestamptz end_time
        string name
    }
    pipeline_runs {
        int id PK
        string run_id FK
        string step
        string status
        string error
        timestamptz queued_at
    }
    sensors {
        string sensor PK
        string unit
    }
    sensor_sources {
        string source_data_type_name PK
        string sensor FK
    }
    cleaned_data {
        string run_id PK
        timestamp time PK
        string sensor PK
        float_array values
    }
    estimated_car_state {
        string run_id PK
        timestamp time PK
        float latitude
        float longitude
    }
    laps {
        string run_id PK
        int lap_id PK
        timestamp start_time
        timestamp end_time
    }
    lap_progress {
        string run_id PK
        timestamp time PK
        int lap_id FK
        float lap_percent
    }
    ideal_lap {
        string run_id PK
        int point PK
        float latitude
        float longitude
        float lap_percent
    }
    reference_lap {
        string run_id PK
        int requested_lap_id
        int used_lap_id
    }
```

Every per-run output table references `runs` with `ON DELETE CASCADE`, and
`lap_progress` also cascades from its `laps` and `estimated_car_state` rows.
`pipeline_runs` doesn't cascade, so a run with jobs can't be deleted.

| Table                 | Written by                  | Purpose                                                          |
| --------------------- | --------------------------- | ---------------------------------------------------------------- |
| `runs`                | pipeline API (on enqueue), clean step (`start_time`/`end_time`), backend (`name`) | One row per Penelope run Orion has seen. The unit of work. |
| `pipeline_runs`       | pipeline API, worker        | The job queue and the job history (`queued` → `running` → `succeeded` / `failed`). |
| `sensors`             | `seed_sensors` script       | Orion's clean sensor names and units (`unit` is NULL if unitless). |
| `sensor_sources`      | `seed_sensors` script       | Maps each Penelope `dataTypeName` (the `raw_tag`) to a `sensor`. |
| `cleaned_data`        | clean step                  | Readings renamed to clean sensor names, GPS time corrected.      |
| `estimated_car_state` | state step                  | Estimated position on a 10 ms grid. Read by `GET /runs/{id}/state`. |
| `laps`                | lap step                    | Each lap's start and end ([lap_detection.md](lap_detection.md)). |
| `lap_progress`        | lap progress step           | Lap and lap percent of every estimated position ([lap_progress.md](lap_progress.md)). |
| `ideal_lap`           | lap progress step           | The ideal lap the percentages are measured along, one point per meter. |
| `reference_lap`       | backend (`requested_lap_id`), lap progress step (`used_lap_id`) | The lap the ideal lap is built from. |
| `graph_tab_profiles`  | backend (`/graph-tab-profiles`) | Named dashboard graph setups: `name` and `tabs` (JSONB). Names are unique ignoring case. |
| `graph_tab_shares`    | backend (`POST /graph-tab-shares`) | Frozen copies of a setup for share links (`?setup=<id>`). Never edited. |

`sensors` and `sensor_sources` are seeded from `orion_core/db/sensor_catalog.py`,
which is the source of truth for the mapping. Edit the catalog and re-run
`python -m orion_core.db.scripts.seed_sensors` (it upserts; `--prune` deletes
rows no longer in the catalog). The clean step refuses to run if
`sensor_sources` is empty.

**Naming used everywhere:** `run_id` is a run's id (Penelope `run.id`, a string).
`raw_tag` is Penelope's name for a sensor (`TPU/GPS/Location`). `sensor` is
Orion's clean name for it (`gps_location`).

---

## Pipeline

### Job lifecycle

```mermaid
sequenceDiagram
    participant UI as frontend
    participant B as orion-backend
    participant P as pipeline API
    participant DB as OrionDB
    participant W as worker

    UI->>B: POST /api/v1/pipeline/runs {run_id}
    B->>P: POST /runs
    P->>DB: upsert runs row, insert pipeline_runs (queued)
    Note over P,DB: 409 if the run already has a queued/running job
    P-->>B: 202 job
    B-->>UI: 202 job
    loop every 2 s
        W->>DB: claim oldest queued job (FOR UPDATE SKIP LOCKED) → running
    end
    W->>W: PipelineRunner.run(run_id, step)
    W->>DB: status = succeeded, or failed + error
    loop every 2 s while queued/running
        UI->>B: GET /api/v1/pipeline/runs
    end
```

`pipeline_runs` doubles as the queue, so there is no Redis or Celery.
`SKIP LOCKED` means several workers could run side by side without claiming the
same job, though Compose runs one. The frontend polls job status every 2 seconds
while any job is active. When a job finishes it refetches the run lists, and on
success it also drops that run's cached data.

A run counts as **processed** (it can be opened) once the clean step has set its
`start_time`, even if a later step failed (`select_processed_run_ids`). Processed
runs can be processed again.

A job can carry a `step`: the job then runs that step and every step after it.
The day panel uses this to re-run only `lap_progress_step` after a reference lap
is picked. The pipeline API rejects an unknown step with a 400.

The CLI also has `orion-pipeline run <run_id> [--from <step>]`
(`make pipeline-run RUN_ID=…` runs every step), which runs the pipeline in the
foreground and skips the queue. Use it for debugging and backfills.

### Steps

```mermaid
flowchart LR
    PEN[("Penelope<br/>data")]
    CLEAN["clean_step"]
    CD[("cleaned_data")]
    STATE["state_step"]
    ECS[("estimated_car_state")]
    LAP["lap_step"]
    LAPS[("laps")]
    PROG["lap_progress_step"]
    LP[("lap_progress,<br/>ideal_lap")]
    REF[("reference_lap")]

    PEN --> CLEAN --> CD --> STATE --> ECS --> LAP --> LAPS --> PROG --> LP
    ECS --> PROG
    REF <--> PROG
```

A step is a `PipelineStep` subclass (`steps/base_step.py`) that declares:

| Attribute        | Meaning                                                       |
| ---------------- | ------------------------------------------------------------- |
| `name`           | Registry key                                                  |
| `depends_on`     | Names of steps that must run first                            |
| `reads_from`     | `"penelope"` or `"oriondb"`. The runner hands it the matching client |
| `output_table`   | OrionDB table it writes                                       |
| `pagination_key` | Only for steps that page their input: the columns it's paged by. Together they must be unique |

and implements `extract` (yield input pages) and `transform` (pure pandas, no
I/O). The base class runs it as:

```
prepare(ctx)        delete this run's rows in output_table
for page in extract(ctx):
    write(transform(page, ctx))     COPY into output_table
```

Steps register themselves with `@register_step` and are imported in
`steps/__init__.py`. `PipelineRunner.run(run_id, start_step)` runs them in
topological order of `depends_on` (`graphlib.TopologicalSorter`): all of them, or
`start_step` and every step after it in that order. Each step gets a `RunContext`
(the `run_id` plus per-run config, `gps_time_offset_s`) instead of a
bare id, so new per-run settings don't change every step's signature. Step
tunables live in a frozen config dataclass next to each step (`LagTrackerConfig`,
`UKFConfig`, `LapConfig`, the constants in `lap_progress_utils.py`), not in
`Settings`.

The design choices behind this:

- **Steps talk through tables, not DataFrames.** Each step writes its output to
  OrionDB and the next step reads it back. Any step can be re-run alone, and
  each intermediate result can be inspected with SQL.
- **Big inputs are paged.** The clean step reads Penelope with keyset pagination
  (`BaseClient.iter_pages`), `PIPELINE_PAGE_SIZE` rows at a time (default
  100,000), each page on its own short connection. Keyset paging costs the same
  on every page, unlike `OFFSET`. The later steps need the whole path at once
  (smoothing, finding the start/finish line, picking the ideal lap), so they read
  the run as one page (`_read_whole_run`): a few columns, a few MB for a normal
  run.
- **Re-runs replace, they don't duplicate.** `prepare` deletes the run's
  previous output before the first page is written.
- **Writes use Postgres `COPY`** (`OrionDBClient.append`), one transaction per
  page.
- **Steps never open sessions.** All DB access goes through
  `PenelopeClient` (read-only) or `OrionDBClient` (the only writer), which
  speak DataFrames.

### Clean step (`steps/clean_step/`)

Reads Penelope `data` for one run and writes `cleaned_data`.

1. `prepare` loads the `raw_tag → sensor` map from `sensor_sources` (and fails if
   it's empty), then measures the run's GPS lag (below). Only then does it clear
   the run's `cleaned_data` and its `start_time`/`end_time`, so a re-run that fails
   here leaves the previous output in place.
2. `extract` pages through the run's readings ordered by `(time, raw_tag)`,
   pulling **only tags in the map**. Unmapped tags never leave Penelope.
3. `transform` renames each `raw_tag` to its `sensor` (an unmapped tag at this
   point is treated as a bug and raises), and **subtracts** the GPS lag from
   the timestamps of GPS-lagged sensors (`gps_lagged` in `sensor_catalog`),
   because GPS lags the other sensors: corrected time = Penelope time - lag.
   Rows that the shift lands on an already-written `(time, sensor)` are dropped,
   so the primary key never rejects a page.
4. After the last page, `run` writes the run's `start_time`/`end_time` (the first
   and last cleaned reading, or every reading's span if nothing was mapped).

The GPS lag is measured once per run, before any page is cleaned, by comparing
`TPU/GPS/GroundSpeed` with `VCU/CarState/speed` in a sliding window
(`gps_lag.py`, tunables in `gps_lag_config.py`). The result is a table of
constant-lag segments; `GPS_TIME_OFFSET_S` (default 3 s) is the lag where it
can't be measured.

Unit conversion and outlier rejection are not done yet. Values are stored in the
units listed in the catalog.

### State estimation (`steps/state_estimation/`)

Reads the run's `gps_location`, `vcu_speed` and `vcu_imu_gyro` from
`cleaned_data` (whole run, one page) and writes `estimated_car_state`: the car's
position on a 10 ms grid (100 Hz) while the filter runs. The table has only
position (`latitude`, `longitude`).

The method is an Unscented Kalman Filter (`UKFRunner`, `kalman_filter.py`) with a
constant turn rate and acceleration motion model (`ctra_model.py`), followed by
Unscented RTS smoothing (`urts_smoother.py`). Smoothing is possible because runs
are processed after the fact, so later readings refine earlier estimates. The
filter starts from two GPS fixes, restarts after a silence longer than 1 s, and
holds a parked car still. If it never starts, the step raises
`StateEstimationError` and the job fails with that message. Tunables are in
`state_model_config.py`. The reasoning for the method is in
[sensor_fusion_method_selection_report.md](sensor_fusion_method_selection_report.md);
`services/pipeline/scripts/tune_ukf.py` was used to tune the noise settings.

### Lap detection and lap progress

`lap_step` splits `estimated_car_state` into laps at an automatically found
start/finish line ([lap_detection.md](lap_detection.md), validated in
[lap_validation/](lap_validation/README.md)). `lap_progress_step` then gives every
position a 0-100% lap percent along an ideal lap, so laps can be compared at the
same point on track ([lap_progress.md](lap_progress.md)).

---

## Backend (`services/backend`)

An async FastAPI app (SQLAlchemy async + asyncpg). Every route is under
`/api/v1` and documented at `/docs`. Each resource is split into layers:

```
route  →  service  →  repository  →  orion_core query builder
HTTP      rules,      runs the        builds the statement
only      domain      statement,
          errors      returns rows/None
```

- **Transactions:** `get_orion_db` commits once per request, and repositories
  only flush. Routes take it as `OrionDb` (`scope="function"`), so the commit
  happens before the response is sent and a client that refetches right after a
  write never reads stale data. Penelope sessions never commit.
- **Errors:** services raise domain exceptions (`core/exceptions.py`), and
  `core/exception_handlers.py` maps them to HTTP with one `ErrorResponse`
  shape: `NotFoundError` → 404, `ConflictError` → 409,
  `InvalidParameterError` → 422, `UpstreamError` → 502,
  `ServiceUnavailableError` → 503, any other `DomainError` → 400.
- **Penelope is optional and fallible.** If `PENELOPE_DATABASE_URL` is unset,
  Penelope-only routes return 503. If Penelope is unreachable (e.g. off VPN),
  they return 502. `GET /runs` uses Penelope only to add `run_time`, and gives
  up after 3 s, returning the list without it.

| Route                                   | Reads                         |
| --------------------------------------- | ----------------------------- |
| `GET /health`                           | none                          |
| `GET /runs[?processed=true]`            | OrionDB `runs` (+ Penelope `run.time`, best effort) |
| `GET /runs/{run_id}`, `DELETE /runs/{run_id}` | OrionDB `runs` (delete is a 400 while jobs reference the run) |
| `PATCH /runs/{run_id}` `{name}`         | OrionDB `runs.name`; `null` or blank clears it, 409 if another run has it (ignoring case) |
| `GET /runs/{run_id}/laps`               | OrionDB `laps`                |
| `GET /runs/{run_id}/laps/summary`       | OrionDB `laps` (count, fastest) + `reference_lap` |
| `GET /runs/{run_id}/ideal-lap`          | OrionDB `ideal_lap` (404 if none) |
| `PUT /runs/{run_id}/reference-lap` `{requested_lap_id}` | OrionDB `reference_lap` ([lap_progress.md](lap_progress.md)) |
| `GET /penelope/runs`                    | Penelope `run`, each flagged `processed` from OrionDB |
| `GET /sensors`                          | Penelope `data_type`          |
| `GET /runs/{run_id}/sensors/data?sensors=&start=&end=` | Penelope `data` (by `raw_tag`). Lagged GPS sensors are time-corrected: from OrionDB `cleaned_data` once the run is cleaned, else by `GPS_TIME_OFFSET_S` |
| `GET /runs/{run_id}/laps/sensors/data?sensors=&lap_ids=&start_percent=&end_percent=` | The same readings for each lap's lap percent window, each tagged with a `lap_percent` from OrionDB `lap_progress` |
| `GET /runs/{run_id}/state?start=&end=`  | OrionDB `estimated_car_state`, with each position's `lap_percent` |
| `/graph-tab-profiles` (`GET`, `POST`, `GET/PATCH/DELETE /{id}`, `PUT /{id}/tabs`) | OrionDB `graph_tab_profiles`; `PUT …/tabs` replaces the whole list |
| `POST /graph-tab-shares`, `GET /graph-tab-shares/{id}` | OrionDB `graph_tab_shares` |
| `POST /pipeline/runs`, `GET /pipeline/runs`, `GET /pipeline/runs/{id}` | forwarded to the pipeline API |

The time-series routes require `start` and `end` (or lap ids), so a single
request can't pull a whole run by accident. They don't downsample yet.

---

## Frontend (`frontend/`)

React 19 + TypeScript on Vite. TanStack Router (routes in code, in
`src/router.tsx`), TanStack Query for server state, Zustand for UI state, axios,
and zod. Every response is validated against a schema in `src/schemas/`, and
those schemas mirror the backend's Pydantic models.

| Route                    | View             | What it does                                               |
| ------------------------ | ---------------- | ---------------------------------------------------------- |
| `/`                      | –                | Redirects to `/runs`.                                      |
| `/runs`                  | `RunsView`       | Merges Penelope runs, OrionDB runs and pipeline jobs, with a status per run, onto a month calendar. A side panel lists the selected day's runs, with search, rename, lap stats, the reference lap picker, and Queue/Re-run. Selection in `?month=&day=&run=`. |
| `/runs/$runId/dashboard` | `DashboardView`  | The lap strip and track map beside the sensor charts (graph tabs from a saved profile, or a `?setup=` share). With laps and lap percents ("lap mode"), picked laps are plotted against lap percent instead of time. |
| `/components`            | `ComponentsView` | Dev builds only: a gallery of `components/ui` ([README](../frontend/src/components/ui/README.md)). |

How the dashboard handles data:

- **The URL holds durable selection** (`?t=` time window, `?p=` lap percent
  window, `?laps=`, `?lap=` active lap, `?view=` graph tab), so views can be
  linked and reloaded. **A per-run Zustand store holds transient interaction**
  (hover time and lap percent, the dragged car, a brush being dragged,
  the GPS overlay toggle, the last zoom step), and is recreated when the run
  changes.
- **Panels read data through `features/dashboard/data/useDashboardData.ts`**,
  choosing a scope (`overview` = whole run, `detail` = committed window) rather
  than passing time ranges. Panels asking for the same scope share one request
  and one cache entry.
- **Run data is cached as immutable.** It changes only when the run is
  reprocessed, and the pipeline hooks invalidate it explicitly then. So it has
  `staleTime: Infinity` and structural sharing is off, because time axes are
  parsed into `Float64Array`s that would be expensive to deep-compare.
- **No CORS:** the browser calls relative `/api/...` URLs. Vite proxies them to
  `API_PROXY_TARGET` in development, and nginx forwards them to `backend:8000` in
  Docker.

---

## Known gaps

Things that are missing or behave in surprising ways in the current code:

- **A crashed worker leaves its job `running` forever.** There's no heartbeat or
  timeout, so the run can't be queued again (409) until the row is fixed by hand.
- **Failed jobs leave partial output.** The old rows are deleted and each page is
  committed separately, so a job that fails midway leaves a partly written
  table until the run is processed again.
- **`pipeline_runs` only records `queued_at`.** There are no start or finish
  times and no per-step progress. Progress streaming (SSE) is a TODO.
- **Jobs are only created by hand.** The worker doesn't yet watch Penelope for
  new runs and queue them automatically.
- **No downsampling** on `/state` or `/sensors/data`. A whole-run request at
  100 Hz returns every row.
- **CI doesn't run the tests.** `services/*/tests/` have unit tests for the
  steps, the worker, the pipeline API and the backend services (`make test`), but
  CI runs only lint, format, docstring, type and migration checks.
