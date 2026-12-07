import { useLayoutEffect, useRef, type CSSProperties } from "react";
import RaceCar from "@components/layout/RaceCar";
import { cx } from "@utils/classNames";
import styles from "./PipelineLoader.module.css";

// queued: waiting its turn, so the car idles on the grid under blinking start lights.
// running: the car creeps toward the flag. done / failed: the job just ended; the
// loader plays its finish (or crash) and SelectedRunDetails unmounts it after.
export type PipelineLoaderState = "queued" | "running" | "done" | "failed";

type PipelineLoaderProps = {
  // Accessible name of the progress bar, e.g. "Processing: Run 3adaad41".
  label: string;
  // Shown after the text, e.g. "· #2 in queue".
  detail?: string;
  state: PipelineLoaderState;
};

const TEXT: Record<PipelineLoaderState, string> = {
  queued: "On the grid, waiting for the green light…",
  running: "Racing towards your metrics…",
  done: "Finished! Your metrics are ready.",
  failed: "Engine failure! The pipeline hit an error.",
};

// Where each confetti (or, on a crash, debris) piece flies (x, y) and how far it
// spins. Mostly up and left from the flag: the track clips anything past its right
// edge. A crash flips every other piece, so debris flies both ways.
const CONFETTI: [number, number, number][] = [
  [-60, -38, 200],
  [-38, -52, -160],
  [-18, -60, 260],
  [4, -56, -220],
  [-80, -24, 140],
  [-48, -30, -300],
  [-26, -44, 180],
  [-8, -40, -120],
  [10, -34, 240],
  [-70, -46, -200],
  [-90, -14, 320],
  [-34, -70, -260],
  [18, -48, 300],
  [-56, -62, 160],
  [24, -20, -180],
  [-100, -36, 220],
];

// On a crash both wheels fly off: how far (x), how high (y) and how much they spin.
const WHEELS: [number, number, number][] = [
  [-120, -52, -1080],
  [100, -64, 1080],
];

// Smoke puffs: an offset (as a fraction of the lane) and a delay. On a finish they
// billow near the flag as the car's tail passes; on a crash, out of the car.
const PUFFS: [number, number][] = [
  [0.04, 0.2],
  [0.1, 0.3],
  [0.17, 0.38],
];

// The selected run's pipeline over a row of tiles that light up red behind the race
// car, with a checkered flag at the finish. The car crosses once: it creeps slowly
// toward the flag (it doesn't show real progress; the backend reports none). Done:
// it zooms past the flag trailing smoke, confetti bursts from the flag, and the
// loader fades and folds away. Failed: it overheats and blows apart.
export default function PipelineLoader({ label, detail, state }: PipelineLoaderProps) {
  const tiles = Array.from({ length: 14 }, (_, index) => <span key={index} />);

  // On a crash, freeze the car where it is: its slow creep is a CSS transition, and
  // otherwise the blast and the grey tiles would keep drifting toward the flag.
  const laneRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const lane = laneRef.current;
    if (state !== "failed" || !lane) return;
    const now = getComputedStyle(lane);
    lane.style.setProperty("--p", now.getPropertyValue("--p"));
    lane.style.setProperty("--lead", now.getPropertyValue("--lead"));
    lane.style.transition = "none";
  }, [state]);

  return (
    <div className={cx(styles.loader, styles[state])}>
      <div className={styles.content}>
        <div className={styles.track} role="progressbar" aria-label={label}>
          <span className={styles.flag} />
          <div ref={laneRef} className={styles.lane}>
            <div className={styles.tiles}>{tiles}</div>
            <div className={cx(styles.tiles, styles.lit)}>{tiles}</div>
            <span className={styles.lights} aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
            <span className={styles.smoke} />
            {PUFFS.map(([at, delay]) => (
              <span
                key={at}
                className={styles.puff}
                style={{ "--at": at, "--delay": `${delay}s` } as CSSProperties}
              />
            ))}
            {/* Speed lines only for the final dash. */}
            <RaceCar quiet={state !== "done"} className={styles.car} />
            <span className={styles.blast} />
            <span className={styles.ring} />
            {WHEELS.map(([x, y, r]) => (
              <span
                key={x}
                className={styles.wheelOff}
                style={{ "--x": `${x}px`, "--y": `${y}px`, "--r": `${r}deg` } as CSSProperties}
              />
            ))}
            <div className={styles.confetti} aria-hidden="true">
              {CONFETTI.map(([x, y, r], index) => (
                <span
                  key={index}
                  style={{ "--x": `${x}px`, "--y": `${y}px`, "--r": `${r}deg` } as CSSProperties}
                />
              ))}
            </div>
          </div>
        </div>
        <p className={styles.text}>
          {TEXT[state]}
          {detail && <span className={styles.detail}> {detail}</span>}
        </p>
      </div>
    </div>
  );
}
