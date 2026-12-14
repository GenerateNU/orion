import { useRef, useState } from "react";
import { getRouteApi } from "@tanstack/react-router";
import { Maximize2 } from "lucide-react";
import EmptyState from "@components/ui/EmptyState";
import ErrorState from "@components/ui/ErrorState";
import LoadingState from "@components/ui/LoadingState";
import Breadcrumb, { BreadcrumbCurrent, BreadcrumbLink } from "@components/layout/Breadcrumb";
import TopBar from "@components/layout/TopBar";
import RunTitle from "@components/runs/RunTitle";
import IconButton from "@components/ui/IconButton";
import Modal from "@components/ui/Modal";
import { ApiError } from "@api/client";
import { useRunPipeline } from "@hooks/useRunPipeline";
import { cx } from "@utils/classNames";
import { formatRunDateTime, monthOfDay, runDate, runName, toDayKey } from "@utils/calendar";
import DashboardStoreProvider from "@features/dashboard/state/DashboardStoreProvider";
import { useDashboardRun } from "@features/dashboard/state/useDashboard";
import { useRunHasPositions } from "@features/dashboard/data/useDashboardData";
import styles from "./DashboardView.module.css";
import GpsToggle from "@features/dashboard/panels/GpsToggle";
import LapStrip from "@features/dashboard/panels/LapStrip";
import ProfileMenu from "@features/dashboard/panels/ProfileMenu";
import ShareButton from "@features/dashboard/panels/ShareButton";
import { TrackMap } from "@features/dashboard/panels/TrackMap";
import SensorChartsPanel from "@components/charts/SensorChartPanel";

const dashboardRoute = getRouteApi("/runs/$runId/dashboard");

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

// The run dashboard: the lap strip and track map beside the sensor charts. Each
// panel reads shared state through state/useDashboard.ts and data through
// data/useDashboardData.ts. A run with no track shows only the charts.
function RunDashboard() {
  const { runId, run, runIsLoading, runError } = useDashboardRun();
  // True while loading, so the track map shows its own loading state.
  const hasPositions = useRunHasPositions() !== false;
  // Polls the run's job; the run is refetched when it finishes.
  const { isBusy: isProcessing } = useRunPipeline(runId);
  const [trackExpanded, setTrackExpanded] = useState(false);
  const trackPanelRef = useRef<HTMLElement>(null);

  // The run's name, or its start time while unnamed ("Run 3adaad41" until it loads).
  const nameFields = {
    runId,
    name: run?.name ?? null,
    time: run ? (run.run_time ?? run.start_time) : null,
  };

  // Back to the calendar on this run's day with it selected (the day it was opened
  // from); today until the run has loaded.
  const date = runDate(nameFields);
  const day = date ? toDayKey(date) : undefined;
  const runsSearch = day ? { month: monthOfDay(day), day, run: runId } : {};

  // Figma "Top Bar" (Context=Run): the page's only header. The h1 is for screen
  // readers; the breadcrumb shows the same label, renamable once the run has loaded.
  const breadcrumb = (
    <>
      <h1 className="sr-only">{runName(nameFields)}</h1>
      <TopBar
        className={styles.topBar}
        logoSearch={runsSearch}
        actions={
          <>
            {/* An unnamed run is already called by its date and time, so only a
                renamed one shows them, beside the Share button. */}
            {run?.name && date && (
              <span className={styles.runDate}>{formatRunDateTime(nameFields)}</span>
            )}
            <ProfileMenu />
            <ShareButton />
          </>
        }
      >
        <Breadcrumb>
          <BreadcrumbLink to="/runs" search={runsSearch}>
            Runs
          </BreadcrumbLink>
          <BreadcrumbCurrent>
            <RunTitle run={nameFields} canRename={run !== undefined} />
          </BreadcrumbCurrent>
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

  // No bounds: the run has no readings, or is being re-cleaned.
  if (!run.start_time) {
    return (
      <>
        {breadcrumb}
        {isProcessing ? (
          <LoadingState message="This run is being processed. Its dashboard opens when the pipeline finishes." />
        ) : (
          <EmptyState message="This run didn't record any data. See its status on Runs." />
        )}
      </>
    );
  }

  return (
    <>
      {breadcrumb}

      <div className={cx(styles.layout, !hasPositions && styles.chartsOnly)}>
        {hasPositions && (
          <div className={styles.left}>
            <section className={styles.panel}>
              <LapStrip />
            </section>
            <section
              ref={trackPanelRef}
              className={cx(styles.panel, styles.track)}
              aria-labelledby="track-map-heading"
            >
              <div className={styles.panelHeader}>
                <h2 id="track-map-heading" className={styles.panelHeading}>
                  Track position
                </h2>
                <div className={styles.panelActions}>
                  <GpsToggle />
                  <IconButton label="Expand" onClick={() => setTrackExpanded(true)}>
                    <Maximize2 />
                  </IconButton>
                </div>
              </div>
              <TrackMap />
              <Modal
                title="Track position"
                size="expanded"
                actions={<GpsToggle />}
                open={trackExpanded}
                onOpenChange={setTrackExpanded}
                animateFrom={trackPanelRef}
              >
                <TrackMap zoomable />
              </Modal>
            </section>
          </div>
        )}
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
