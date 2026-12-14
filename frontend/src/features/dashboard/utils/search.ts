import type { TimeWindow } from "@features/dashboard/utils/time";
import { canonicalPercentWindow } from "@features/dashboard/utils/trackmap";

// The dashboard's search params: the selection that survives a refresh and can be
// shared as a link. The windows and laps are lists, written comma-separated
// (router.tsx): ?t=120000,240000&laps=3,7&p=20,40
export type DashboardSearch = {
  // Committed time window in RunTime ms; absent means the whole run.
  t?: TimeWindow;
  // Committed lap percent window (0-100, or past either end for a window through
  // the start/finish line, e.g. -5,5), used while laps are picked (lap mode,
  // data/useDashboardData.ts useLapMode); absent means the whole lap.
  p?: TimeWindow;
  // Selected lap ids, ascending.
  laps?: number[];
  // The active lap (the one the lap strip's arrows move), only while 2+ laps are
  // picked; otherwise, or if it isn't picked, it's the highest picked lap.
  lap?: number;
  // Active graph tab id (state/graphViews.ts); wins over the saved active tab.
  view?: string;
  // A shared graph setup (a share link's frozen copy of the tabs), opened unsaved
  // instead of this browser's profile (state/useGraphTabsSync.ts).
  setup?: string;
};

// The backend's share ids: secrets.token_urlsafe's alphabet.
const SHARE_ID = /^[A-Za-z0-9_-]{1,64}$/;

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

// Kept as setPercentWindow stores it (canonicalPercentWindow): centred on the
// picked lap, at most a lap wide, so a hand-edited link like p=-4,-1 opens as
// 96,99, the same stretch of road on the picked lap.
function parsePercentWindow(value: unknown): TimeWindow | undefined {
  if (value === undefined) return undefined;
  const [start, end, ...rest] = toNumbers(value);
  if (start === undefined || end === undefined || rest.length > 0 || end <= start) return undefined;
  return canonicalPercentWindow([start, end]);
}

function parseLaps(value: unknown): number[] | undefined {
  if (value === undefined) return undefined;
  const laps = [...new Set(toNumbers(value).filter(Number.isInteger))].sort((a, b) => a - b);
  return laps.length > 0 ? laps : undefined;
}

function parseLap(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  const [lap, ...rest] = toNumbers(value);
  return lap !== undefined && rest.length === 0 && Number.isInteger(lap) ? lap : undefined;
}

// A malformed param is dropped rather than failing the route: a hand-edited URL
// still opens the run.
export function validateDashboardSearch(search: Record<string, unknown>): DashboardSearch {
  return {
    t: parseWindow(search.t),
    p: parsePercentWindow(search.p),
    laps: parseLaps(search.laps),
    lap: parseLap(search.lap),
    view: typeof search.view === "string" && search.view ? search.view : undefined,
    setup:
      typeof search.setup === "string" && SHARE_ID.test(search.setup) ? search.setup : undefined,
  };
}
