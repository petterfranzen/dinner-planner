import { useCallback, useEffect, useRef, useState } from "react";
import { api, setUnauthorizedHandler, type AuthProvider, type AuthUser, type RecipeDraft } from "./api/client";
import { RecipeForm } from "./components/RecipeForm";
import { RecipeImport } from "./components/RecipeImport";
import { RecipeList } from "./components/RecipeList";
import { ShoppingList } from "./components/ShoppingList";
import { WeekPlanner } from "./components/WeekPlanner";
import { GettingStarted, ExamplesBar } from "./components/GettingStarted";
import { PrivacyPage } from "./components/PrivacyPage";
import { PlannedWeekPreview } from "./components/PlannedWeekPreview";
import { addDays, currentWeekStart, formatWeekRange } from "./dateUtils";
import type { Recipe, RecipeWithIngredients } from "./types";

type Tab = "plan" | "recipes";

export default function App() {
  const [tab, setTab] = useState<Tab>("plan");
  const [weekStart, setWeekStart] = useState(currentWeekStart());
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [recipesError, setRecipesError] = useState<string | null>(null);
  // The recipe open in the form for editing, or null when adding a new one.
  const [editing, setEditing] = useState<RecipeWithIngredients | null>(null);
  // A pasted recipe, in the form to be checked. Never set while `editing` is.
  const [draft, setDraft] = useState<RecipeDraft | null>(null);
  // Whether the form holds typing that a draft would replace.
  const formTouched = useRef(false);
  const editFormRef = useRef<HTMLElement | null>(null);

  // null = not known yet. No providers = the app runs without a login.
  const [providers, setProviders] = useState<AuthProvider[] | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  // The backend sends a failed sign-in back here with this flag.
  const [signInFailed, setSignInFailed] = useState(() => window.location.search === "?signin=failed");

  const loadAuth = useCallback(async () => {
    setAuthError(null);
    try {
      const offered = await api.providers();
      setUser(offered.length > 0 ? await api.me() : null);
      setProviders(offered);
    } catch {
      setAuthError("Can't reach the server.");
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null));
    // So that a reload or a bookmark doesn't repeat the message.
    if (window.location.search === "?signin=failed") window.history.replaceState(null, "", "/");
    loadAuth();
  }, [loadAuth]);

  const handleLogout = () => {
    setSignInFailed(false);
    setAuthError(null);
    api.logout().then(
      () => setUser(null),
      () => setAuthError("Sign out failed, please try again."),
    );
  };

  const handleDeleteAccount = async () => {
    if (
      !confirm(
        "Delete your account? This removes your recipes, meal plans and pantry marks, and cannot be undone.",
      )
    ) {
      return;
    }
    setAccountError(null);
    try {
      await api.deleteAccount();
      setShowSettings(false);
      setUser(null);
    } catch {
      setAccountError("Could not delete the account. Please try again.");
    }
  };

  // The privacy page is public: it renders whatever the sign-in state is, and
  // needs no session (Google asks for one on the consent screen).
  if (window.location.pathname === "/privacy") return <PrivacyPage />;

  const ready = providers !== null && (providers.length === 0 || user !== null);

  const loadRecipes = useCallback(() => {
    api
      .listRecipes()
      .then((loaded) => {
        setRecipes(loaded);
        setRecipesError(null);
      })
      .catch((e) => setRecipesError(e.message));
  }, []);

  useEffect(() => {
    if (ready) loadRecipes();
    else setRecipes([]);
  }, [loadRecipes, ready]);

  // Bring the form into view when an edit starts, so the recipe in hand is not
  // left below the fold.
  useEffect(() => {
    if (editing) editFormRef.current?.scrollIntoView({ block: "start" });
  }, [editing]);

  /** Puts a recipe (or nothing) in the form, in place of what is there. */
  const openInForm = (next: { editing?: RecipeWithIngredients; draft?: RecipeDraft }) => {
    formTouched.current = false;
    setEditing(next.editing ?? null);
    setDraft(next.draft ?? null);
  };

  if (providers === null || !ready) {
    return (
      <div className="app">
        <header>
          <h1>🍽️ Dinner Planner</h1>
        </header>
        <main className="landing">
          {providers !== null ? (
            <>
              <p className="landing-intro">Plan your week's dinners and keep the recipes you cook.</p>
              <PlannedWeekPreview />
              {signInFailed && (
                <p className="error" role="alert">
                  Sign-in didn't work. Please try again.
                </p>
              )}
              <div className="sign-in-buttons">
                {providers.map((p) => (
                  <a key={p.id} href={`/api/auth/login/${p.id}`} className="button-link sign-in">
                    Sign in with {p.name}
                  </a>
                ))}
              </div>
              <p className="landing-privacy">
                <a href="/privacy">How your data is handled</a>
              </p>
            </>
          ) : authError ? (
            <>
              <p className="error">{authError}</p>
              <button onClick={loadAuth}>Try again</button>
            </>
          ) : (
            <p>Loading…</p>
          )}
        </main>
      </div>
    );
  }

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
        {user && (
          <div className="user-info">
            <span className="user-name">{user.displayName}</span>
            <button aria-expanded={showSettings} onClick={() => setShowSettings((open) => !open)}>
              Settings
            </button>
            <button onClick={handleLogout}>Sign out</button>
          </div>
        )}
      </header>
      {authError && <p className="error">{authError}</p>}

      {user && showSettings && (
        <section className="settings" aria-label="Settings">
          <h2>Settings</h2>
          <p className="hint">Your recipes, meal plans and pantry marks belong to your account alone.</p>
          {accountError && <p className="error">{accountError}</p>}
          <button className="danger" onClick={handleDeleteAccount}>
            Delete my account
          </button>
          <p className="hint">Deleting your account removes it and everything it owns, and cannot be undone.</p>
        </section>
      )}

      {tab === "plan" && (
        <main>
          {user && recipes.length === 0 && (
            <GettingStarted onAddRecipe={() => setTab("recipes")} onChanged={loadRecipes} />
          )}

          <section className="week-nav" aria-label="Week">
            <button
              className="week-arrow"
              aria-label="Previous week"
              onClick={() => setWeekStart(addDays(weekStart, -7))}
            >
              ←
            </button>
            <strong className="week-range">{formatWeekRange(weekStart, weekEnd)}</strong>
            <button
              className="week-arrow"
              aria-label="Next week"
              onClick={() => setWeekStart(addDays(weekStart, 7))}
            >
              →
            </button>
            <button className="week-today" onClick={() => setWeekStart(currentWeekStart())}>
              Today
            </button>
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
            <ExamplesBar recipes={recipes} onChanged={loadRecipes} />
            <RecipeList recipes={recipes} onChanged={loadRecipes} onEdit={(recipe) => openInForm({ editing: recipe })} />
          </section>
          <section className="add-recipe-section" ref={editFormRef}>
            <RecipeImport
              onImported={loadRecipes}
              onDraft={(next) => {
                if (formTouched.current && !confirm("Replace what is in the recipe form?")) return false;
                openInForm({ draft: next });
                return true;
              }}
            />
            <RecipeForm
              editing={editing}
              draft={draft}
              onTyped={() => {
                formTouched.current = true;
              }}
              onSaved={() => {
                openInForm({});
                loadRecipes();
              }}
              onCancel={() => openInForm({})}
            />
          </section>
        </main>
      )}

      <footer>
        <p>
          {user
            ? "Your recipes, plans and pantry marks are private to your account."
            : "Runs privately for your household — no accounts, shared by everyone who can reach this app on your network."}{" "}
          See the README for details and limitations.
        </p>
      </footer>
    </div>
  );
}
