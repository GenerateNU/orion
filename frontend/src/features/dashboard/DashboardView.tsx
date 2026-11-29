import { getRouteApi } from "@tanstack/react-router";
import { Link } from "lucide-react";
import EmptyState from "@components/ui/EmptyState";
import ErrorState from "@components/ui/ErrorState";
import LoadingState from "@components/ui/LoadingState";
import Breadcrumb, { BreadcrumbCurrent, BreadcrumbLink } from "@components/layout/Breadcrumb";
import TopBar from "@components/layout/TopBar";
import Button from "@components/ui/Button";
import { showToast } from "@components/ui/toastStore";
import type { RunResponse } from "@schemas/run.schema";
import { ApiError } from "@api/client";
import { cx } from "@utils/classNames";
import { defaultRunName } from "@utils/calendar";
import { formatDate } from "@utils/format";
import DashboardStoreProvider from "@features/dashboard/state/DashboardStoreProvider";
import { useDashboardRun } from "@features/dashboard/state/useDashboard";
import styles from "./DashboardView.module.css";
import GpsToggle from "@features/dashboard/panels/GpsToggle";
import LapStrip from "@features/dashboard/panels/LapStrip";
import { TrackMap } from "@features/dashboard/panels/TrackMap";
import SensorChartsPanel from "@components/charts/SensorChartPanel";

const dashboardRoute = getRouteApi("/runs/$runId/dashboard");

// The top bar's run label, Figma's "Aug 15, 2026 · 3adaad41": the date, then the
// name a user gave the run on the Runs calendar, or the start of its id. Just
// "Run 3adaad41" until the run loads.
function runCrumb(runId: string, run: RunResponse | undefined): string {
  if (!run) return defaultRunName(runId);
  const name = run.name ?? runId.slice(0, 8);
  const time = run.run_time ?? run.start_time;
  return time ? `${formatDate(time)} · ${name}` : name;
}

// Copies the page's URL, which carries the dashboard's selection (?t=&laps=).
async function shareLink() {
  try {
    await navigator.clipboard.writeText(window.location.href);
    showToast("success", "Link copied; anyone with access sees this exact view");
  } catch {
    showToast("error", "Couldn't copy the link");
  }
}

// Route component for /runs/$runId/dashboard. Keyed by run id so another run
// starts with a fresh interaction store.
export default function DashboardView() {
  const { runId } = dashboardRoute.useParams();
  return (
    <DashboardStoreProvider key={runId}>
      <RunDashboard />
    </DashboardStoreProvider>
  );
}

// The run dashboard: the lap strip and track map beside the sensor charts. Each panel reads shared state through
// state/useDashboard.ts and data through data/useDashboardData.ts.
function RunDashboard() {
  const { runId, run, runIsLoading, runError } = useDashboardRun();

  // Figma "Top Bar" (Context=Run): the page's only header. The h1 is for screen
  // readers; the breadcrumb shows the same label.
  const breadcrumb = (
    <>
      <h1 className="sr-only">{runCrumb(runId, run)}</h1>
      <TopBar
        className={styles.topBar}
        actions={
          <Button variant="secondary" size="sm" onClick={() => void shareLink()}>
            <Link aria-hidden="true" /> Share
          </Button>
        }
      >
        <Breadcrumb>
          <BreadcrumbLink to="/runs">Runs</BreadcrumbLink>
          <BreadcrumbCurrent>{runCrumb(runId, run)}</BreadcrumbCurrent>
        </Breadcrumb>
      </TopBar>
    </>
  );

  if (runIsLoading) {
    return (
      <>
        {breadcrumb}
        <LoadingState message="Loading run…" />
      </>
    );
  }

  if (!run) {
    const notFound = runError instanceof ApiError && runError.status === 404;
    return (
      <>
        {breadcrumb}
        {notFound || !runError ? (
          <EmptyState message="This run hasn't been processed. Queue its pipeline from Runs." />
        ) : (
          <ErrorState error={runError} />
        )}
      </>
    );
  }

  return (
    <>
      {breadcrumb}

      <div className={styles.layout}>
        <div className={styles.left}>
          <section className={styles.panel}>
            <LapStrip />
          </section>
          <section className={cx(styles.panel, styles.track)} aria-labelledby="track-map-heading">
            <div className={styles.panelHeader}>
              <h2 id="track-map-heading" className={styles.panelHeading}>
                Track position
              </h2>
              <GpsToggle />
            </div>
            <TrackMap />
          </section>
        </div>
        <section className={styles.right} aria-labelledby="sensor-charts-heading">
          <h2 id="sensor-charts-heading" className={styles.visuallyHidden}>
            Sensors
          </h2>
          <SensorChartsPanel />
        </section>
      </div>
    </>
  );
}
