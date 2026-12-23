import { useRecipes } from "../kitchen/recipes";
import { count } from "../lib/text";
import { Icon, Link } from "../ui/bits";
import { StarterShelf } from "./Starters";

/** The first visit: pick a few dinners, then plan with them. */
export function Welcome({ name, onDone }: { name: string | null; onDone: () => void }) {
  const have = useRecipes()?.length ?? 0;
  return (
    <main className="welcome">
      <header className="page-head">
        <p className="hand">Hungry?</p>
        <h1>{name ? `Welcome, ${name.split(" ")[0]}` : "Welcome"}</h1>
        <p className="lead">A week of dinners starts with a few you like. Tap the ones you&rsquo;d eat, or bring your own.</p>
        <Link className="btn soft" to="/add">
          <Icon name="link" size={20} /> Paste a recipe of mine
        </Link>
      </header>
      <StarterShelf />
      <div className="welcome-foot">
        <button className="btn" disabled={have === 0} onClick={onDone}>
          {have === 0 ? "Pick at least one" : `Plan my week with ${count(have, "recipe")}`}
        </button>
      </div>
    </main>
  );
}
