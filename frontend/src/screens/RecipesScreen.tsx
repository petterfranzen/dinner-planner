import { useEffect, useState } from "react";
import { Bench, Loose } from "../plate/Loose";
import { useTexts } from "../i18n";
import { useKitchen } from "../kitchen/useKitchen";
import { coverage } from "../lib/ideas";
import { findRecipes } from "../lib/search";
import { langOf } from "../lib/text";
import { DishArt, Icon, Link } from "../ui/bits";
import { sizeOf } from "../ui/title";

const FILTERS = ["all", "quick", "home", "lately"] as const;
const AROUND = ["morot", "citron", "tomat", "champinjon", "rödlök", "basilika"];
type Filter = (typeof FILTERS)[number];

/** Every recipe served: the plate first, then its name. */
export function RecipesScreen() {
  const t = useTexts();
  const kitchen = useKitchen();
  const { recipes, details, pantry, lastCooked, minutes, dish } = kitchen;
  // Kept with this place in the history, so that it is there again after Back from a recipe.
  const [query, setQuery] = useState<string>(() => history.state?.query ?? "");
  const [filter, setFilter] = useState<Filter>(() => history.state?.filter ?? "all");
  useEffect(() => history.replaceState({ ...history.state, query, filter }, ""), [query, filter]);

  const listed = query.trim()
    ? findRecipes(query, recipes ?? [], details)
    : (recipes ?? []).map((recipe) => {
        const time = minutes(recipe.id);
        return { recipe, reason: time ? t.week.about(time) : t.recipes.serves(recipe.servings) };
      });
  const share = (id: number) => {
    const { needed, found } = coverage(details[id], pantry);
    return needed ? found.length / needed : 0;
  };
  const shown = listed
    .filter(({ recipe }) => {
      const time = minutes(recipe.id);
      if (filter === "quick") return time !== null && time <= 30;
      if (filter === "home") return share(recipe.id) > 0;
      if (filter === "lately") return !lastCooked[recipe.id];
      return true;
    })
    .sort((a, b) => (filter === "home" ? share(b.recipe.id) - share(a.recipe.id) : 0));

  if (recipes?.length === 0) {
    return (
      <main className="recipes">
        <header className="page-head">
          <h1>{t.recipes.title}</h1>
          <p className="quiet">{t.recipes.emptyLead}</p>
          <Link className="btn" to="/add">
            <Icon name="plus" size={20} /> {t.recipes.add}
          </Link>
          <Link className="btn soft" to="/add/ours">
            {t.recipes.pickOurs}
          </Link>
        </header>
        <Bench from={4} />
      </main>
    );
  }

  return (
    <main className="recipes">
      <header className="page-head">
        <h1>{t.recipes.title}</h1>
        <label className="search">
          <Icon name="search" size={20} />
          <input
            type="search"
            aria-label={t.recipes.search}
            placeholder={t.pick.searchHint}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <div className="filters" role="group" aria-label={t.recipes.show}>
          {FILTERS.map((id) => (
            <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>
              {t.recipes.filters[id]}
            </button>
          ))}
        </div>
      </header>
      <p className="hidden" role="status">
        {recipes ? t.count.recipes(shown.length) : t.recipes.loading}
      </p>
      <ul className="menu">
        {shown.map(({ recipe, reason }) => {
          const plate = dish(recipe);
          const { needed, found } = coverage(details[recipe.id], pantry);
          return (
            <li key={recipe.id}>
              <Link to={`/recipes/${recipe.id}`}>
                <DishArt dish={plate} />
                <strong lang={langOf(recipe.title)} data-size={sizeOf(recipe.title)}>
                  {recipe.title}
                </strong>
                <small>{filter === "home" && !query ? t.recipes.home(found.length, needed) : reason}</small>
              </Link>
            </li>
          );
        })}
      </ul>
      {recipes && shown.length === 0 && (
        <div className="none">
          <Loose foods={AROUND} places={6} />
          <p>{t.recipes.noMatch}</p>
          <button
            className="text-btn"
            onClick={() => {
              setQuery("");
              setFilter("all");
            }}
          >
            {t.recipes.showAll}
          </button>
        </div>
      )}
      {shown.length > 0 && <Bench from={4} />}
    </main>
  );
}
