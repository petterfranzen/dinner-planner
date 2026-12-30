import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, setUnauthorizedHandler, type AuthUser } from "./api/client";
import { useTexts, type Texts } from "./i18n";
import { loadRecipes, useRecipes } from "./kitchen/recipes";
import { loadWeek, useWeek } from "./kitchen/plan";
import { loadShopping } from "./kitchen/shopping";
import { useSending } from "./kitchen/ticks";
import { go, usePath } from "./lib/router";
import { waitingInvitation, useInvitation } from "./lib/invitation";
import { useReturn } from "./lib/useReturn";
import { useOnline } from "./lib/online";
import { begin, end, remembered, scopeOf, setSwitchedHandler, type Who } from "./lib/session";
import { setScope, shutStore, useStored } from "./lib/store";
import { AccountSheet } from "./screens/AccountSheet";
import { AddScreen } from "./screens/AddScreen";
import { FileScreen } from "./screens/FileScreen";
import { CookScreen } from "./screens/CookScreen";
import { EditScreen } from "./screens/EditScreen";
import { JoinScreen } from "./screens/JoinScreen";
import { PhotosPage } from "./screens/PhotosPage";
import { PrivacyPage } from "./screens/PrivacyPage";
import { RecipeScreen } from "./screens/RecipeScreen";
import { RecipesScreen } from "./screens/RecipesScreen";
import { ShoppingScreen } from "./screens/ShoppingScreen";
import { SignIn } from "./screens/SignIn";
import { StartersScreen } from "./screens/Starters";
import { WeekScreen } from "./screens/WeekScreen";
import { Welcome } from "./screens/Welcome";
import { Icon, Link, Loading, Unreachable } from "./ui/bits";
import type { IconName } from "./ui/iconPaths";
import type { Recipe } from "./types";
import { Timers } from "./ui/Timers";
import { Toaster } from "./ui/toast";
import { useThisWeek } from "./ui/useWeekNow";
import { Wordmark } from "./ui/Wordmark";

export default function App() {
  const path = usePath();
  // These two are public: they render whatever the sign-in state is, and need no
  // session (Google asks for a privacy page on the consent screen).
  if (path === "/privacy") return <PrivacyPage />;
  return path === "/photos" ? <PhotosPage /> : <SignedIn path={path} />;
}

function SignedIn({ path }: { path: string }) {
  // null = not known yet. No providers = the app runs without a login.
  const [who, setWho] = useState<Who | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  // The backend sends a failed sign-in back here with this flag.
  const [signInFailed] = useState(() => location.search === "?signin=failed");

  const t = useTexts();
  const invited = useInvitation() !== null;
  // Goes up when the person joins or leaves a household: everything on the page starts over.
  const [moves, setMoves] = useState(0);
  const onMoved = () => {
    go("/", true);
    setMoves((n) => n + 1);
  };

  const last = useRef<string | null>(null);

  const enter = (next: Who) => {
    const signedIn = next.user !== null || next.providers.length === 0;
    if (signedIn) {
      const scope = scopeOf(next.user);
      // The page that was open belongs to whoever was here before.
      if (last.current !== null && last.current !== scope) go("/", true);
      last.current = scope;
      begin(next);
      setScope(scope);
      // Signing in leaves the page the invitation was opened on, and comes back to the start.
      if (waitingInvitation() && location.pathname === "/") go("/join", true);
    } else end();
    setWho(next);
  };

  const load = useCallback(async () => {
    setUnreachable(false);
    try {
      const providers = await api.providers();
      enter({ providers, user: providers.length > 0 ? await api.me() : null });
    } catch (error) {
      // Without a connection the copy on this phone is shown. An answer that says no is not that.
      const before = error instanceof ApiError && error.status < 500 ? null : remembered();
      if (before) enter(before);
      else setUnreachable(true);
    }
  }, []);

  const signedOut = () => {
    end();
    setWho((now) => now && { ...now, user: null });
  };

  useEffect(() => {
    // The session ran out. What this browser keeps stays filed under that user, so
    // an unsaved recipe is still there after signing in again; signing out removes it.
    setUnauthorizedHandler(signedOut);
    // Another tab signed out, or in as someone else: ask the server whose page this is now.
    setSwitchedHandler(() => {
      shutStore();
      setWho(null);
      void load();
    });
    // So that a reload or a bookmark doesn't repeat the message.
    if (location.search === "?signin=failed") history.replaceState(null, "", "/");
    void load();
  }, [load]);

  if (unreachable) {
    return <Unreachable title={t.app.closed} retry={() => void load()} choose />;
  }
  if (!who) return <Loading />;
  if (who.providers.length > 0 && !who.user) return <SignIn providers={who.providers} failed={signInFailed} invited={invited} />;
  if (path === "/join") return <JoinScreen onJoined={onMoved} />;
  return <Kitchen key={moves} onMoved={onMoved} path={path} user={who.user} onSignedOut={signedOut} />;
}

const TABS: [string, keyof Texts["app"]["tabs"], IconName][] = [
  ["/", "week", "calendar"],
  ["/recipes", "recipes", "book"],
  ["/shopping", "shopping", "basket"],
];

const PAGES: Record<string, keyof Texts["app"]["pages"]> = { "/recipes": "recipes", "/shopping": "shopping", "/add": "add", "/add/check": "check", "/add/file": "file", "/add/ours": "ours" };

function titleOf(path: string, recipes: Recipe[] | null, t: Texts): string {
  const id = Number(path.match(/^\/recipes\/(\d+)/)?.[1]);
  const page = id ? recipes?.find((r) => r.id === id)?.title : t.app.pages[PAGES[path]];
  return page ? `${page} · Dinner planner` : "Dinner planner";
}

function Kitchen({ path, user, onSignedOut, onMoved }: { path: string; user: AuthUser | null; onSignedOut: () => void; onMoved: () => void }) {
  const t = useTexts();
  const recipes = useRecipes();
  const [settings, setSettings] = useState(false);
  const [failed, setFailed] = useState(false);
  const online = useOnline();
  useSending();
  // The first visit's page can be left without choosing anything, and never hides a week that has something in it.
  const [welcomed, setWelcomed] = useStored("welcomed", false);
  const thisWeek = useThisWeek();
  const planned = useWeek(thisWeek)?.length;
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
    loadWeek(thisWeek).catch(() => {});
    // Fetched at once, so that it is on the phone before the store's basement.
    loadShopping(thisWeek).catch(() => {});
  }, [thisWeek]);
  useEffect(load, [load]);
  useReturn(useCallback(() => void loadRecipes().catch(() => {}), []));

  // A new page is announced, and the keyboard starts at its top.
  const main = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else main.current?.focus({ preventScroll: true });
  }, [path]);
  useEffect(() => {
    document.title = titleOf(path, recipes, t);
  }, [path, recipes, t]);

  const cook = path.match(/^\/recipes\/(\d+)\/cook$/);
  const edit = path.match(/^\/recipes\/(\d+)\/edit$/);
  const one = path.match(/^\/recipes\/(\d+)$/);
  if (cook)
    return (
      <>
        <CookScreen key={cook[1]} id={Number(cook[1])} />
        <Timers shown={false} />
      </>
    );

  const welcome = path === "/" && !welcomed && !planned && (recipes?.length === 0 || welcoming);
  const screen = edit ? (
    <EditScreen key={edit[1]} id={Number(edit[1])} />
  ) : path === "/add/check" ? (
    <EditScreen key="new" id={null} />
  ) : one ? (
    <RecipeScreen key={one[1]} id={Number(one[1])} signedIn={user !== null} />
  ) : path === "/recipes" ? (
    <RecipesScreen />
  ) : path === "/add/file" ? (
    <FileScreen />
  ) : path === "/add/ours" ? (
    <StartersScreen />
  ) : path === "/add" ? (
    <AddScreen />
  ) : path === "/shopping" ? (
    <ShoppingScreen />
  ) : welcome ? (
    <Welcome name={user?.displayName ?? null} onDone={() => setWelcomed(true)} />
  ) : (
    <WeekScreen />
  );
  const here = (to: string) => (to === "/" ? !/^\/(?:recipes|add|shopping)/.test(path) : path.startsWith(to));

  return (
    <div className="app" data-screen={edit || path === "/add/check" ? "edit" : one ? "recipe" : undefined}>
      <a className="skip" href="#main">
        {t.app.skip}
      </a>
      <header className="top">
        <Link to="/" aria-label={t.app.home}>
          <Wordmark />
        </Link>
        <nav aria-label={t.app.main}>
          {TABS.map(([to, label, icon]) => (
            <Link key={to} to={to} aria-current={here(to) ? "page" : undefined}>
              <Icon name={icon} />
              <span>{t.app.tabs[label]}</span>
            </Link>
          ))}
          <Link to="/add" className="nav-add" aria-current={here("/add") ? "page" : undefined}>
            <Icon name="plus" />
            <span>{t.app.add((more) => <span className="nav-more">{more}</span>)}</span>
          </Link>
        </nav>
        <button className="round" aria-label={t.account.settings} onClick={() => setSettings(true)}>
          <Icon name="user" />
        </button>
      </header>
      <Timers shown />
      {failed && !recipes && (
        <p className="notice" role="alert">
          {t.app.notLoaded} <button onClick={load}>{t.common.tryAgain}</button>
        </p>
      )}
      {!online && path !== "/shopping" && (
        <p className="notice" role="status">
          <Icon name="offline" size={20} /> {t.app.offline}
        </p>
      )}
      <div id="main" tabIndex={-1} ref={main}>
        {screen}
      </div>
      {settings && <AccountSheet user={user} onClose={() => setSettings(false)} onSignedOut={onSignedOut} onLeft={onMoved} />}
      <Toaster />
    </div>
  );
}
