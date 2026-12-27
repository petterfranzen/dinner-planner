import { useTexts } from "../i18n";
import { stopTimer, useRinging, useTimers, type Timer } from "../kitchen/timers";
import { langOf } from "../lib/text";
import { clock } from "../lib/timers";
import { Icon, Link } from "./bits";

/** Rings, and outside cooking mode also shows what is on the stove, with the way back to it. */
export function Timers({ shown }: { shown: boolean }) {
  const t = useTexts();
  const { timers, now } = useTimers();
  useRinging(timers, now);
  if (!shown || timers.length === 0) return null;
  return (
    <ul className="on-stove" aria-label={t.timers.label}>
      {timers.map((timer) => (
        <TimerRow key={timer.id} timer={timer} now={now} />
      ))}
    </ul>
  );
}

function TimerRow({ timer, now }: { timer: Timer; now: number }) {
  const t = useTexts();
  const left = (timer.endsAt - now) / 1000;
  return (
    <li data-over={left <= 0 || undefined}>
      <Link to={`/recipes/${timer.recipe}/cook?for=${timer.servings}&step=${timer.step + 1}`}>
        <Icon name="timer" size={20} />
        <strong role={left <= 0 ? "alert" : undefined}>{left <= 0 ? t.timers.over : clock(left)}</strong>
        <span lang={langOf(timer.title)}>{timer.title}</span>
      </Link>
      <button className="round" aria-label={t.timers.stop(timer.title, timer.step + 1)} onClick={() => stopTimer(timer.id)}>
        <Icon name="close" size={20} />
      </button>
    </li>
  );
}
