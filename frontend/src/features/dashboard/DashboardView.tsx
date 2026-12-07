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
import { runName } from "@utils/calendar";
import DashboardStoreProvider from "@features/dashboard/state/DashboardStoreProvider";
import { useDashboardRun } from "@features/dashboard/state/useDashboard";
import { useRunHasPositions } from "@features/dashboard/data/useDashboardData";
import styles from "./DashboardView.module.css";
import GpsToggle from "@features/dashboard/panels/GpsToggle";
import LapStrip from "@features/dashboard/panels/LapStrip";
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

// The run dashboard: the lap strip and track map beside the sensor charts. Each panel reads shared state through
// state/useDashboard.ts and data through data/useDashboardData.ts. A run with no
// position estimate (sensor data only) has just the charts, over time, full width.
function RunDashboard() {
  const { runId, run, runIsLoading, runError } = useDashboardRun();
  // Undefined while loading: the track map shows its own loading state until then.
  const hasPositions = useRunHasPositions() !== false;
  // A queued or running job; when it finishes the run is refetched, so a run the
  // pipeline is (re)cleaning opens by itself once its sensor data is back.
  const { isBusy: isProcessing } = useRunPipeline(runId);
  const [trackExpanded, setTrackExpanded] = useState(false);
  const trackPanelRef = useRef<HTMLElement>(null);

  // The run's name, or its start time while unnamed ("Run 3adaad41" until it loads).
  const nameFields = {
    runId,
    name: run?.name ?? null,
    time: run ? (run.run_time ?? run.start_time) : null,
  };

  // Figma "Top Bar" (Context=Run): the page's only header. The h1 is for screen
  // readers; the breadcrumb shows the same label, renamable once the run has loaded.
  const breadcrumb = (
    <>
      <h1 className="sr-only">{runName(nameFields)}</h1>
      <TopBar className={styles.topBar} actions={<ShareButton />}>
        <Breadcrumb>
          <BreadcrumbLink to="/runs">Runs</BreadcrumbLink>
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

  // The clean step sets a run's bounds when it finishes (NULL only for a run with
  // no readings at all), and clears them while it re-cleans the run.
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
