import { useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from "react";
import { Check, X } from "lucide-react";
import IconButton from "@components/ui/IconButton";
import Input from "@components/ui/Input";
import { showToast } from "@components/ui/toastStore";
import { useRunMutations } from "@hooks/useRuns";
import { RUN_NAME_MAX_LENGTH } from "@schemas/run.schema";
import styles from "./RunNameEditor.module.css";

type RunNameEditorProps = {
  runId: string;
  // The current name; null if the run is unnamed.
  name: string | null;
  // "field": a standard Input, errors under it. "inline": edits in place of a heading
  // (same font and position, sized to the text, so nothing around it moves); errors
  // go to a toast and a red ring.
  variant?: "field" | "inline";
  onDone: () => void;
};

// Inline rename for a run: Enter or ✓ saves, Escape or ✕ cancels. Saving a blank
// name clears it. A name another run already has (ignoring case) is rejected by the
// backend with a 409.
export default function RunNameEditor({
  runId,
  name,
  variant = "field",
  onDone,
}: RunNameEditorProps) {
  const [value, setValue] = useState(name ?? "");
  const [error, setError] = useState<string>();
  const { renameRun, isRenamingRun } = useRunMutations();
  const placeholder = `Run ${runId.slice(0, 8)}`;

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    const next = value.trim() || null;
    if (next === name) return onDone();
    try {
      await renameRun({ runId, name: next });
      showToast("success", next ? `Renamed to “${next}”` : "Run name cleared");
      onDone();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Couldn't rename the run.";
      setError(message);
      if (variant === "inline") showToast("error", message);
    }
  };

  const fieldProps = {
    "aria-label": "Run name",
    placeholder,
    value,
    maxLength: RUN_NAME_MAX_LENGTH,
    autoFocus: true,
    disabled: isRenamingRun,
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      setValue(event.target.value);
      setError(undefined);
    },
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onDone();
      }
    },
  };

  return (
    <form className={styles.form} onSubmit={save}>
      {variant === "inline" ? (
        // The sizer holds an invisible copy of the text, so the field is exactly as
        // wide as what's typed (or the placeholder) in whatever font it inherits.
        <span className={styles.sizer} data-value={value || placeholder}>
          <input
            {...fieldProps}
            className={styles.inline}
            aria-invalid={error ? true : undefined}
          />
        </span>
      ) : (
        <Input {...fieldProps} className={styles.input} error={error} />
      )}
      <IconButton type="submit" variant="secondary" label="Save name" disabled={isRenamingRun}>
        <Check aria-hidden="true" />
      </IconButton>
      <IconButton label="Cancel rename" disabled={isRenamingRun} onClick={onDone}>
        <X aria-hidden="true" />
      </IconButton>
    </form>
  );
}
