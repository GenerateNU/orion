import { useState } from "react";
import { Popover } from "radix-ui";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import Button from "@components/ui/Button";
import IconButton from "@components/ui/IconButton";
import { cx } from "@utils/classNames";
import type { MonthKey } from "@utils/calendar";
import styles from "./MonthPicker.module.css";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const pad2 = (n: number) => String(n).padStart(2, "0");
const yearOf = (month: MonthKey) => Number(month.slice(0, 4));

type MonthPickerProps = {
  // The month shown, and its heading text ("Aug 2026"): the popover's trigger.
  month: MonthKey;
  label: string;
  onMonthSelect: (month: MonthKey) => void;
};

// The calendar heading as a button that opens a month picker: a year with ‹ ›,
// then its twelve months. Built from IconButton and Button on the Menu's popover
// surface (Figma has no date picker yet).
export default function MonthPicker({ month, label, onMonthSelect }: MonthPickerProps) {
  const [open, setOpen] = useState(false);
  // The year browsed in the popover; starts at the shown month's each time it opens.
  const [year, setYear] = useState(() => yearOf(month));

  function handleOpenChange(next: boolean) {
    if (next) setYear(yearOf(month));
    setOpen(next);
  }

  function chooseMonth(monthIndex: number) {
    onMonthSelect(`${year}-${pad2(monthIndex + 1)}`);
    setOpen(false);
  }

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      <Popover.Trigger asChild>
        <button type="button" className={styles.trigger} aria-label={`${label}, choose month`}>
          {label}
          <ChevronDown aria-hidden="true" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className={styles.popover}
          align="start"
          sideOffset={4}
          aria-label="Choose month"
        >
          <div className={styles.yearRow}>
            <IconButton label="Previous year" onClick={() => setYear(year - 1)}>
              <ChevronLeft />
            </IconButton>
            <span className={styles.year} aria-live="polite">
              {year}
            </span>
            <IconButton label="Next year" onClick={() => setYear(year + 1)}>
              <ChevronRight />
            </IconButton>
          </div>

          <div className={styles.months} role="group" aria-label={`Months of ${year}`}>
            {MONTHS.map((name, index) => {
              const key = `${year}-${pad2(index + 1)}`;
              return (
                <Button
                  key={name}
                  variant="ghost"
                  size="sm"
                  className={cx(key === month && styles.selected)}
                  aria-pressed={key === month}
                  onClick={() => chooseMonth(index)}
                >
                  {name}
                </Button>
              );
            })}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
