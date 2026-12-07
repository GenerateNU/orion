import { useEffect, useId, useRef, useState } from "react";
import { Layers, Maximize2, MoreHorizontal, Plus, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import Button from "@components/ui/Button";
import EmptyState from "@components/ui/EmptyState";
import LoadingState from "@components/ui/LoadingState";
import Notice from "@components/ui/Notice";
import IconButton from "@components/ui/IconButton";
import Menu, { MenuItem, MenuSeparator } from "@components/ui/Menu";
import Modal from "@components/ui/Modal";
import Select from "@components/ui/Select";
import { useSensors } from "@hooks/useSensors";
import { useLapMode } from "@features/dashboard/data/useDashboardData";
import { useGraphViews } from "@features/dashboard/state/graphViews";
import { useGraphTabsSync } from "@features/dashboard/state/useGraphTabsSync";
import type { Graph, GraphLayout, GraphTab } from "@schemas/graphTab.schema";
import {
  useDashboardActions,
  useGraphView,
  usePercentWindow,
  useSelectedLaps,
  useVisibleWindow,
  useZoomLimit,
} from "@features/dashboard/state/useDashboard";
import { samePercentWindow } from "@features/dashboard/panels/useTrackSelection";
import { sameWindow, type TimeWindow } from "@features/dashboard/utils/time";
import { cx } from "@utils/classNames";
import { describeError } from "@utils/describeError";
import styles from "./SensorChartPanel.module.css";
import PlotCard from "./PlotCard";
import LapSensorChart from "./LapSensorChart";
import SensorChart from "./SensorChart";

// The right pane: tabs of graphs (state/graphViews.ts), each a channel over time in
// its own Figma "Plot Card". The active tab is ?view= when that names a tab, else the saved one.
// Tabs work like a browser's: hover for ×, middle-click closes, double-click renames.
// The tabs are shared by the team, loaded from and saved to the backend.
const LAYOUT_OPTIONS = [
  { value: "1", label: "1 column" },
  { value: "2", label: "2 columns" },
];

// 176px of chart makes Figma's 240px card (header, gap and padding included).
export default function SensorChartsPanel({ height = 176 }: { height?: number }) {
  const { isLoading, loadError, saveError } = useGraphTabsSync();
  const views = useGraphViews();
  const view = useGraphView();
  const { setGraphView, resetWindow, resetPercentWindow } = useDashboardActions();
  const visibleWindow = useVisibleWindow();
  const percentWindow = usePercentWindow();
  // Lap mode zooms in lap percent instead of time.
  const lapMode = useLapMode();
  const zoomed = lapMode ? percentWindow : visibleWindow;
  const { sensors, sensorsError } = useSensors();
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const { tabs } = views;
  const active =
    tabs.find((tab) => tab.id === view) ??
    tabs.find((tab) => tab.id === views.activeTabId) ??
    tabs[0];

  // Point ?view= at the tab on screen when it's missing or stale, so the URL (and
  // a shared link) always names it.
  useEffect(() => {
    if (!isLoading && active.id !== view) setGraphView(active.id);
  }, [isLoading, active.id, view, setGraphView]);

  if (isLoading) return <LoadingState message="Loading graph tabs…" />;

  const selectTab = (tabId: string) => {
    views.setActiveTab(tabId);
    setGraphView(tabId);
  };
  // For actions that pick a new active tab themselves: point ?view= at it.
  const thenFollow = (action: () => void) => {
    action();
    setGraphView(useGraphViews.getState().activeTabId);
  };
  const closeTab = (tabId: string) => thenFollow(() => views.deleteTab(tabId));

  const units = new Map(sensors?.map((sensor) => [sensor.name, sensor.unit ?? ""]));
  const channels = [...units.keys()].filter((name) => name.trim() !== "");
  const available = channels.filter((name) => !active.graphs.some((g) => g.channel === name));
  const otherTabs = tabs.filter((tab) => tab.id !== active.id);

  return (
    <section className={styles.panel}>
      <header className={styles.header}>
        <div role="tablist" aria-label="Graph tabs" className={styles.tabs}>
          {tabs.map((tab) => (
            <div key={tab.id} className={cx(styles.tab, tab.id === active.id && styles.active)}>
              {renamingId === tab.id ? (
                <input
                  className={styles.tabInput}
                  aria-label="Tab name"
                  defaultValue={tab.name}
                  autoFocus
                  onFocus={(e) => e.currentTarget.select()}
                  onBlur={(e) => {
                    views.renameTab(tab.id, e.currentTarget.value);
                    setRenamingId(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") e.currentTarget.value = tab.name;
                    if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
                  }}
                />
              ) : (
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab.id === active.id}
                  className={styles.tabLabel}
                  title="Double-click to rename"
                  onClick={() => selectTab(tab.id)}
                  onDoubleClick={() => setRenamingId(tab.id)}
                  onAuxClick={(e) => {
                    if (e.button === 1) closeTab(tab.id);
                  }}
                >
                  {tab.name}
                </button>
              )}
              <button
                type="button"
                className={styles.closeTab}
                aria-label={`Close ${tab.name}`}
                title="Close tab"
                onClick={() => closeTab(tab.id)}
              >
                ×
              </button>
            </div>
          ))}
          <IconButton
            label="New tab"
            className={styles.newTab}
            onClick={() => thenFollow(views.addTab)}
          >
            <Plus />
          </IconButton>
        </div>

        <div className={styles.tools}>
          {zoomed && (
            <button
              type="button"
              className={styles.textButton}
              onClick={() => (lapMode ? resetPercentWindow() : resetWindow())}
            >
              Reset zoom
            </button>
          )}
          <Select
            className={styles.select}
            aria-label="Graph layout"
            size="sm"
            options={LAYOUT_OPTIONS}
            value={String(active.layout)}
            onValueChange={(value) => views.setLayout(active.id, Number(value) as GraphLayout)}
          />
          <Button
            variant="secondary"
            size="sm"
            onClick={() => thenFollow(views.groupBySensor)}
            disabled={!tabs.some((tab) => tab.graphs.length > 0)}
          >
            <Layers aria-hidden="true" /> Group by sensor
          </Button>
          <Menu
            trigger={
              <IconButton label="Tab options">
                <MoreHorizontal />
              </IconButton>
            }
            onCloseAutoFocus={(e) => e.preventDefault()}
          >
            <MenuItem onSelect={() => setRenamingId(active.id)}>Rename tab</MenuItem>
            <MenuItem onSelect={() => thenFollow(() => views.duplicateTab(active.id))}>
              Duplicate tab
            </MenuItem>
            <MenuSeparator />
            <MenuItem danger onSelect={() => closeTab(active.id)}>
              Delete tab
            </MenuItem>
          </Menu>
        </div>
      </header>

      {(loadError || saveError) && (
        <div className={styles.notices}>
          {loadError && (
            <Notice tone="warning">
              Graph tabs couldn't be loaded, so changes here won't be saved.{" "}
              {describeError(loadError)}
            </Notice>
          )}
          {saveError && (
            <Notice tone="error">Graph tabs couldn't be saved. {describeError(saveError)}</Notice>
          )}
        </div>
      )}

      {/* The only part that scrolls: the tab bar above stays put. */}
      <div className={styles.body}>
        <div className={cx(styles.grid, active.layout === 2 && styles.twoColumns)}>
          {active.graphs.map((graph) => (
            <GraphCard
              key={graph.id}
              graph={graph}
              unit={units.get(graph.channel) ?? ""}
              missing={!!sensors && !units.has(graph.channel)}
              options={available}
              otherTabs={otherTabs}
              height={height}
            />
          ))}

          <div className={cx(styles.addCard, active.graphs.length === 0 && styles.emptyTab)}>
            {active.graphs.length === 0 && !adding && (
              <EmptyState message="No graphs in this tab yet." />
            )}
            {adding ? (
              <SensorPicker
                options={available}
                label="Search channels"
                autoFocus
                onPick={(channel) => {
                  views.addGraph(active.id, channel);
                  setAdding(false);
                }}
                onCancel={() => setAdding(false)}
              />
            ) : (
              <Button variant="ghost" size="sm" onClick={() => setAdding(true)} disabled={!sensors}>
                <Plus aria-hidden="true" /> Add graph to {active.name}
              </Button>
            )}
            {sensorsError && (
              <p className={styles.hint}>Can't load the channel list. Is Penelope reachable?</p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

type GraphCardProps = {
  graph: Graph;
  unit: string;
  // The channel isn't in the channel list (renamed or removed upstream).
  missing: boolean;
  options: readonly string[];
  otherTabs: readonly GraphTab[];
  height: number;
};

// One channel over time in a Plot Card. Click the title to change the channel; ⋯
// for the rest.
function GraphCard({ graph, unit, missing, options, otherTabs, height }: GraphCardProps) {
  const [editing, setEditing] = useState(false);
  const actions = useGraphViews.getState();
  const [expanded, setExpanded] = useState(false);
  const cardRef = useRef<HTMLElement>(null);
  // Lap mode: the lap percent window when the chart was expanded; zooming out stops there.
  const percentWindow = usePercentWindow();
  const [percentLimit, setPercentLimit] = useState<TimeWindow | null>(null);

  return (
    <PlotCard
      ref={cardRef}
      title={
        editing ? (
          <SensorPicker
            value={graph.channel}
            options={options}
            label="Search channels"
            autoFocus
            onPick={(channel) => {
              actions.setGraphChannel(graph.id, channel);
              setEditing(false);
            }}
            onCancel={() => setEditing(false)}
          />
        ) : (
          // The channel's last path segment ("BMS/Pack/Current" → "Current"); the
          // full name on hover.
          <button
            type="button"
            className={styles.cardTitle}
            title={graph.channel}
            onClick={() => setEditing(true)}
          >
            {graph.channel.split("/").at(-1)}
          </button>
        )
      }
      unit={editing ? undefined : unit}
      actions={
        <>
          <IconButton
            label="Expand"
            className={styles.expandButton}
            onClick={() => {
              setPercentLimit(percentWindow);
              setExpanded(true);
            }}
            disabled={missing}
          >
            <Maximize2 />
          </IconButton>
          <Menu
            trigger={
              <IconButton label={`Options for ${graph.channel}`}>
                <MoreHorizontal />
              </IconButton>
            }
            onCloseAutoFocus={(e) => e.preventDefault()}
          >
            <MenuItem onSelect={() => setEditing(true)}>Change channel</MenuItem>
            <MenuItem onSelect={() => actions.duplicateGraph(graph.id)}>Duplicate graph</MenuItem>
            {otherTabs.length > 0 && <MenuSeparator />}
            {otherTabs.map((tab) => (
              <MenuItem key={tab.id} onSelect={() => actions.moveGraph(graph.id, tab.id)}>
                Move to {tab.name}
              </MenuItem>
            ))}
            <MenuSeparator />
            <MenuItem danger onSelect={() => actions.removeGraph(graph.id)}>
              Remove graph
            </MenuItem>
          </Menu>
        </>
      }
    >
      {missing ? (
        <EmptyState message={`Channel "${graph.channel}" isn't available. Pick another.`} />
      ) : (
        <GraphChart name={graph.channel} unit={unit} height={height} />
      )}
      <Modal
        title={unit ? `${graph.channel} (${unit})` : graph.channel}
        size="expanded"
        open={expanded}
        onOpenChange={setExpanded}
        animateFrom={cardRef}
        actions={<ZoomButtons percentLimit={percentLimit} />}
      >
        <GraphChart
          name={graph.channel}
          unit={unit}
          height="fill"
          wheelZoom
          percentLimit={percentLimit}
        />
      </Modal>
    </PlotCard>
  );
}

// The expanded chart's zoom controls. They change the shared window, so every chart follows.
// In lap mode they zoom the lap percent window instead, as the lap charts and track map do.
function ZoomButtons({ percentLimit }: { percentLimit: TimeWindow | null }) {
  const { zoomBy, resetWindow, zoomPercentBy, resetPercentWindow } = useDashboardActions();
  const lapMode = useLapMode();
  const percentWindow = usePercentWindow();
  const visible = useVisibleWindow();
  const zoomLimit = useZoomLimit();
  const zoomed = lapMode ? percentWindow !== null : visible !== null;
  // Zooming out stops at the window set when the zoom started (in lap mode, when the
  // chart was expanded); Reset goes to the whole run or lap.
  // The whole lap (after Reset) is past the limit, so there's nothing to zoom out to there either.
  const atLimit = lapMode
    ? percentWindow === null || samePercentWindow(percentWindow, percentLimit)
    : sameWindow(visible, zoomLimit);
  const zoom = lapMode ? (factor: number) => zoomPercentBy(factor, percentLimit) : zoomBy;
  return (
    <>
      <IconButton label="Zoom in" onClick={() => zoom(0.5)}>
        <ZoomIn />
      </IconButton>
      <IconButton label="Zoom out" onClick={() => zoom(2)} disabled={atLimit}>
        <ZoomOut />
      </IconButton>
      <IconButton
        label="Reset zoom"
        onClick={() => (lapMode ? resetPercentWindow() : resetWindow())}
        disabled={!zoomed}
      >
        <RotateCcw />
      </IconButton>
    </>
  );
}

type SensorPickerProps = {
  value?: string;
  options: readonly string[];
  label: string;
  autoFocus?: boolean;
  onPick: (name: string) => void;
  onCancel?: () => void;
};

function SensorPicker({
  value = "",
  options,
  label,
  autoFocus,
  onPick,
  onCancel,
}: SensorPickerProps) {
  const listId = useId();
  const [text, setText] = useState(value);

  return (
    <>
      <input
        className={styles.picker}
        list={listId}
        value={text}
        placeholder={value || label}
        aria-label={label}
        autoFocus={autoFocus}
        onFocus={() => setText("")}
        onChange={(e) => {
          if (options.includes(e.target.value)) onPick(e.target.value);
          else setText(e.target.value);
        }}
        onBlur={() => {
          setText(value);
          onCancel?.();
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") e.currentTarget.blur();
        }}
      />
      <datalist id={listId}>
        {options.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
    </>
  );
}

// The picked laps by lap percent in lap mode, else the run over time.
// The expanded view passes height="fill", wheelZoom and percentLimit (how far wheel zoom
// may zoom out in lap mode), so it shows the same chart as the card.
function GraphChart({
  name,
  unit,
  height,
  wheelZoom,
  percentLimit,
}: {
  name: string;
  unit: string;
  height: number | "fill";
  wheelZoom?: boolean;
  percentLimit?: TimeWindow | null;
}) {
  const lapMode = useLapMode();
  const selectedLaps = useSelectedLaps();
  if (lapMode === undefined) return <LoadingState message="Loading sensor data…" />;
  return lapMode ? (
    <LapSensorChart
      name={name}
      unit={unit}
      height={height}
      wheelZoom={wheelZoom}
      zoomLimit={percentLimit}
      lapIds={selectedLaps}
    />
  ) : (
    <SensorChart name={name} unit={unit} height={height} wheelZoom={wheelZoom} />
  );
}
