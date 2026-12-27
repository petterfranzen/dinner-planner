import type { AuthProvider } from "../api/client";
import { useTexts } from "../i18n";
import { LanguageSwitch } from "../i18n/LanguageSwitch";
import type { IconName } from "../ui/iconPaths";
import { Loose } from "../plate/Loose";
import { DishArt, Icon } from "../ui/bits";
import { Wordmark } from "../ui/Wordmark";

const LOGO: Record<string, IconName> = { google: "google", github: "github" };

const AROUND = ["tomat", "dill", "citron", "blåbär", "rödlök", "basilika", "chili", "potatis", "lingon", "champinjon", "morot", "vitlök"];
/** Example dishes. Names and foods only: the starter recipes themselves are fetched when they are needed. */
const SERVED = [
  { title: "Röd linssoppa med kokos", foods: ["röda linser", "gul lök", "vitlök", "röd currypasta", "kokosmjölk", "krossade tomater", "lime", "koriander"] },
  { title: "Ugnslax med dill och citronpotatis", foods: ["laxfilé", "potatis", "citron", "dill", "crème fraiche", "olivolja", "haricots verts", "salt"] },
  { title: "Köttbullar med potatismos och lingon", foods: ["blandfärs", "gul lök", "ströbröd", "ägg", "mjölk", "potatis", "smör", "lingonsylt", "gurka"] },
];

export function SignIn({ providers, failed, invited }: { providers: AuthProvider[]; failed: boolean; invited: boolean }) {
  const t = useTexts();
  return (
    <main className="sign-in">
      <Loose foods={AROUND} places={12} />
      <section>
        <Wordmark />
        <h1>{t.signIn.title((text) => <span className="hand">{text}</span>)}</h1>
        <p className="lead">{invited ? t.signIn.invited : t.signIn.lead}</p>
        {failed && (
          <p className="error" role="alert">
            {t.signIn.failed}
          </p>
        )}
        <div className="sign-in-buttons">
          {providers.map((p, i) => (
            <a key={p.id} href={`/api/auth/login/${p.id}`} className={i ? "btn soft" : "btn"}>
              {LOGO[p.id] && <Icon name={LOGO[p.id]} size={22} />} {t.signIn.with(p.name)}
            </a>
          ))}
        </div>
        <p className="quiet small">
          {t.signIn.free} <a href="/privacy">{t.account.privacy}</a>
        </p>
        <LanguageSwitch />
      </section>
      <div className="sign-in-plates" aria-hidden="true">
        {SERVED.map((dish) => (
          <DishArt key={dish.title} dish={dish} />
        ))}
      </div>
    </main>
  );
}
