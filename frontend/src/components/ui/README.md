# components/ui

Shared components built from the Figma
[Orion Style Guide – Component Library](https://www.figma.com/design/4DzK4qZdEbcNHk69953HiL)
("Hi-fi Components" page). Use these instead of styling raw `<button>`, `<input>`… in a page.

- **Tokens:** every color, size, radius, shadow and text style comes from `styles/global.css`.
  Never hard-code a color; if Figma has one that's missing, add it there as a token.
- **Icons:** [lucide-react](https://lucide.dev/icons), the set the Figma icons are drawn from.
  Inside a component an icon is sized by that component; standalone, pass `size={20}`.
- **Overlays** (Menu, Modal, Select, Tooltip, Toast) are [Radix UI](https://www.radix-ui.com/primitives),
  so focus, keyboard and screen reader handling come built in.
- **Preview:** run `npm run dev` and open `/components` (dev builds only) to see most components
  and their variants. The gallery doesn't show Loading/ErrorState, or the
  calendar and day-panel components yet.

`Button`, `ButtonLink`, `IconButton`, `Input`, `Search`, `Checkbox`, `Toggle`, the `Tabs` parts and
`MenuItem` also accept the props of the element they render (`onClick`, `disabled`, `aria-*`…). The
rest take only the props listed.

| Component                             | Figma        | Props                                                                                                                                |
| ------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `Button`                              | Button       | `variant`: `primary` \| `secondary` \| `ghost` \| `danger`; `size`: `md` \| `sm`. Children: label, optionally a lucide icon first.   |
| `ButtonLink`                          | Button       | Same as Button, plus router link props (`to`, `params`, `disabled`).                                                                 |
| `IconButton`                          | Icon Button  | `label` (required: accessible name and tooltip); `variant`: `ghost` \| `secondary`; `pressed` for toggles. Child: a lucide icon.     |
| `Input`                               | Input        | `label`, `helper`, `error` (replaces helper, marks invalid), `icon`, `variant`: `text` \| `timestamp` (mono font).                   |
| `Select`                              | Select       | `options: {value, label}[]`, `value`, `onValueChange`, `label` or `aria-label`, `placeholder`, `disabled`, `size` (`md` \| `sm`).    |
| `Search`                              | Search       | `aria-label` (required), plus native input props (`placeholder`, `value`, `onChange`…).                                              |
| `Checkbox`                            | Checkbox     | `label`, `indeterminate` (Figma "Mixed"), plus native checkbox props (`checked`, `onChange`…).                                       |
| `Toggle`                              | Toggle       | `label`, plus native checkbox props; renders as a switch. Use it for every on/off switch.                                            |
| `Tabs`, `TabList`, `Tab`, `TabPanel`  | Tab          | Radix Tabs: `Tabs` takes `value`/`defaultValue`/`onValueChange`; `Tab` and `TabPanel` take a matching `value`.                       |
| `Avatar`                              | Avatar       | `initials`, `name` (accessible name and hover title). No other props.                                                                |
| `Tooltip`                             | Tooltip      | `content`, `side`; child: one focusable element. Needs `TooltipProvider` (in `main.tsx`).                                            |
| `Menu`, `MenuItem`, `MenuSeparator`   | Menu         | `Menu`: `trigger` (a button), `align`, `open` + `onOpenChange` (optional). `MenuItem`: `icon`, `danger`, `onSelect`, `disabled`.     |
| `Modal`, `ModalClose`                 | Modal        | `title`, `children` (body), `footer`, and `open` + `onOpenChange` or `trigger`. Wrap a footer button in `ModalClose`.                |
| `Toaster`, `showToast(type, message)` | Toast        | `Toaster` is rendered once in `main.tsx`; call `showToast("success" \| "error" \| "info", message)` from anywhere (`toastStore.ts`). |
| `Notice`                              | Alert Banner | `tone`: `error` \| `warning` \| `info`; `title`; children: the description.                                                          |
| `EmptyState`                          | Empty State  | `message`, `title`, `icon`, `action`. With a `title` it's the Figma card (empty page); without, one line (inside a panel).           |
| `LoadingState`                        | –            | `message` (default "Loading…").                                                                                                      |
| `ErrorState`                          | –            | `error` (any thrown value; shown via `describeError`).                                                                               |
| `StatTile`                            | Stat Tile    | `label`, `value`, `delta` (`{ text, better }`: green or red) or `note` (gold, e.g. "Session best"); `size="sm"` for narrow panels.   |

Extra Notes: `Select` takes a `className`; `Menu`'s `align` is `start` | `center` | `end`
(default `end`) and it takes `onCloseAutoFocus`; `Modal` takes `size` (`default` | `expanded`:
nearly full-viewport), `actions` (header controls left of ×) and `animateFrom` (ref of the card it
grows from and shrinks back to).

A `Select` option's `label` is usually text, but can be markup, e.g. columns (`ReferenceLapPicker`).

Run-specific components built on these live next to their feature, e.g.
`components/runs/StatusBadge` (Figma "Status Badge": `status`, `detail`, `size`: `s` or `l`). The rest of the
Figma "Runs, Laps & Signals" and "Data Viz" pieces:

- `components/runs/LapRow` (Lap Row): `lap`, `time`, `delta`, `series`, `selected`, `compared`,
  `onSelect`, `onCompareChange`. Click the row to select; the checkbox compares.
- `components/runs/LapStepper` (Lap Stepper): `label`, `onPrevious`, `onNext` (leave one out to
  disable that arrow).
- `components/charts/SeriesChip` (Series Chip): `series` (1–8, the `--data-series-N` color),
  `label`, `onRemove` (shows ×).
- `components/charts/SignalRow` (Signal Row): `name`, `unit`, plus Checkbox props.
- `components/charts/ChartTooltip` (Chart Tooltip): `title`, `rows: {series, label, value}[]`.
- `components/charts/PlotCard` (Plot Card): `title` (text or a control, e.g. a button that changes
  the signal), `unit`, `readout` (a string for Mode=Single, or `{series, label, value}[]` for
  Mode=Compare), `actions`, `ref` (the card, e.g. for a Modal's `animateFrom`); child: the chart.
- `components/charts/TimeSeriesChart` (Plot Line, named export): `series` (each with `id`, `label`,
  `unit`, `time`, `values` and an optional `series` color slot), `height` (px or `"fill"`, default 600),
  `xAxis` (`time` by default, or `track` for the lap's 0–100% axis), `onHoverTime` (the x under the
  cursor), plus window/zoom props (`visibleWindow`, `wheelZoom`, `zoomLimit`, `onPreviewWindow`,
  `onZoomWindow`, `onCommitWindow`, `onResetWindow`) and `subscribeMarker` (the track map's car
  line). Charts with the same `xAxis` share one cursor. Memoize `series`: a new array rebuilds the
  chart.
- The dashboard's charts are built on it: `SensorChart` plots one sensor over run time, and in lap
  mode (the run has lap percents, `useLapMode`) `LapSensorChart` overlays each picked lap against
  lap % (`xAxis="track"`). Both go through `TimeSeriesChartFunctionality`, which wires the chart to
  the dashboard store (window, zoom, hover, car marker). `SensorChartPanel` is the dashboard's
  right pane: the shared graph tabs of PlotCards, with `SensorPicker` to choose each one's signal.

The Runs calendar page (`views/RunsView`, Figma "Runs · Calendar") is built from these. Dates are
local `"YYYY-MM-DD"` day keys and `"YYYY-MM"` month keys (`utils/calendar.ts`).

- `components/calendar/MonthCalendar` (Calendar): `month`, `runsByDay` (from `groupRunsByDay`),
  `selectedDay`, `today`, `onSelectDay`, `onMonthChange` (±1), `onMonthSelect`, `onToday`. Month
  header (a MonthPicker) with previous/next and Today, then a Monday-first grid of six weeks.
- `components/calendar/MonthPicker` (–; Figma's "Date picker" is a placeholder): `month`,
  `label`, `onMonthSelect`. The month heading as a button opening a popover: year ‹ ›, then its
  twelve months.
- `components/calendar/CalendarDay` (a Month grid cell): `day`, `runs`, `selected`, `isToday`,
  `lineCount`, `onSelect`. The date, then each run's start time with a status dot, as many as
  `lineCount` allows; when they don't all fit, the last line is "+N more".
- `components/runs/RunStatusDot` (calendar "Ellipse"): `status`. A 6px dot in the status color: the
  compact form of StatusBadge.
- `components/runs/DayRunsPanel` (Runs on the selected day): `day`, `runs`, `selectedRunId`,
  `pendingRunId`, `search` (a RunSearch), `nearestDays` (`{day, runCount}[]`), `onSelectRun`,
  `onSelectDay`, `onQueue`. Always open beside the calendar (today by default): search, the day's
  runs by time (scrolls past about four), then the selected run's `SelectedRunDetails`. A day
  without runs says so and lists the nearest earlier and later days with runs.
- `components/runs/DayRunRow` (Run Row): `row`, `selected`, `onSelect`. Route icon, run name with
  the full run id in an ⓘ tooltip, its date-time (named runs only), duration, StatusBadge. The
  whole row is a button.
- `components/runs/SelectedRunDetails` (Selected run): `row`, `isPending`, `onQueue` (queues the
  whole pipeline, or with a `step`, that step and every later one). Run name (a `RunTitle`,
  renamable once the run is in OrionDB) with Re-run (loaded runs) or Retry (failed runs), Laps /
  Best lap StatTiles (`useRunLapSummary`), the failure reason if any, then Open dashboard; for runs
  without data, `RunActions` instead (Queue pipeline, or Open dashboard for a failed run that got
  past cleaning). A loaded run with 2+ laps also gets a
  ReferenceLapPicker on the right of Open dashboard, and a warning note (with Apply when it would
  help) when the picked reference lap isn't the one used. While the pipeline is queued or
  running, a PipelineLoader below; a re-run keeps its stats and Open dashboard.
- `components/runs/ReferenceLapPicker` (–): `runId`, `runLabel`, `reference` (the lap summary),
  `disabled`, `onApply`, `className`. A ghost button saying which lap the ideal lap is built from
  ("Reference: Lap 5 (auto)", wording in `utils/referenceLap.ts`). It opens a Modal with a Select:
  Automatic, then every lap as number / time / gap to the fastest lap. Save sends
  `PUT /runs/{id}/reference-lap`, closes, then calls `onApply` to queue the lap progress step
  (docs/lap_progress.md).
- `components/runs/PipelineLoader` (–): `label` (the progress bar's accessible name), `detail`
  (e.g. "· #2 in queue"), `state` (`queued` | `running` | `done` | `failed`). 14 tiles that light
  up red under a quiet `RaceCar`, with a checkered flag and a status line below. Queued: the car
  idles at the start under blinking start lights. Running: it creeps toward the flag (not real
  progress; the backend reports none). Done: it zooms off past the flag trailing smoke, with
  confetti. Failed: it overheats and blows up, leaving the bar greyed out. SelectedRunDetails keeps
  it up after the job ends so done/failed can play out. A toast says when the job finishes or
  fails (`usePipelineRuns`).
- `components/runs/RunSearch` (Search in the Runs day panel): `rows`, `onSelect`, `className`. Top 20
  matches by run name and/or date (`utils/runSearch.ts`) in a scrolling listbox; ⌘K / Ctrl+K
  focuses it.
- `components/runs/RunTitle` (–): `run`, `canRename`, `as` (`h3` | `span`), `id`, `className`. A
  run's name with a Rename button on hover/focus that swaps in `RunNameEditor` (`runId`, `name`,
  `defaultName`, `onDone`): Enter or blur saves, Escape cancels, blank clears the name, and a name
  another run has shows a toast.

Not in `components/`: the Track Map and lap strip are dashboard feature code in
`features/dashboard/panels` (`TrackMap`, `TrackVisualization`, `LapStrip`). Session Timeline isn't
built. Page chrome lives in `components/layout`:

- `TopBar` (Figma "Top Bar"): children are a `TopBarNav` of `TopBarLink`s (Context=Library), a
  `Breadcrumb` (`BreadcrumbLink`s and a `BreadcrumbCurrent`; Context=Run), or nothing for just the
  logo; `actions` go on the right (Search, Avatar, a Share Button…); `lap` (about once a minute the
  logo's car drives a lap of the bar; Runs calendar only); `logoSearch` (the Runs calendar
  selection the logo links to; today by default); `className`. The logo is the wordmark plus a
  `RaceCar` parked on its baseline.
- `PageHeader` (–): `title`, `description`, `badge`, `actions`, `variant` (`page` | `entity`). A
  view's `<h1>`.
- `RaceCar` (–): the animated logo car (spinning wheels, body bob, wind lines); `quiet` drops the
  wind and speed lines; size it with `className`.
- `ResizeHandle` (–): `label`, `value` (optional, while unknown), `min`, `max`, `onResizeStart`,
  `onResize` (px dragged since the start), `onReset` (optional, double-click), `className`. A
  vertical splitter between two panes: drag it, or focus it and use ←/→ (16px a press). The parent
  owns and clamps the size, e.g. the Runs day panel's width.

## Which button?

| Use                          | When                                                                                    |
| ---------------------------- | --------------------------------------------------------------------------------------- |
| `Button variant="primary"`   | The one main action of the view ("New run", a modal's "Confirm"). At most one per view. |
| `Button variant="secondary"` | Other actions next to it ("Share", "Export CSV", "Re-run").                             |
| `Button variant="ghost"`     | Low-emphasis actions: "Cancel" in a modal, actions in dense toolbars.                   |
| `Button variant="danger"`    | Destructive actions ("Delete run"); confirm in a Modal when it can't be undone.         |
| `size="sm"`                  | Inside dense UI: the top bar, table rows, cards. Otherwise the default `md`.            |
| `ButtonLink`                 | It opens another page (a link, not an action).                                          |
| `IconButton`                 | Space is tight and the icon is obvious (⋯, ×). Always give a `label`.                   |
| `MenuItem` in a `Menu`       | More than two or three secondary actions on one thing: put them behind ⋯.               |
