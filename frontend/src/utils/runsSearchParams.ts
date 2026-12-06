import { isDayKey, isMonthKey, type DayKey, type MonthKey } from "@utils/calendar";

// The Runs calendar's search params, so the selection survives a refresh and the
// browser's back button from a dashboard: ?month=2026-08&day=2026-08-15&run=<run id>.
// With no params the page shows today's month with today's panel open.
export type RunsSearch = {
  // Month shown; absent means the current month (or the selected day's month).
  month?: MonthKey;
  // Selected day, shown in the day panel; absent means today.
  day?: DayKey;
  // Selected run id within that day.
  run?: string;
  // The user closed the day panel (it's open by default).
  closed?: boolean;
};

// A malformed param is dropped rather than failing the route.
export function validateRunsSearch(search: Record<string, unknown>): RunsSearch {
  const day = isDayKey(search.day) ? search.day : undefined;
  return {
    month: isMonthKey(search.month) ? search.month : undefined,
    day,
    run: day && typeof search.run === "string" && search.run ? search.run : undefined,
    closed: search.closed === true ? true : undefined,
  };
}
