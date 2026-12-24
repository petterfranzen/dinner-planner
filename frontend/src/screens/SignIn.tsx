import type { AuthProvider } from "../api/client";
import type { IconName } from "../ui/iconPaths";
import { STARTERS } from "../starters";
import { Loose } from "../plate/Loose";
import { DishArt, Icon } from "../ui/bits";
import { Wordmark } from "../ui/Wordmark";
import { starterDish } from "./Starters";

const LOGO: Record<string, IconName> = { google: "google", github: "github" };

const AROUND = ["tomat", "dill", "citron", "blåbär", "rödlök", "basilika", "chili", "potatis", "lingon", "champinjon", "morot", "vitlök"];
const SERVED = [STARTERS[2], STARTERS[0], STARTERS[1]];

export function SignIn({ providers, failed, invited }: { providers: AuthProvider[]; failed: boolean; invited: boolean }) {
  return (
    <main className="sign-in">
      <Loose foods={AROUND} places={12} />
      <section>
        <Wordmark />
        <h1>
          What&rsquo;s for dinner <span className="hand">this week?</span>
        </h1>
        <p className="lead">
          {invited
            ? "You’ve been invited to plan dinners with someone. Sign in to see who it is; nothing is shared until you say yes."
            : "Decide once, on the sofa. Then cook from your own recipes and shop from one list."}
        </p>
        {failed && (
          <p className="error" role="alert">
            Sign-in didn&rsquo;t work. Please try again.
          </p>
        )}
        <div className="sign-in-buttons">
          {providers.map((p, i) => (
            <a key={p.id} href={`/api/auth/login/${p.id}`} className={i ? "btn soft" : "btn"}>
              {LOGO[p.id] && <Icon name={LOGO[p.id]} size={22} />} Continue with {p.name}
            </a>
          ))}
        </div>
        <p className="quiet small">
          Free, no ads. We store your name and what you write here, never your email address. <a href="/privacy">How your data is handled</a>
        </p>
      </section>
      <div className="sign-in-plates" aria-hidden="true">
        {SERVED.map((starter) => (
          <DishArt key={starter.title} dish={starterDish(starter)} />
        ))}
      </div>
    </main>
  );
}
