import { useEffect, useState } from "react";
import { useLang, useTexts } from "../i18n";
import { LanguageSwitch } from "../i18n/LanguageSwitch";
import { loadStarters, startersHere } from "../starters";
import { licencePage, STARTER_PHOTOS } from "../starters/photos";
import { DishArt } from "../ui/bits";
import { Wordmark } from "../ui/Wordmark";

/** Who took the photos that come with the app, at /photos. Public, as they are on the sign-in page too. */
export function PhotosPage() {
  const t = useTexts();
  const lang = useLang();
  // The dishes' names are in a file of their own. The credits are here without it.
  const [starters, setStarters] = useState(startersHere);
  useEffect(() => void loadStarters().then(setStarters, () => {}), []);
  useEffect(() => {
    document.title = `${t.photos.title} · Dinner planner`;
  }, [t]);
  return (
    <div className="privacy">
      <header>
        <a href="/" aria-label={t.photos.start}>
          <Wordmark />
        </a>
        <LanguageSwitch />
      </header>
      <main>
        <h1>{t.photos.title}</h1>
        <p className="lead">{t.photos.lead}</p>
        <p>{t.photos.changed}</p>
        <ul className="credits">
          {Object.entries(STARTER_PHOTOS).map(([id, photo]) => {
            const title = starters?.find((s) => s.id === id)?.[lang].title;
            return (
              <li key={id}>
                <DishArt dish={{ title: title ?? id, photo }} />
                <div>
                  {title && <h2>{title}</h2>}
                  <p>
                    {t.photos.by(photo.by)}{" "}
                    <a href={licencePage(photo.licence)} target="_blank" rel="noreferrer">
                      {photo.licence}
                    </a>
                  </p>
                  <p>
                    <a href={photo.page} target="_blank" rel="noreferrer" aria-label={title && t.photos.originalOf(title)}>
                      {t.photos.original}
                    </a>
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      </main>
    </div>
  );
}
