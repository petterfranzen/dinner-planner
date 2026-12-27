import { useTexts } from "../i18n";
import { useRecipes } from "../kitchen/recipes";
import { Bench, Loose } from "../plate/Loose";
import { Icon, Link } from "../ui/bits";
import { StarterPicker } from "./Starters";

const HEAD = ["tomat", "citron", "basilika", "morot"];

/** The first visit: pick a few dinners, then plan with them. */
export function Welcome({ name, onDone }: { name: string | null; onDone: () => void }) {
  const t = useTexts();
  const have = useRecipes()?.length ?? 0;
  return (
    <main className="welcome">
      <Loose foods={HEAD} places={6} />
      <header className="page-head">
        <p className="hand">{t.welcome.hungry}</p>
        <h1>{t.welcome.title(name && name.split(" ")[0])}</h1>
        <p className="lead">{t.welcome.lead}</p>
        <Link className="btn soft" to="/add">
          <Icon name="link" size={20} /> {t.welcome.own}
        </Link>
      </header>
      <StarterPicker>
        <button className={have === 0 ? "btn soft" : "btn"} onClick={onDone}>
          {have === 0 ? t.welcome.skip : t.welcome.plan(have)}
        </button>
      </StarterPicker>
    </main>
  );
}
