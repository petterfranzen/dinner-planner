import { dayAndMonth, dayName, dayShort } from "../dateUtils";
import { dinnerOf, EATING_OUT, LEFTOVERS, setDinner, swapDinners } from "../kitchen/plan";
import type { DayView } from "../kitchen/useKitchen";
import { cap, langOf } from "../lib/text";
import { DishArt, Icon, Link, Sheet, Stepper } from "../ui/bits";
import { OutArt } from "../ui/OutArt";

interface Props {
  week: string;
  view: DayView;
  days: DayView[];
  onClose: () => void;
  onChange: () => void;
}

/** Everything that can be done with one planned dinner. */
export function DaySheet({ week, view, days, onClose, onChange }: Props) {
  const { dinner, title } = view;
  const day = dayName(view.iso);
  const next = days[view.day + 1];

  function serve(servings: number) {
    if (dinner.kind === "recipe") void setDinner(week, view.day, { recipeId: dinner.id, servingsOverride: servings, note: dinner.note });
  }
  /** Tomorrow eats what is left, so tonight cooks twice as much. */
  async function cookDouble() {
    if (dinner.kind !== "recipe" || !next) return;
    onClose();
    const planned = await setDinner(week, next.day, { recipeId: null, servingsOverride: null, note: `${LEFTOVERS}: ${title}` });
    if (planned) await setDinner(week, view.day, { recipeId: dinner.id, servingsOverride: dinner.servings * 2, note: dinner.note }, `Cooking for ${dinner.servings * 2} on ${day}. ${dayName(next.iso)} has leftovers.`);
  }

  return (
    <Sheet label={`${day}: ${title}`} onClose={onClose}>
      <header className="sheet-hero" data-ground={view.ground}>
        <div>
          <p className="quiet">{cap(day)} {dayAndMonth(view.iso)}</p>
          <h2 lang={langOf(title)}>{title}</h2>
          {dinner.kind === "leftovers" && <p>{LEFTOVERS}</p>}
          {dinner.kind === "out" && dinner.detail && <p>{EATING_OUT}</p>}
        </div>
        {view.dish ? <DishArt dish={view.dish} photoOf={view.recipeId} /> : dinner.kind === "out" ? <OutArt /> : <DishArt dish={{ title, foods: [] }} />}
      </header>

      {dinner.kind === "recipe" && (
        <div className="sheet-row">
          <Link className="btn" to={`/recipes/${dinner.id}`}>
            Open recipe
          </Link>
          <Stepper value={dinner.servings} onChange={serve} />
        </div>
      )}

      <fieldset className="move">
        <legend>Move or swap with</legend>
        <div className="move-days">
          {days.map((other) => (
            <button
              key={other.day}
              disabled={other.day === view.day}
              data-ground={other.ground}
              aria-label={`${dayName(other.iso)}, ${other.title}`}
              onClick={() => {
                onClose();
                void swapDinners(week, view.day, other.day, other.dinner.kind === "none" ? `Moved to ${dayName(other.iso)}.` : `Swapped ${day} and ${dayName(other.iso)}.`);
              }}
            >
              {dayShort(other.iso)}
            </button>
          ))}
        </div>
      </fieldset>

      <ul className="actions">
        <li>
          <button onClick={onChange}>
            <Icon name="swap" /> Choose something else
          </button>
        </li>
        {dinner.kind === "recipe" && next && (
          <li>
            <button onClick={cookDouble}>
              <Icon name="leftovers" />
              <span>
                Cook double, leftovers on {dayName(next.iso)}
                {next.dinner.kind !== "none" && <small>Instead of {next.title}</small>}
              </span>
            </button>
          </li>
        )}
        {view.others.map((entry) => {
          const other = dinnerOf(entry);
          return other.kind === "none" ? null : (
            <li key={entry.id}>
              <button onClick={() => void setDinner(week, view.day, null, `${other.title} is off.`, entry.meal_type)}>
                <Icon name="close" /> Remove {entry.meal_type}: {other.title}
              </button>
            </li>
          );
        })}
        <li>
          <button
            onClick={() => {
              onClose();
              void setDinner(week, view.day, null, `${day} is free again.`);
            }}
          >
            <Icon name="trash" /> Take it off the week
          </button>
        </li>
      </ul>
    </Sheet>
  );
}
