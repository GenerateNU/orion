import type { TimeWindow } from "@features/dashboard/utils/time";

// [start, end] percent of the lap (0–100), as measured along the ideal lap
// (docs/lap_progress.md).
export type PercentWindow = readonly [start: number, end: number];

// The dashboard's search params: the selection that survives a refresh and can be
// shared as a link. Lists are written comma-separated (router.tsx).
// Two modes:
//   laps picked      (no laps param)          every lap over % of the lap (default)
//                    ?laps=3,7&p=40,80        the picked laps over % of the lap
//   no laps picked   ?laps=none&t=120000,240000  the run over time
// Only one window param is used at a time: `t` without laps, `p` with them.
export type DashboardSearch = {
  // Committed time window in RunTime ms; absent means the whole run. Unused while
  // laps are picked.
  t?: TimeWindow;
  // Picked lap ids, ascending; absent means every lap, "none" means none.
  laps?: number[] | "none";
  // Committed percent window while laps are picked; absent means the whole lap.
  p?: PercentWindow;
  // Active graph tab id (state/graphViews.ts); wins over the saved active tab.
  view?: string;
};

// Values arrive as strings from the URL, or as arrays from navigate().
const toNumbers = (value: unknown): number[] => {
  const parts = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",")
      : [value];
  return parts.map(Number).filter(Number.isFinite);
};

function parseWindow(value: unknown): TimeWindow | undefined {
  if (value === undefined) return undefined;
  const [start, end, ...rest] = toNumbers(value);
  if (start === undefined || end === undefined || rest.length > 0 || start < 0 || end <= start)
    return undefined;
  return [start, end];
}

function parsePercent(value: unknown): PercentWindow | undefined {
  if (value === undefined) return undefined;
  const [start, end, ...rest] = toNumbers(value);
  if (start === undefined || end === undefined || rest.length > 0) return undefined;
  if (start < 0 || end > 100 || end <= start) return undefined;
  return [start, end];
}

function parseLaps(value: unknown): number[] | "none" | undefined {
  if (value === undefined) return undefined;
  if (value === "none") return "none";
  const laps = [...new Set(toNumbers(value).filter(Number.isInteger))].sort((a, b) => a - b);
  return laps.length > 0 ? laps : undefined;
}

// A malformed param is dropped rather than failing the route: a hand-edited URL
// still opens the run.
export function validateDashboardSearch(search: Record<string, unknown>): DashboardSearch {
  return {
    t: parseWindow(search.t),
    laps: parseLaps(search.laps),
    p: parsePercent(search.p),
    view: typeof search.view === "string" && search.view ? search.view : undefined,
  };
}
