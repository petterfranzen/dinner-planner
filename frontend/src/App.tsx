import { useCallback, useEffect, useState } from "react";
import { api, ApiError, setUnauthorizedHandler, type AuthProvider, type AuthUser } from "./api/client";
import { currentWeekStart } from "./dateUtils";
import { loadRecipes, useRecipes } from "./kitchen/recipes";
import { loadShopping } from "./kitchen/shopping";
import { usePath } from "./lib/router";
import { setScope } from "./lib/store";
import { AccountSheet } from "./screens/AccountSheet";
import { AddScreen } from "./screens/AddScreen";
import { CookScreen } from "./screens/CookScreen";
import { EditScreen } from "./screens/EditScreen";
import { PrivacyPage } from "./screens/PrivacyPage";
import { RecipeScreen } from "./screens/RecipeScreen";
import { RecipesScreen } from "./screens/RecipesScreen";
import { ShoppingScreen } from "./screens/ShoppingScreen";
import { SignIn } from "./screens/SignIn";
import { WeekScreen } from "./screens/WeekScreen";
import { Welcome } from "./screens/Welcome";
import { Icon, Link } from "./ui/bits";
import type { IconName } from "./ui/iconPaths";
import { Toaster } from "./ui/toast";
import { Wordmark } from "./ui/Wordmark";

/** Who used this browser last, so that the shopping list opens in a store without a connection. */
const LAST_USER = "dinner:last-user";
type Who = { providers: AuthProvider[]; user: AuthUser | null };

const scopeOf = (user: AuthUser | null) => (user ? `u${user.id}` : "home");

function remembered(): Who | null {
  try {
    return JSON.parse(localStorage.getItem(LAST_USER) ?? "null") as Who | null;
  } catch {
    return null;
  }
}

export default function App() {
  const path = usePath();
  // The privacy page is public: it renders whatever the sign-in state is, and
  // needs no session (Google asks for one on the consent screen).
  return path === "/privacy" ? <PrivacyPage /> : <SignedIn path={path} />;
}

function SignedIn({ path }: { path: string }) {
  // null = not known yet. No providers = the app runs without a login.
  const [who, setWho] = useState<Who | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  // The backend sends a failed sign-in back here with this flag.
  const [signInFailed] = useState(() => location.search === "?signin=failed");

  const enter = (next: Who) => {
    setScope(scopeOf(next.user));
    if (next.user || next.providers.length === 0) localStorage.setItem(LAST_USER, JSON.stringify(next));
    setWho(next);
  };

  const load = useCallback(async () => {
    setUnreachable(false);
    try {
      const providers = await api.providers();
      enter({ providers, user: providers.length > 0 ? await api.me() : null });
    } catch (error) {
      // Without a connection the copy on this phone is shown. An answer that says no is not that.
      const last = error instanceof ApiError ? null : remembered();
      if (last) enter(last);
      else setUnreachable(true);
    }
  }, []);

  const signedOut = () => {
    localStorage.removeItem(LAST_USER);
    setWho((now) => now && { ...now, user: null });
  };

  useEffect(() => {
    // The session ran out. What this browser keeps stays filed under that user, so
    // an unsaved recipe is still there after signing in again; signing out removes it.
    setUnauthorizedHandler(signedOut);
    // So that a reload or a bookmark doesn't repeat the message.
    if (location.search === "?signin=failed") history.replaceState(null, "", "/");
    void load();
  }, [load]);

  if (unreachable) {
    return (
      <main className="page">
        <h1>The kitchen is closed</h1>
        <p className="lead" role="alert">
          Can&rsquo;t reach the server.
        </p>
        <button className="btn" onClick={() => void load()}>
          Try again
        </button>
      </main>
    );
  }
  if (!who) return <main className="page" aria-busy="true" />;
  if (who.providers.length > 0 && !who.user) return <SignIn providers={who.providers} failed={signInFailed} />;
  return <Kitchen path={path} user={who.user} onSignedOut={signedOut} />;
}

const TABS: [string, string, IconName][] = [
  ["/", "Week", "calendar"],
  ["/recipes", "Recipes", "book"],
  ["/shopping", "Shopping", "basket"],
];

function Kitchen({ path, user, onSignedOut }: { path: string; user: AuthUser | null; onSignedOut: () => void }) {
  const recipes = useRecipes();
  const [settings, setSettings] = useState(false);
  const [failed, setFailed] = useState(false);
  // Stays on the welcome page while the first few recipes are being picked.
  const [welcoming, setWelcoming] = useState(false);

  const load = useCallback(() => {
    loadRecipes().then(
      (loaded) => {
        setFailed(false);
        if (loaded.length === 0) setWelcoming(true);
      },
      () => setFailed(true),
    );
    // Fetched at once, so that it is on the phone before the store's basement.
    loadShopping(currentWeekStart()).catch(() => {});
  }, []);
  useEffect(load, [load]);

  const cook = path.match(/^\/recipes\/(\d+)\/cook$/);
  const edit = path.match(/^\/recipes\/(\d+)\/edit$/);
  const one = path.match(/^\/recipes\/(\d+)$/);
  if (cook) return <CookScreen id={Number(cook[1])} />;

  const welcome = path === "/" && (recipes?.length === 0 || welcoming);
  const screen = edit ? (
    <EditScreen key={edit[1]} id={Number(edit[1])} />
  ) : path === "/add/check" ? (
    <EditScreen key="new" id={null} />
  ) : one ? (
    <RecipeScreen key={one[1]} id={Number(one[1])} />
  ) : path === "/recipes" ? (
    <RecipesScreen />
  ) : path === "/add" ? (
    <AddScreen />
  ) : path === "/shopping" ? (
    <ShoppingScreen />
  ) : welcome ? (
    <Welcome name={user?.displayName ?? null} onDone={() => setWelcoming(false)} />
  ) : (
    <WeekScreen />
  );
  const here = (to: string) => (to === "/" ? !/^\/(?:recipes|add|shopping)/.test(path) : path.startsWith(to));

  return (
    <div className="app" data-screen={edit || path === "/add/check" ? "edit" : one ? "recipe" : undefined}>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="top">
        <Link to="/" aria-label="Dinner planner, this week">
          <Wordmark />
        </Link>
        <nav aria-label="Main">
          {TABS.map(([to, label, icon]) => (
            <Link key={to} to={to} aria-current={here(to) ? "page" : undefined}>
              <Icon name={icon} />
              <span>{label}</span>
            </Link>
          ))}
          <Link to="/add" className="nav-add" aria-current={here("/add") ? "page" : undefined}>
            <Icon name="plus" />
            <span>
              Add<span className="nav-more"> recipe</span>
            </span>
          </Link>
        </nav>
        <button className="round" aria-label="Settings" onClick={() => setSettings(true)}>
          <Icon name="user" />
        </button>
      </header>
      {failed && !recipes && (
        <p className="notice" role="alert">
          Your recipes couldn&rsquo;t be loaded. <button onClick={load}>Try again</button>
        </p>
      )}
      <div id="main" tabIndex={-1}>
        {screen}
      </div>
      {settings && <AccountSheet user={user} onClose={() => setSettings(false)} onSignedOut={onSignedOut} />}
      <Toaster />
    </div>
  );
}
