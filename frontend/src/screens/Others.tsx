import { dinnerOf, setDinner } from "../kitchen/plan";
import type { DayView } from "../kitchen/useKitchen";
import { cap, langOf } from "../lib/text";
import { dayName } from "../dateUtils";
import { Icon } from "../ui/bits";

/**
 * Breakfasts and lunches from before the app planned dinners only. New ones
 * can't be made, but what someone wrote stays where they put it, still counts
 * on the shopping list, and goes when they take it away.
 */
export function Others({ view, week }: { view: DayView; week: string }) {
  if (view.others.length === 0) return null;
  return (
    <ul className="others">
      {view.others.map((entry) => {
        const meal = dinnerOf(entry);
        if (meal.kind === "none") return null;
        const title = "detail" in meal && meal.detail ? `${meal.title}: ${meal.detail}` : meal.title;
        return (
          <li key={entry.id}>
            <span>
              {cap(entry.meal_type)}: <span lang={langOf(title)}>{title}</span>
            </span>
            <button className="round" aria-label={`Remove ${dayName(view.iso)}'s ${entry.meal_type}, ${title}`} onClick={() => void setDinner(week, view.day, null, `${title} is off.`, entry.meal_type)}>
              <Icon name="close" size={16} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
