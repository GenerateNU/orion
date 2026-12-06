import RaceCar from "@components/layout/RaceCar";
import { cx } from "@utils/classNames";
import styles from "./PipelineLoader.module.css";

type PipelineLoaderProps = {
  // Accessible name of the progress bar, e.g. "Processing: Run 3adaad41".
  label: string;
  // Shown after the text, e.g. "· #2 in queue".
  detail?: string;
  // The job succeeded: the car zooms from wherever it is past the flag and off.
  finished?: boolean;
};

// The selected run's pipeline is queued or running: "Racing towards your metrics…"
// over a row of tiles that light up red behind the race car, with a checkered flag
// at the finish. The car crosses once: it creeps slowly toward the flag (it doesn't
// show real progress; the backend reports none), then zooms past the flag and off
// the edge once the job is done.
export default function PipelineLoader({ label, detail, finished = false }: PipelineLoaderProps) {
  const tiles = Array.from({ length: 14 }, (_, index) => <span key={index} />);

  return (
    <div className={styles.loader}>
      <p className={styles.text}>
        Racing towards your metrics…{detail && <span className={styles.detail}> {detail}</span>}
      </p>
      <div className={styles.track} role="progressbar" aria-label={label}>
        <span className={styles.flag} />
        <div className={cx(styles.lane, finished && styles.finished)}>
          <div className={styles.tiles}>{tiles}</div>
          <div className={cx(styles.tiles, styles.lit)}>{tiles}</div>
          <RaceCar quiet className={styles.car} />
        </div>
      </div>
    </div>
  );
}
