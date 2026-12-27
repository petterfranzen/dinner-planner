import { useState } from "react";
import { Bench, Loose } from "../plate/Loose";
import { useKitchen } from "../kitchen/useKitchen";
import { coverage } from "../lib/ideas";
import { findRecipes } from "../lib/search";
import { count, langOf } from "../lib/text";
import { DishArt, Icon, Link } from "../ui/bits";
import { sizeOf } from "../ui/title";

const FILTERS = [
  ["all", "All"],
  ["quick", "Quick"],
  ["home", "Mostly at home"],
  ["lately", "Not lately"],
] as const;
const AROUND = ["morot", "citron", "tomat", "champinjon", "rödlök", "basilika"];
type Filter = (typeof FILTERS)[number][0];

/** Every recipe served: the plate first, then its name. */
export function RecipesScreen() {
  const kitchen = useKitchen();
  const { recipes, details, pantry, lastCooked, minutes, dish } = kitchen;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  const listed = query.trim()
    ? findRecipes(query, recipes ?? [], details)
    : (recipes ?? []).map((recipe) => {
        const time = minutes(recipe.id);
        return { recipe, reason: time ? `About ${time}\u00a0min` : `For ${recipe.servings}` };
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
          <h1>Recipes</h1>
          <p className="quiet">Yours will be here. Paste one you already cook, or start with a few of ours.</p>
          <Link className="btn" to="/add">
            <Icon name="plus" size={20} /> Add a recipe
          </Link>
          <Link className="btn soft" to="/add/ours">
            Pick starter recipes
          </Link>
        </header>
        <Bench from={4} />
      </main>
    );
  }

  return (
    <main className="recipes">
      <header className="page-head">
        <h1>Recipes</h1>
        <label className="search">
          <Icon name="search" size={20} />
          <input
            type="search"
            aria-label="Search by name, or list what you have at home"
            placeholder="Dish or food"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <div className="filters" role="group" aria-label="Show">
          {FILTERS.map(([id, label]) => (
            <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>
              {label}
            </button>
          ))}
        </div>
      </header>
      <p className="hidden" role="status">
        {recipes ? count(shown.length, "recipe") : "Loading recipes"}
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
                <small>{filter === "home" && !query ? `${found.length} of ${needed} at home` : reason}</small>
              </Link>
            </li>
          );
        })}
      </ul>
      {recipes && shown.length === 0 && (
        <div className="none">
          <Loose foods={AROUND} places={6} />
          <p>Nothing matches.</p>
          <button
            className="text-btn"
            onClick={() => {
              setQuery("");
              setFilter("all");
            }}
          >
            Show all recipes
          </button>
        </div>
      )}
      {shown.length > 0 && <Bench from={4} />}
    </main>
  );
}
