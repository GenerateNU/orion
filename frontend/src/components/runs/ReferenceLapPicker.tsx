import { useState } from "react";
import Button from "@components/ui/Button";
import ErrorState from "@components/ui/ErrorState";
import LoadingState from "@components/ui/LoadingState";
import Modal, { ModalClose } from "@components/ui/Modal";
import Select, { type SelectOption } from "@components/ui/Select";
import { useMetrics } from "@hooks/useMetrics";
import { useRunMutations } from "@hooks/useRuns";
import type { LapMetrics } from "@schemas/metrics.schema";
import { parseBackendTime } from "@utils/backendTime";
import { describeError } from "@utils/describeError";
import { formatLapTime } from "@utils/format";
import { referenceLapLabel, type ReferenceLap } from "@utils/referenceLap";
import styles from "./ReferenceLapPicker.module.css";

// The Select value for "no pick": the pipeline picks the most typical lap.
const AUTOMATIC = "auto";

function lapOptions(laps: readonly LapMetrics[], reference: ReferenceLap): SelectOption[] {
  const { requested_lap_id, used_lap_id, best_lap_id, best_lap_time_s } = reference;
  const automatic =
    requested_lap_id === null && used_lap_id !== null
      ? `Automatic (most typical lap, now lap ${used_lap_id})`
      : "Automatic (most typical lap)";
  return [
    { value: AUTOMATIC, label: automatic },
    ...laps.map((lap) => {
      const seconds = (parseBackendTime(lap.end_time) - parseBackendTime(lap.start_time)) / 1000;
      const gap =
        lap.lap_id === best_lap_id
          ? "fastest"
          : best_lap_time_s === null
            ? null
            : `+${(seconds - best_lap_time_s).toFixed(2)}s`;
      return {
        value: String(lap.lap_id),
        label: (
          <span className={styles.lapOption}>
            <span>Lap {lap.lap_id}</span>
            <span>{formatLapTime(seconds)}</span>
            <span>{gap}</span>
          </span>
        ),
      };
    }),
  ];
}

type ReferenceLapPickerProps = {
  runId: string;
  // The run's name, for the button's accessible label.
  runLabel: string;
  reference: ReferenceLap;
  // A pipeline request for the run is in flight.
  disabled?: boolean;
  // Queues the lap progress step, which applies a saved pick.
  onApply: () => void;
  className?: string;
};

// The selected run's reference lap: a button saying which lap the ideal lap (the
// line every lap percentage is measured along) is built from, opening a picker.
// Saving the pick, then queuing the lap progress step, are two requests, so the
// pick is committed before the step reads it.
export default function ReferenceLapPicker({
  runId,
  runLabel,
  reference,
  disabled = false,
  onApply,
  className,
}: ReferenceLapPickerProps) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState(AUTOMATIC);
  const [saveError, setSaveError] = useState<unknown>(null);
  const { metrics, metricsIsLoading, metricsError } = useMetrics(runId, { enabled: open });
  const { setReferenceLap, isSettingReferenceLap } = useRunMutations();

  const options = lapOptions(metrics?.laps ?? [], reference);
  // A pick the run no longer has can't be shown, so it reads as automatic.
  const selected = options.some((option) => option.value === choice) ? choice : AUTOMATIC;

  const handleOpenChange = (next: boolean) => {
    if (next) {
      const { requested_lap_id } = reference;
      setChoice(requested_lap_id === null ? AUTOMATIC : String(requested_lap_id));
      setSaveError(null);
    }
    setOpen(next);
  };

  const save = async () => {
    setSaveError(null);
    try {
      await setReferenceLap({ runId, lapId: selected === AUTOMATIC ? null : Number(selected) });
    } catch (error) {
      setSaveError(error);
      return;
    }
    setOpen(false);
    onApply();
  };

  const label = referenceLapLabel(reference);

  return (
    <Modal
      title="Reference lap"
      open={open}
      onOpenChange={handleOpenChange}
      trigger={
        <Button
          // Low-key: most users never change it.
          variant="ghost"
          className={className}
          disabled={disabled}
          aria-label={`${label}. Change the reference lap for ${runLabel}`}
        >
          {label}
        </Button>
      }
      footer={
        <>
          <ModalClose>
            <Button variant="ghost">Cancel</Button>
          </ModalClose>
          <Button onClick={save} disabled={!metrics || isSettingReferenceLap}>
            {isSettingReferenceLap ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <p className={styles.intro}>
        Every lap's percentage is measured along this lap. Saving rebuilds them, which takes a few
        seconds.
      </p>
      {metricsIsLoading ? (
        <LoadingState message="Loading laps…" />
      ) : metricsError ? (
        <ErrorState error={metricsError} />
      ) : (
        <Select label="Lap" options={options} value={selected} onValueChange={setChoice} />
      )}
      {saveError !== null && (
        <p className={styles.error} role="alert">
          Couldn't save the reference lap. {describeError(saveError)}
        </p>
      )}
    </Modal>
  );
}
