import type { ReactNode } from "react";
import { cx } from "@utils/classNames";
import styles from "./PageHeader.module.css";

type PageHeaderProps = {
  title: string;
  description?: ReactNode;
  // Shown beside the title, e.g. a StatusBadge.
  badge?: ReactNode;
  // Right after the title, e.g. a Rename IconButton. Hidden until the title is
  // hovered or the action is focused (always shown on touch screens).
  titleAction?: ReactNode;
  // Replaces the title and its action while set, e.g. an inline rename field.
  titleEditor?: ReactNode;
  // Mouse shortcut on the title, e.g. to start renaming. Pair it with a titleAction
  // so keyboard users can do the same.
  onTitleDoubleClick?: () => void;
  // Right-aligned page actions.
  actions?: ReactNode;
  // "page": a section title (Runs). "entity": a monospace identifier (a run id).
  variant?: "page" | "entity";
};

// The <h1> of every view.
export default function PageHeader({
  title,
  description,
  badge,
  titleAction,
  titleEditor,
  onTitleDoubleClick,
  actions,
  variant = "page",
}: PageHeaderProps) {
  return (
    <header className={cx(styles.header, variant === "entity" && styles.entity)}>
      <div className={styles.text}>
        <div className={cx(styles.titleRow, titleEditor != null && styles.editing)}>
          {titleEditor ? (
            <div className={styles.titleEditor}>{titleEditor}</div>
          ) : (
            <div className={styles.titleGroup}>
              <h1 className={styles.title} onDoubleClick={onTitleDoubleClick}>
                {title}
              </h1>
              {titleAction}
            </div>
          )}
          {badge}
        </div>
        {description && <p className={styles.description}>{description}</p>}
      </div>
      {actions && <div>{actions}</div>}
    </header>
  );
}
