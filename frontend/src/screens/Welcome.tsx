import { useRecipes } from "../kitchen/recipes";
import { Bench, Loose } from "../plate/Loose";
import { count } from "../lib/text";
import { Icon, Link } from "../ui/bits";
import { StarterShelf } from "./Starters";

const HEAD = ["tomat", "citron", "basilika", "morot"];

/** The first visit: pick a few dinners, then plan with them. */
export function Welcome({ name, onDone }: { name: string | null; onDone: () => void }) {
  const have = useRecipes()?.length ?? 0;
  return (
    <main className="welcome">
      <Loose foods={HEAD} places={6} />
      <header className="page-head">
        <p className="hand">Hungry?</p>
        <h1>{name ? `Welcome, ${name.split(" ")[0]}` : "Welcome"}</h1>
        <p className="lead">A week of dinners starts with a few you like. Tap the ones you&rsquo;d eat, or bring your own.</p>
        <Link className="btn soft" to="/add">
          <Icon name="link" size={20} /> Paste a recipe of mine
        </Link>
      </header>
      <StarterShelf />
      <Bench from={2} />
      <div className="welcome-foot">
        <button className={have === 0 ? "btn soft" : "btn"} onClick={onDone}>
          {have === 0 ? "Skip to the week" : `Plan my week with ${count(have, "recipe")}`}
        </button>
      </div>
    </main>
  );
}
