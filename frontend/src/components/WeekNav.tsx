import { addDays, currentWeekStart, formatWeekRange } from "../dateUtils";

interface Props {
  weekStart: string;
  onChange: (weekStart: string) => void;
}

/** The week the plan and the shopping list both read, with arrows either side
 *  of one compact range. */
export function WeekNav({ weekStart, onChange }: Props) {
  return (
    <section className="week-nav" aria-label="Week">
      <button className="week-arrow" aria-label="Previous week" onClick={() => onChange(addDays(weekStart, -7))}>
        ←
      </button>
      <strong className="week-range">{formatWeekRange(weekStart, addDays(weekStart, 6))}</strong>
      <button className="week-arrow" aria-label="Next week" onClick={() => onChange(addDays(weekStart, 7))}>
        →
      </button>
      <button className="week-today" onClick={() => onChange(currentWeekStart())}>
        Today
      </button>
    </section>
  );
}
