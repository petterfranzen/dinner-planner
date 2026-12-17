import { useCallback, useEffect, useState } from "react";
import { api, type AuthProviders, type AuthUser } from "./api/client";
import { RecipeForm } from "./components/RecipeForm";
import { RecipeImport } from "./components/RecipeImport";
import { RecipeList } from "./components/RecipeList";
import { ShoppingList } from "./components/ShoppingList";
import { WeekPlanner } from "./components/WeekPlanner";
import { addDays, currentWeekStart } from "./dateUtils";
import type { Recipe } from "./types";

type Tab = "plan" | "recipes";

export default function App() {
  const [tab, setTab] = useState<Tab>("plan");
  const [weekStart, setWeekStart] = useState(currentWeekStart());
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [recipesError, setRecipesError] = useState<string | null>(null);

  // Auth state
  const [user, setUser] = useState<AuthUser | null | undefined>(undefined); // undefined = loading
  const [providers, setProviders] = useState<AuthProviders | null>(null);

  // Check auth on mount
  useEffect(() => {
    Promise.all([api.me(), api.providers()]).then(([u, p]) => {
      setUser(u);
      setProviders(p);
    });
  }, []);

  const handleLogout = useCallback(() => {
    api.logout().then(() => setUser(null));
  }, []);

  const loadRecipes = useCallback(() => {
    api
      .listRecipes()
      .then(setRecipes)
      .catch((e) => setRecipesError(e.message));
  }, []);

  useEffect(() => {
    if (user) loadRecipes();
  }, [loadRecipes, user]);

  // Loading
  if (user === undefined) {
    return (
      <div className="app">
        <header>
          <h1>🍽️ Dinner Planner</h1>
        </header>
        <main>
          <p>Loading…</p>
        </main>
      </div>
    );
  }

  // Signed out — landing page
  if (!user) {
    const providerList = providers?.providers ?? [];
    return (
      <div className="app">
        <header>
          <h1>🍽️ Dinner Planner</h1>
        </header>
        <main className="landing">
          <section>
            <p>Plan your weekly dinners, keep your recipes, and build a shared shopping list.</p>
            <p>Sign in to get started.</p>
          </section>
          {providerList.length > 0 ? (
            <section className="sign-in-buttons">
              {providerList.map((p) => (
                <a key={p.id} href={`/api/auth/login/${p.id}`} className={`btn sign-in sign-in-${p.id}`}>
                  Sign in with {p.name}
                </a>
              ))}
            </section>
          ) : null}
        </main>
        <footer>
          <p>
            No sign-in providers configured — add GOOGLE_CLIENT_ID/SECRET or GITHUB_CLIENT_ID/SECRET, plus
            PUBLIC_URL and SESSION_SECRET, then restart. See the README.
          </p>
        </footer>
      </div>
    );
  }

  // Signed in — full app
  const weekEnd = addDays(weekStart, 6);

  return (
    <div className="app">
      <header>
        <h1>🍽️ Dinner Planner</h1>
        <nav>
          <button
            className={tab === "plan" ? "active" : ""}
            aria-pressed={tab === "plan"}
            onClick={() => setTab("plan")}
          >
            This week's plan
          </button>
          <button
            className={tab === "recipes" ? "active" : ""}
            aria-pressed={tab === "recipes"}
            onClick={() => setTab("recipes")}
          >
            Recipes
          </button>
        </nav>
        <span className="user-info">
          {user.displayName}
          {" "}
          <button className="btn-logout" onClick={handleLogout}>
            Sign out
          </button>
        </span>
      </header>

      {tab === "plan" && (
        <main>
          <section className="week-nav">
            <button onClick={() => setWeekStart(addDays(weekStart, -7))}>← Previous week</button>
            <strong>
              {weekStart} – {weekEnd}
            </strong>
            <button onClick={() => setWeekStart(addDays(weekStart, 7))}>Next week →</button>
            <button onClick={() => setWeekStart(currentWeekStart())}>Today</button>
          </section>

          <section>
            <h2>Meal plan</h2>
            {recipesError && <p className="error">{recipesError}</p>}
            <WeekPlanner weekStart={weekStart} recipes={recipes} />
          </section>

          <section>
            <h2>Shopping list</h2>
            <ShoppingList weekStart={weekStart} />
          </section>
        </main>
      )}

      {tab === "recipes" && (
        <main>
          <section>
            <h2>Your recipes</h2>
            <RecipeList recipes={recipes} onChanged={loadRecipes} />
          </section>
          <section className="add-recipe-section">
            <RecipeImport onImported={loadRecipes} />
            <RecipeForm onCreated={loadRecipes} />
          </section>
        </main>
      )}

      <footer>
        <p>
          Signed in as {user.displayName} via {user.provider}.{" "}
          <button className="btn-logout" onClick={handleLogout}>
            Sign out
          </button>
        </p>
      </footer>
    </div>
  );
}
