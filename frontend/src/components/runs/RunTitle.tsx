import { useState } from "react";
import { Pencil } from "lucide-react";
import RunNameEditor from "@components/runs/RunNameEditor";
import IconButton from "@components/ui/IconButton";
import { cx } from "@utils/classNames";
import { defaultRunName, runName, type RunNameFields } from "@utils/calendar";
import styles from "./RunTitle.module.css";

type RunTitleProps = {
  run: RunNameFields;
  // Names live on the OrionDB run, so only runs OrionDB has can be renamed.
  canRename: boolean;
  // The element holding the name, e.g. "h3" for a heading.
  as?: "h3" | "span";
  id?: string;
  // Sets the font (the editor inherits it) and the layout in the parent.
  className?: string;
};

// A run's name with a Rename button after it, shown on hover or keyboard focus.
// Renaming swaps the name for RunNameEditor in place, in the same font; the row
// keeps its height either way.
export default function RunTitle({
  run,
  canRename,
  as: Name = "span",
  id,
  className,
}: RunTitleProps) {
  const [isRenaming, setIsRenaming] = useState(false);

  return (
    <div className={cx(styles.title, className)}>
      {isRenaming && canRename ? (
        <RunNameEditor
          runId={run.runId}
          name={run.name}
          defaultName={defaultRunName(run)}
          onDone={() => setIsRenaming(false)}
        />
      ) : (
        <>
          <Name
            id={id}
            className={styles.name}
            title={run.runId}
            // Mouse shortcut for the Rename button beside it.
            onDoubleClick={canRename ? () => setIsRenaming(true) : undefined}
          >
            {runName(run)}
          </Name>
          {canRename && (
            <IconButton
              className={styles.rename}
              label="Rename run"
              onClick={() => setIsRenaming(true)}
            >
              <Pencil aria-hidden="true" />
            </IconButton>
          )}
        </>
      )}
    </div>
  );
}
