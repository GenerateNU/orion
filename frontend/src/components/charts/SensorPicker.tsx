import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { Popover } from "radix-ui";
import type { SensorResponse } from "@schemas/sensor.schema";
import { cx } from "@utils/classNames";
import styles from "./SensorPicker.module.css";

type SensorPickerProps = {
  // The channel being replaced, shown as the placeholder.
  value?: string;
  options: readonly SensorResponse[];
  label: string;
  autoFocus?: boolean;
  onPick: (name: string) => void;
  onCancel?: () => void;
};

const ALL = "All";
// Rows per system while All is picked; "Show all" switches to that system.
const PER_GROUP = 5;
// Rows for one system (BMS alone has over a thousand): past this, type to narrow.
const MAX_ROWS = 100;

const systemOf = (name: string) => name.split("/")[0];

// A channel's own name, then the path to it. A numbered last part keeps its
// parent: "BMS/PerCell/Alpha/0/Volts/3" is "Volts 3" in "BMS / PerCell / Alpha / 0".
function splitName(name: string) {
  const parts = name.split("/");
  const keep = parts.length > 2 && /^\d+$/.test(parts[parts.length - 1]) ? 2 : 1;
  return { leaf: parts.slice(-keep).join(" "), path: parts.slice(0, -keep).join(" / ") };
}

function Highlight({ text, term }: { text: string; term: string | undefined }) {
  const at = term ? text.toLowerCase().indexOf(term) : -1;
  if (!term || at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark className={styles.match}>{text.slice(at, at + term.length)}</mark>
      {text.slice(at + term.length)}
    </>
  );
}

// Channel search: type to filter (every word must appear in the path), narrow by
// system with the chips, then click a row or use ↑↓ and ↵. Focus stays in the
// input; the results float below it. Leaving the input cancels.
export default function SensorPicker({
  value = "",
  options,
  label,
  autoFocus,
  onPick,
  onCancel,
}: SensorPickerProps) {
  const listId = useId();
  const [query, setQuery] = useState("");
  const [system, setSystem] = useState(ALL);
  const [activeIndex, setActiveIndex] = useState(0);

  // Systems by how many channels they have, most first.
  const counts = new Map<string, number>();
  for (const option of options) {
    const key = systemOf(option.name);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const systems = [...counts.keys()].sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0));

  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = options.filter((option) =>
    terms.every((term) => option.name.toLowerCase().includes(term)),
  );
  const matchedSystems = new Set(matches.map((option) => systemOf(option.name)));
  const inSystem = (key: string) => matches.filter((option) => systemOf(option.name) === key);

  const groups =
    system === ALL
      ? systems
          .map((key) => ({ key, all: inSystem(key) }))
          .filter((group) => group.all.length > 0)
          .map(({ key, all }) => ({ key, rows: all.slice(0, PER_GROUP), total: all.length }))
      : [
          {
            key: system,
            rows: inSystem(system).slice(0, MAX_ROWS),
            total: inSystem(system).length,
          },
        ];
  const rows = groups.flatMap((group) => group.rows);
  const active = Math.min(activeIndex, rows.length - 1);
  const optionId = (index: number) => `${listId}-${index}`;

  // Keep the highlighted row in view as ↑↓ move it.
  useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [listId, active]);

  const chooseSystem = (key: string) => {
    setSystem(key);
    setActiveIndex(0);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex(Math.min(active + 1, rows.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex(Math.max(active - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (rows[active]) onPick(rows[active].name);
    } else if (event.key === "Escape") {
      event.currentTarget.blur();
    }
  };

  let index = 0;
  return (
    <Popover.Root open modal={false}>
      <Popover.Anchor asChild>
        <input
          className={styles.input}
          role="combobox"
          aria-label={label}
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={rows[active] ? optionId(active) : undefined}
          placeholder={value || label}
          value={query}
          autoFocus={autoFocus}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={handleKeyDown}
          onBlur={() => {
            setQuery("");
            onCancel?.();
          }}
        />
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          className={styles.popover}
          align="start"
          sideOffset={4}
          // Focus stays in the input, whose blur closes the picker.
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          onMouseDown={(event) => event.preventDefault()}
        >
          <div className={styles.chips} role="group" aria-label="Filter by system">
            {[ALL, ...systems].map((key) => (
              <button
                key={key}
                type="button"
                className={cx(styles.chip, key === system && styles.chipOn)}
                aria-pressed={key === system}
                disabled={key !== ALL && key !== system && !matchedSystems.has(key)}
                onClick={() => chooseSystem(key)}
              >
                {key}
              </button>
            ))}
          </div>

          <div id={listId} role="listbox" aria-label={label} className={styles.list}>
            {groups.map((group) => (
              <div key={group.key} role="group" aria-label={group.key}>
                <div className={styles.groupHeader} aria-hidden="true">
                  <span>{group.key}</span>
                  <span>
                    {group.total.toLocaleString()}{" "}
                    {terms.length ? (group.total === 1 ? "match" : "matches") : "channels"}
                  </span>
                </div>
                {group.rows.map((option) => {
                  const i = index++;
                  const { leaf, path } = splitName(option.name);
                  return (
                    <div
                      key={option.name}
                      id={optionId(i)}
                      role="option"
                      aria-selected={i === active}
                      className={cx(styles.option, i === active && styles.active)}
                      title={option.name}
                      onMouseMove={() => i !== active && setActiveIndex(i)}
                      onClick={() => onPick(option.name)}
                    >
                      <span className={styles.text}>
                        <span className={styles.leaf}>
                          <Highlight text={leaf} term={terms[0]} />
                        </span>
                        {path && <span className={styles.path}>{path}</span>}
                      </span>
                      {option.unit && <span className={styles.unit}>{option.unit}</span>}
                    </div>
                  );
                })}
                {group.total > group.rows.length &&
                  (system === ALL ? (
                    <button
                      type="button"
                      className={styles.more}
                      onClick={() => chooseSystem(group.key)}
                    >
                      Show all {group.total.toLocaleString()} in {group.key}
                    </button>
                  ) : (
                    <p className={styles.more}>
                      {(group.total - group.rows.length).toLocaleString()} more: type to narrow
                    </p>
                  ))}
              </div>
            ))}
            {rows.length === 0 && (
              <p className={styles.empty}>
                No channels match “{query}”{system !== ALL && ` in ${system}`}.
              </p>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
