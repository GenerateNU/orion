# Lap progress

Every point the car drove gets a **lap percentage**: how far round the lap it was,
from 0% at the start/finish line to 100% back at it. The same spot on track reads
the same percentage on every lap, so laps can be compared side by side ("lap 4 was
slower than lap 6 at 40%") no matter how long each one took.

## The whole flow

```
state_step          estimated_car_state: where the car was, 100 times a second
   │
lap_step            laps: when each lap starts and ends (docs/lap_detection.md)
   │
lap_progress_step   1. pick the laps the ideal lap can come from (or the user's pick)
   │                2. pick the ideal lap from them
   │                3. measure every point along the ideal lap
   ▼
lap_progress        run_id, time, lap_id, lap_percent (0-100, never NULL),
                    for every position of every run with laps
   │
backend             GET /runs/{id}/laps/sensors/data?lap_ids=3&lap_ids=5
                    gives every sensor reading its lap_percent
```

The step trusts its input: it doesn't filter out points it thinks are bad. Every
position gets a percentage, and odd input gives odd percentages.

## 1. Pick the laps

The ideal lap is picked from every lap except:

| Left out | Why |
| --- | --- |
| The first lap | It includes the drive before the first crossing (the pits). |
| The last lap | It stops wherever the run stops. |
| A lap longer than 1.5 × the median lap | Two laps merged by a missed crossing. It would win the medoid (it covers the track twice) and double the ideal lap's length. |

A run with 1 or 2 laps has no lap left, so its ideal lap is instead the lap that
**drove furthest**, used as driven: not closed into a loop and not smoothed (see
section 2). That lap is measured along itself, so it reads 0% to 100%. With 2 laps,
the other lap is measured along it and usually doesn't. Steps faster than 40 m/s
(`MAX_SPEED_MPS`) are GPS jumps and don't count as driving. A car that never drove
more than a few meters has no lap to measure along, so every point reads 0%.

## 2. Pick the ideal lap

The ideal lap is the ruler every lap is measured with. Each lap is redrawn with a
point every 1 m from the start/finish line, so every meter of track counts equally,
however fast the car went. The ideal lap is the **medoid**: the lap the other laps'
points are closest to, on average. It is then **lightly smoothed** (a closed spline
that may move it about 0.25 m RMS), which irons out GPS jitter.

We compared rulers on three runs, by how much the percentage at the same corner
differs between laps (lower is better):

| Run | Median-time lap | Medoid | Smoothed medoid (used) |
| --- | --- | --- | --- |
| 80a58216 | 0.30% | 0.61% | **0.25%** |
| 212c3dc4 | 5.30% | 2.04% | **1.31%** |
| 3adaad41 | 0.77% | 0.62% | **0.47%** |

### A lap the user picked

A user can pick the lap to build the ideal lap from instead (`reference_lap`
`requested_lap_id`). The step uses it however unusual it is, even the first or last
lap. Like an automatic pick, it's closed into a loop and smoothed if the run has 3+
laps, and used as driven otherwise. A partial lap closed into a loop gets a line
straight back from where it ended to where it started, so it's usually a worse
ruler.

If the run has no such lap (a later lap step renumbered the laps), or the lap is too
short to measure along, the step falls back to the automatic pick and logs a
warning. The job doesn't fail. The user's pick is kept, so the dashboard can show
that it wasn't used.

## 3. Measure every point

- **Matching.** Each point is matched to its nearest ideal lap point, where heading
  counts too (each unit of heading difference counts as 10 m), so the far side of a
  hairpin, driven the other way, never matches. The point is then placed along the
  ideal lap's direction there, so the distance changes smoothly.
- **Never backwards.** Within a lap the percentage only goes up. A lap's first point
  more than half a lap "ahead" is really just before the line, so it reads 0%. The
  percentage is capped at 100, so a merged lap reads 100% for its second loop.
- **Impossible jumps don't count.** A match further ahead than the car could have
  driven since the lap's last progress (40 m/s × the time, plus 10 m) is a bad match,
  so that point keeps the previous percentage.

## 4. Where it is stored

The step's own table, `lap_progress`: one row per `estimated_car_state` row (same
`run_id` and `time`), with the `lap_id` the point falls in and its `lap_percent`.
A run with no `laps` rows gets no rows. A point belongs to the lap whose
`[start_time, end_time)` contains it, and the last lap also includes its end, so
the run's final point isn't left out (`assign_lap_ids`).
The ideal lap itself goes in `ideal_lap`: one row per point (`run_id`, `point`
numbered round the loop from the start/finish line, `latitude`, `longitude`,
`lap_percent`), one every meter. The step writes both tables: `prepare` deletes the
run's rows in each, `transform` computes them, `write` appends them, so a re-run
replaces them. A run with fewer than 3 laps gets `lap_progress` rows but no
`ideal_lap` rows: its ideal lap is an open path (the lap as driven), and the
dashboard draws the ideal lap as a closed loop, which would add a false line from
its end back to its start.

`reference_lap` has one row per run, and each column has one writer:

| Column | Written by | Meaning |
| --- | --- | --- |
| `requested_lap_id` | the backend, when a user picks a lap | the user's pick; NULL means automatic |
| `used_lap_id` | this step | the lap the ideal lap was built from; NULL if there's no ideal lap |

`prepare` sets `used_lap_id` to NULL (the old ideal lap is gone) and `write` sets it
to the lap it used, creating the row if needed. The step never deletes the row or
changes `requested_lap_id`, so a re-run keeps the user's pick. When
`requested_lap_id` is set and differs from `used_lap_id`, the pick wasn't used.

## 5. Backend

The percentages are on positions (OrionDB), but graphs need them on sensor readings
(Penelope), which have their own timestamps. The backend only matches the two by
time; it computes and stores nothing.

`GET /runs/{run_id}/laps/sensors/data?sensors=...&lap_ids=3&lap_ids=5&start_percent=40&end_percent=80`
returns one response per lap, in the order given (the percents default to the whole
lap). It reads `lap_progress` once for all the laps. Each lap's window is its first
and last position in the range; the readings in it are read from Penelope as usual,
and each reading gets the `lap_percent` of the position nearest in time (after the
GPS time offset). A lap with no position in the range comes back with empty
series and a null `start` and `end`; if none of the requested laps has one, it's
a 404.

The time-based `GET /runs/{run_id}/sensors/data` is unchanged.

`GET /runs/{run_id}/ideal-lap` returns the ideal lap itself, for the dashboard's
track map to draw: `[lat, lon]` every meter round the loop, each with its lap
percent. It reads the step's `ideal_lap` rows (`select_ideal_lap`), so it's exactly
the line the step measured along. 404 for a run with no rows: fewer than 3 laps, or
not processed by the lap progress step since `ideal_lap` was added.

### Picking the reference lap

`PUT /runs/{run_id}/reference-lap` with `{"requested_lap_id": 4}` (or `null` for
automatic) saves the user's pick to `reference_lap.requested_lap_id` and returns the
row. 404 for an unknown run, 422 for a lap the run doesn't have (any of its laps is
allowed, even the first or last). It only saves: nothing is rebuilt until the lap
progress step runs again.

So the frontend applies a pick with two requests: the `PUT`, then, once it has
returned, `POST /pipeline/runs` with `{"run_id": ..., "step": "lap_progress_step"}`.
The `PUT` commits before it responds, so the step always reads the new pick. One
request that saves and queues would either commit inside a service (against the
one-commit-per-request rule) or let the worker start the job before the commit and
read the old pick. If the second request fails (409: the run already has a job; 502:
the pipeline is unreachable), the pick stays saved but not applied, and the panel
offers to apply it.

`GET /runs/{run_id}/laps/summary` reports both columns, `requested_lap_id` and
`used_lap_id`, for the calendar's day panel. Its reference lap button
(`ReferenceLapPicker`) says which lap is used, e.g. "Reference: Lap 5 (auto)", and a
note explains when the pick isn't the lap used: not applied yet (with Apply), or a
lap the run no longer has. A run the step hasn't processed since `reference_lap`
was added has no lap used yet, so its button just says "Reference: Auto".

## Constants

At the top of `lap_progress_utils.py`. They are starting values, checked on a
handful of runs.

| Constant | Value | What it does |
| --- | --- | --- |
| `SPACING_M` | 1.0 | Distance between the ideal lap's points |
| `SMOOTHING_M` | 0.25 | How far smoothing may move the ideal lap (RMS) |
| `MAX_LAP_LENGTH_RATIO` | 1.5 | Longest lap that may be the ideal lap, × the median |
| `HEADING_WEIGHT_M` | 10.0 | How much heading counts when matching |
| `MAX_SPEED_MPS` | 40.0 | Fastest the car can go, for the jump check |
| `JUMP_MARGIN_M` | 10.0 | Slack in the jump check |

## Limitations

- In a run with 2 laps, the other lap is measured along the one that drove
  furthest, which may include the pits or stop partway round, so it usually
  doesn't read 0-100%.
- Pit, pre-lap and stopped points still get a percentage (from the nearest track
  position), so they look odd in % charts.
- Backend readings after a data gap take the nearest position's percentage, however
  far away in time.
- If lap detection merges most laps of a run, the median lap is itself a merged lap
  and merged laps can be chosen.
- With one usable lap, that lap is the ideal lap, however unusual it is.
- Laps on very different lines (for example cutting across the infield) match less
  well.

## Code

| Where | What |
| --- | --- |
| `services/pipeline/src/orion_pipeline/steps/lap_progress_step/` | The step (`lap_progress_step.py`) and its helpers (`lap_progress_utils.py`): building the ideal lap and measuring every position along it |
| `packages/orion_core/src/orion_core/models/orion/lap_progress_model.py`, `ideal_lap_model.py` | The `lap_progress` and `ideal_lap` tables |
| `services/backend/src/orion_backend/services/sensor_service.py` | `get_lap_sensor_data` |
| `services/backend/src/orion_backend/services/ideal_lap_service.py` | `GET /runs/{run_id}/ideal-lap` |
| `packages/orion_core/src/orion_core/models/orion/reference_lap_model.py` | The `reference_lap` table |
| `services/backend/src/orion_backend/services/reference_lap_service.py` | `PUT /runs/{run_id}/reference-lap` |
| `frontend/src/components/runs/ReferenceLapPicker.tsx`, `frontend/src/utils/referenceLap.ts` | The day panel's reference lap button and picker, and its wording |
| `services/pipeline/tests/test_lap_progress_utils.py`, `test_lap_progress_step.py`, `services/backend/tests/test_sensor_lap_percent.py`, `test_ideal_lap.py`, `test_reference_lap.py` | Tests |
