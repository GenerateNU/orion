import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { showToast } from "@components/ui/toastStore";
import { useRunMutations } from "@hooks/useRuns";
import { RUN_NAME_MAX_LENGTH } from "@schemas/run.schema";
import styles from "./RunNameEditor.module.css";

type RunNameEditorProps = {
  runId: string;
  // The current name; null if the run is unnamed.
  name: string | null;
  // What the run is called while unnamed (its start time), shown as the placeholder.
  defaultName: string;
  onDone: () => void;
};

// Inline rename for a run, in place of its heading: same font and position, sized to
// the text, so nothing around it moves. Enter or clicking away saves; Escape cancels.
// Saving a blank name clears it. A name another run already has (ignoring case) is
// rejected by the backend with a 409, shown as a toast and a red ring.
export default function RunNameEditor({ runId, name, defaultName, onDone }: RunNameEditorProps) {
  const [value, setValue] = useState(name ?? "");
  const [error, setError] = useState<string>();
  const { renameRun, isRenamingRun } = useRunMutations();
  const inputRef = useRef<HTMLInputElement>(null);
  const hintId = useId();
  // Set while a save is in flight, so the blur that can follow doesn't save twice.
  const savingRef = useRef(false);
  // Set once the editor is closing, so a blur as it unmounts doesn't save again.
  const closedRef = useRef(false);
  const close = () => {
    closedRef.current = true;
    onDone();
  };

  // Enter submits the form (the browser's implicit submission, which also leaves
  // Enter alone while an IME is composing).
  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    if (savingRef.current || closedRef.current) return;
    const next = value.trim() || null;
    if (next === name) return close();
    savingRef.current = true;
    try {
      await renameRun({ runId, name: next });
      showToast("success", next ? `Renamed to “${next}”` : "Run name cleared");
      close();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Couldn't rename the run.";
      showToast("error", message);
      // Clicked away while saving: that blur was ignored, so close now rather than
      // leave the field open with nothing focused. The toast still says why.
      if (document.activeElement !== inputRef.current) return close();
      setError(message);
    } finally {
      savingRef.current = false;
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  };

  return (
    <form className={styles.form} onSubmit={save}>
      {/* The sizer holds an invisible copy of the text, so the field is exactly as
          wide as what's typed (or the placeholder) in whatever font it inherits. */}
      <span className={styles.sizer} data-value={value || defaultName}>
        <input
          ref={inputRef}
          className={styles.input}
          aria-label="Run name"
          aria-describedby={hintId}
          aria-invalid={error ? true : undefined}
          placeholder={defaultName}
          value={value}
          maxLength={RUN_NAME_MAX_LENGTH}
          // Drops the browser's ~20-character minimum width, so the sizer's copy of
          // the text alone decides how wide the field is.
          size={1}
          autoFocus
          enterKeyHint="done"
          // Read-only rather than disabled while saving: disabling would drop focus.
          readOnly={isRenamingRun}
          onChange={(event) => {
            setValue(event.target.value);
            setError(undefined);
          }}
          onKeyDown={onKeyDown}
          // Clicking away saves, like Enter.
          onBlur={() => void save()}
        />
      </span>
      {/* There are no Save/Cancel buttons, so say how to finish. */}
      <span id={hintId} className="sr-only">
        Press Enter or click away to save, or Escape to cancel.
      </span>
    </form>
  );
}
