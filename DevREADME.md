# orion: developer guide

Technical documentation for working on Orion. For what the application is and
does, see [README.md](README.md).

Orion is a uv workspace monorepo with one shared Python package, two Python
services, and a frontend, all run locally with Docker Compose.

```
packages/orion_core/   shared Python: settings, DB models + migrations, queries
services/backend/      main API (orion_backend)
services/pipeline/     pipeline API + worker (orion_pipeline)
frontend/              React app
docker/                backend + frontend Dockerfiles, entrypoint.sh, nginx.conf
docs/                  design notes (ARCHITECTURE.md, …)
pyproject.toml         uv workspace root and shared ruff/mypy/pytest config
docker-compose.yml     the local stack
Makefile               shortcuts (`make help`)
```

## Running with Docker

```bash
cp .env.example .env        # fill in PENELOPE_DATABASE_URL (see "Configuration")
docker compose up --build
```

The container seeds the sensor catalog on every start (an idempotent upsert), so there's
no separate seed step. To prune rows no longer in the catalog, run
`docker compose exec orion python -m orion_core.db.scripts.seed_sensors --prune`.

| Service    | URL                                     | What it is                                         |
| ---------- | --------------------------------------- | -------------------------------------------------- |
| `frontend` | http://localhost:3000                   | Built frontend on nginx; forwards `/api/*` to `backend` |
| `backend`  | http://localhost:8100 (+ `/docs`)       | Backend, pipeline API and pipeline worker          |
| `orion-db` | `localhost:5434`                        | Local OrionDB (Postgres 16)                        |

On start, `backend` runs `alembic upgrade head` and seeds the sensor catalog, then
launches the backend (port 8000), the pipeline API (localhost:8200, internal only) and the pipeline worker via [docker/entrypoint.sh](docker/entrypoint.sh). If
any of them exits, the container stops.

Nothing is bind-mounted and nothing hot-reloads: rebuild with
`docker compose up --build` after changing code. For hot reload, use `make dev`: it
keeps the DB in Docker and runs the frontend (http://localhost:3000), backend
(:8100), pipeline API (:8200) and worker locally. Ctrl+C stops them all. It uses
the local DB on `localhost:5434` unless you pass `DEV_DATABASE_URL=...`. The worker
still doesn't reload, so restart `make dev` after changing pipeline code.

Run `make help` for the full list of shortcuts (`make up`, `make logs`, `make migrate`, `make quality`, …).

## Architecture

In Docker, the backend, pipeline API and worker share the `backend` container, and
the `frontend` container's nginx forwards `/api/*` to it. With `npm run dev`, Vite
proxies `/api/*` to the backend instead.

```
                 ┌──────────────┐   /api/*
   browser ────► │   frontend   │ ─────────────────────────┐
                 └──────────────┘                          ▼
                                                 ┌───────────────────┐
                                                 │   orion-backend   │  async FastAPI
                                                 └───────────────────┘
                     reads/writes  │   read-only │       │ HTTP: trigger / status
                                   ▼             ▼       ▼
                           ┌──────────┐  ┌──────────┐  ┌──────────────────────┐
                           │ OrionDB  │  │ Penelope │  │ orion-pipeline-api   │
                           └──────────┘  └──────────┘  └──────────────────────┘
                              ▲  ▲            │               │ INSERT queued job
              pipeline_runs   │  │ writes     │ reads         ▼
              (job queue) ────┘  │ outputs    │        pipeline_runs table
                                 │            ▼               │ claim (SKIP LOCKED)
                           ┌─────────────────────────────┐    │
                           │   orion-pipeline-worker     │ ◄──┘
                           │   steps: clean → … (DAG)    │  sync, pandas
                           └─────────────────────────────┘
```

### Databases

- **Penelope** is NER's Postgres database of every published sensor reading
  (`run`, `data`, `data_type` tables). Orion only ever **reads** it, and that is
  enforced three ways: a read-only role, `default_transaction_read_only=on` on
  every engine, and clients with no write methods. `PENELOPE_DATABASE_URL` points
  at either the real Penelope (needs the NER VPN) or `penelope2`, a Neon copy with
  the same schema. No code changes are needed to switch.
- **OrionDB** is our database and holds everything we derive. Its schema is owned by
  `orion_core` and migrated with Alembic.

| OrionDB table         | Contents                                                              |
| --------------------- | --------------------------------------------------------------------- |
| `runs`                | One row per Penelope run (`run_id`), the unit of pipeline work        |
| `pipeline_runs`       | Pipeline jobs: the job queue *and* their history (status, error, timestamps) |
| `sensors`             | Our clean sensor names and units                                      |
| `sensor_sources`      | Maps each Penelope `raw_tag` (`dataTypeName`) to a sensor             |
| `cleaned_data`        | Output of the clean step: `run_id, time, sensor, values`              |
| `estimated_car_state` | Output of state estimation: `run_id, time, latitude, longitude`      |
| `laps`                | Output of the lap step: `run_id, lap_id, start_time, end_time`        |
| `lap_progress`        | Output of the lap progress step: `run_id, time, lap_id, lap_percent`  |
| `graph_tab_profiles`  | Named dashboard graph setups: `id, name, tabs` (JSONB); names unique ignoring case |
| `graph_tab_shares`    | Frozen copies of a setup for share links (`?setup=<id>`): `id, tabs`; never edited |

Naming: **`run_id`** (a string) identifies a run everywhere. **`raw_tag`** is Penelope's
name for a sensor, and **`sensor`** is our cleaned name for it.

### `packages/orion_core`: shared code

Both services import this package. Neither service defines its own tables.

```
packages/orion_core/
├── alembic.ini, alembic/       THE only migrations
└── src/orion_core/
    ├── settings.py             Settings, read from env / .env (get_settings())
    ├── db/engines.py           make_async_engine / make_sync_engine (read_only=True for Penelope)
    ├── db/sensor_catalog.py    raw_tag → sensor + unit mapping (source of truth for seeding)
    ├── db/scripts/seed_sensors.py   upserts sensors + sensor_sources from the catalog
    ├── models/orion/           SQLAlchemy models, one per file, on Base.metadata
    ├── models/penelope/        Penelope tables on a SEPARATE MetaData, so Alembic never sees them
    ├── queries/                SELECT/INSERT builders shared by the async backend and the sync pipeline
    └── schemas/                Pydantic schemas shared by both services (pipeline jobs)
```

### `services/backend`: the API (`orion_backend`)

This is an async FastAPI app (SQLAlchemy async + asyncpg). All routes live under `/api/v1` and are
documented at `/docs`. Each entity has one file per layer:

```
routes/        HTTP only: params, response_model, status codes      *_route.py
services/      business rules, raises domain errors (NotFoundError…) *_service.py
repositories/  runs the shared query builders, returns models/None   *_repository.py
schemas/       Pydantic request/response models                      *_schema.py
core/          engines + session dependencies, exception → ErrorResponse mapping, OpenAPI conventions
```

`get_orion_db` commits once per request, so repositories never commit. Penelope
sessions never commit. If `PENELOPE_DATABASE_URL` is unset, routes that need
Penelope return 503, and the run list just omits Penelope's run times.

| Route                               | Source        |
| ----------------------------------- | ------------- |
| `GET /health`                       | none          |
| `GET /runs`, `GET/DELETE /runs/{run_id}` | OrionDB  |
| `GET /penelope/runs`                | Penelope, each run flagged `processed` |
| `GET /sensors`                      | Penelope      |
| `GET /runs/{run_id}/sensors/data`   | Penelope      |
| `GET /runs/{run_id}/laps/sensors/data` | Penelope, windowed by lap percent, each reading tagged with its `lap_percent` from OrionDB `lap_progress` |
| `GET /runs/{run_id}/state`          | OrionDB `estimated_car_state` |
| `/graph-tab-profiles` (`GET`, `POST`, `GET/PATCH/DELETE /{id}`, `PUT /{id}/tabs`) | OrionDB `graph_tab_profiles`; `PUT …/tabs` replaces the whole list |
| `POST /graph-tab-shares`, `GET /graph-tab-shares/{id}` | OrionDB `graph_tab_shares` |
| `POST/GET /pipeline/runs`, `GET /pipeline/runs/{id}` | forwarded to the pipeline API |

The backend **never runs pipeline code**. It reaches the pipeline over HTTP (`PIPELINE_API_URL`).

### `services/pipeline`: data processing (`orion_pipeline`)

All three entry points are in one CLI, `orion-pipeline`:

| Command                          | What it does                                                       |
| -------------------------------- | ------------------------------------------------------------------ |
| `orion-pipeline api`             | Thin async FastAPI app: enqueue a job, list/get jobs. Never runs pandas. |
| `orion-pipeline worker`          | Sync loop: claim the oldest queued job, run its steps, mark it finished/failed |
| `orion-pipeline run <run_id> [--from <step>]` | Run the pipeline for one run in the foreground (debugging, backfills); `--from` starts at that step. `make pipeline-run RUN_ID=…` |

```
api/       trigger/status API (pipeline_api.py + routes/)
jobs/      JobQueue: the pipeline_runs table used as a queue (no Redis/Celery)
worker/    PipelineWorker: claim → run → finish
runner/    PipelineRunner: builds DB clients, runs steps in dependency order; RunContext
clients/   sync, DataFrame-speaking DB access (PenelopeClient read-only, OrionDBClient read/write)
steps/     PipelineStep base class, step registry (DAG), and one folder per step
```

How a job flows:

1. The frontend calls `POST /api/v1/pipeline/runs`, the backend forwards it to the pipeline API, and
   the pipeline API inserts a `queued` row into `pipeline_runs`. If the run
   already has a queued or running job, it returns 409 instead.
2. The worker claims the job with `SELECT … FOR UPDATE SKIP LOCKED` and marks it `running`.
3. `PipelineRunner` runs the steps in topological order: all of them, or, if the job
   has a `step`, that step and every step after it (`run_from`).
4. The job is marked `succeeded`, or `failed` with the error message. The frontend polls its status.

**Steps** subclass `PipelineStep` and are registered with `@register_step`. Each
step runs `prepare` (by default it deletes the run's old output, so re-runs are
idempotent), then `extract` → `transform` → `write` one page at a time
(`PIPELINE_PAGE_SIZE` rows), so a run never has to fit in memory. Steps never
hand DataFrames to each other. Each step writes its output table, and the next
step reads that table back, so any step can be re-run on its own.

Re-running a step always re-runs the steps after it too, since they read its
output. The dashboard's **Run pipeline** button re-runs everything; to start
from a later step, `POST /runs` with `{"run_id": …, "step": "state_step"}` or use
`orion-pipeline run <run_id> --from state_step`.

| Step         | Reads                  | Writes                | Status          |
| ------------ | ---------------------- | --------------------- | --------------- |
| `clean_step` | Penelope `data`        | `cleaned_data`        | Done: maps `raw_tag` → sensor via `sensor_sources`, applies GPS time offset |
| `state_step` | `cleaned_data`         | `estimated_car_state` | Done: UKF + smoother position estimates |
| `lap_step`   | `estimated_car_state`  | `laps`                | Done: see [docs/lap_detection.md](docs/lap_detection.md) |
| `lap_progress_step` | `estimated_car_state`, `laps` | `lap_progress` | Done: see [docs/lap_progress.md](docs/lap_progress.md) |

To add a step, create `steps/<name>_step/<name>_step.py`, set `name`, `depends_on`,
`reads_from`, `output_table` and `pagination_key`, decorate the class with
`@register_step`, and import it in `steps/__init__.py`.

### `frontend/`

React 19 + TypeScript on Vite, with TanStack Router (routes defined in code in
`src/router.tsx`), TanStack Query (server state), Zustand (UI state), axios, and
zod (every response is validated against a schema in `src/schemas/`, which mirrors
the backend's Pydantic schemas).

```
src/api/         axios client (baseURL /api/v1), query keys, query options
src/schemas/     zod schemas for every backend response
src/hooks/       one data hook per resource (useRuns, usePipelineRuns, …)
src/views/       route-level pages (RunsView)
src/features/    larger features with their own state (dashboard/)
src/components/  layout/, ui/, runs/, plus shared Loading/Empty/Error states
src/utils/       apiUrls (every backend path), formatting, time helpers
```

The browser only ever calls relative `/api/...` URLs. Vite's dev server proxies
them to `API_PROXY_TARGET`, and in Docker nginx forwards them to `backend:8000`
([docker/nginx.conf](docker/nginx.conf)). This means the backend needs no CORS
setup.

## Configuration

All variables go in the repo-root `.env`, which is shared by every service and the frontend. See `.env.example`.

| Variable                 | Default                         | Purpose                                         |
| ------------------------ | ------------------------------- | ----------------------------------------------- |
| `ORION_DATABASE_URL`     | local `orion-db` container      | OrionDB. Set it to use Neon instead.            |
| `PENELOPE_DATABASE_URL`  | unset (Penelope features off)   | Real Penelope (VPN) or penelope2 (Neon)         |
| `PIPELINE_API_URL`       | `http://localhost:8200`         | Where the backend reaches the pipeline API (compose sets it) |
| `PIPELINE_PAGE_SIZE`     | `100000`                        | Max rows per page in each pipeline step         |
| `GPS_TIME_OFFSET_S`      | `3`                             | Fallback GPS lag (s), **subtracted** from GPS timestamps when the clean step can't measure it, or the run isn't cleaned yet |
| `API_PROXY_TARGET`       | `http://localhost:8100`         | Where Vite forwards `/api` (`npm run dev` only) |

## Development without Docker

Requires [uv](https://docs.astral.sh/uv/) (Python 3.13) and Node 22+.

```bash
make install                       # uv sync: every workspace package into .venv
docker compose up -d orion-db      # or point ORION_DATABASE_URL at any Postgres
# ORION_DATABASE_URL=postgresql://orion:orion@localhost:5434/orion in .env
make migrate
uv run uvicorn orion_backend.main:app --port 8100 --reload
uv run orion-pipeline api --reload  # :8200
uv run orion-pipeline worker
cd frontend && npm install && npm run dev
```

### Migrations

Models live in `packages/orion_core/src/orion_core/models/orion/`. A new model
must be imported in `models/orion/__init__.py`, or Alembic won't see it.

```bash
make migration    # autogenerate from model changes (prompts for a name)
make migrate      # apply
```

### Code quality and CI

| Check | Locally | CI (`.github/workflows/`) |
| ----- | ------- | ------------------------- |
| ruff lint + format, pydoclint (Google-style docstrings) | `make lint`, `make format-check` | `BackendCI.yml` → `lint-services` |
| mypy (strict) | `make typecheck` | `BackendCI.yml` → `typecheck-services` |
| pytest (`services/*/tests`) | `make test` | not yet run in CI |
| ESLint, `tsc` + Vite build | `npm run lint`, `npm run build` | `FrontendCI.yml` → `lint-and-build` |

`make quality` runs all four Python checks, and `make format` auto-fixes what it
can. Backend CI runs on changes to `packages/`, `services/`, the root
`pyproject.toml`, `uv.lock` or `docker-compose.yml`. Frontend CI runs on changes
to `frontend/`.

There are no service tests yet, so `make test` (and therefore `make quality`)
fails ("no tests ran", exit code 5). When you add the first test under
`services/<name>/tests/`, add a pytest job to `BackendCI.yml` too.
