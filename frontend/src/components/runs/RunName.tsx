import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Pencil } from "lucide-react";
import IconButton from "@components/ui/IconButton";
import Input from "@components/ui/Input";
import { showToast } from "@components/ui/toastStore";
import { useRunMutations } from "@hooks/useRuns";
import { RUN_NAME_MAX_LENGTH } from "@schemas/run.schema";
import { defaultRunName, runName } from "@utils/calendar";
import { describeError } from "@utils/describeError";
import type { RunRow } from "@utils/runRows";
import styles from "./RunName.module.css";

type RunNameProps = {
  row: RunRow;
  // id for the heading, so the surrounding section can be labelled by it.
  headingId: string;
};

// The selected run's name (Heading/H3) with a pencil to rename it in place.
// Only Enter saves; Escape or clicking away leaves the name as it was. An empty name
// resets it to the default "Run 3adaad41". Only runs in OrionDB (canOpen) can be renamed: the
// others have nowhere to store a name yet.
export default function RunName({ row, headingId }: RunNameProps) {
  const { renameRun, isRenamingRun } = useRunMutations();
  const [draft, setDraft] = useState<string | null>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  // Enter disables the field while saving, which can blur it: don't cancel then.
  const savingRef = useRef(false);
  const editing = draft !== null;

  // Focus goes back to the pencil, except when the user clicked away (blur): then it
  // stays where they clicked.
  function stopEditing(restoreFocus: boolean) {
    setDraft(null);
    // After React has swapped the field back for the button.
    if (restoreFocus) requestAnimationFrame(() => editButtonRef.current?.focus());
  }

  async function save() {
    if (draft === null || savingRef.current) return;
    const trimmed = draft.trim();
    const name = trimmed === "" || trimmed === defaultRunName(row.runId) ? null : trimmed;
    if (name === row.name) {
      stopEditing(true);
      return;
    }
    savingRef.current = true;
    try {
      await renameRun({ runId: row.runId, name });
      stopEditing(true);
    } catch (error) {
      showToast("error", `Couldn't rename the run: ${describeError(error)}`);
    } finally {
      savingRef.current = false;
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void save();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.stopPropagation();
      stopEditing(true);
    }
  }

  if (editing) {
    return (
      <form className={styles.form} onSubmit={handleSubmit}>
        <Input
          className={styles.input}
          aria-label="Run name"
          value={draft}
          placeholder={defaultRunName(row.runId)}
          maxLength={RUN_NAME_MAX_LENGTH}
          disabled={isRenamingRun}
          autoFocus
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={() => {
            if (!savingRef.current) stopEditing(false);
          }}
        />
      </form>
    );
  }

  return (
    <div className={styles.name}>
      <h3 id={headingId} className={styles.heading} title={row.runId}>
        {runName(row)}
      </h3>
      {row.canOpen && (
        <IconButton ref={editButtonRef} label="Rename run" onClick={() => setDraft(runName(row))}>
          <Pencil />
        </IconButton>
      )}
    </div>
  );
}
