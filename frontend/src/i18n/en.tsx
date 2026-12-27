import type { ReactNode } from "react";

/**
 * Every text the app writes, in English. `sv.ts` has the same in Swedish, and
 * the type check fails if one of them lacks a text the other has. A text with
 * something in it is a function, so each language can put it where it belongs.
 */
/** Draws a part of a text in another way, such as in handwriting. */
type More = (text: string) => ReactNode;

const people = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const en = {
  language: { label: "Language" },
  account: {
    settings: "Settings",
    together: (names: string) => `You plan together with ${names}.`,
    alone: "Your recipes, weeks and pantry belong to your account alone.",
    householdFailed: "Your household can’t be shown right now.",
    noSignIn: "No sign-in here: everyone who can reach this page shares the same recipes and week.",
    appearance: "Appearance",
    themes: { auto: "Like the device", light: "Light", dark: "Dark" },
    privacy: "How your data is handled",
    signOut: "Sign out",
    signOutFailed: "Sign out failed, please try again.",
    unsaved: "Your unsaved recipe is thrown away",
    delete: "Delete my account",
    deleteSure: "Delete your account?",
    deleteShared: (names: string) =>
      `You leave the household. The recipes, weeks and pantry you share stay with ${names}. If you had something of your own before you joined, it is removed. This cannot be undone.`,
    deleteAlone: "This removes your recipes, meal plans and pantry marks, and cannot be undone.",
    deleteAll: "Delete everything",
    deleteFailed: "Could not delete the account. Please try again.",
    keep: "Keep it",
  },
  common: {
    loading: "Loading",
    close: "Close",
    tryAgain: "Try again",
    noAnswer: "There’s no answer from the server. Check the connection.",
    notSaved: "That wasn’t saved. Check the connection and try again.",
    undo: "Undo",
    cancel: "Cancel",
    tooLarge: "That is too large to send.",
    requestFailed: (status: number) => `Request failed (${status})`,
    servings: "Servings",
    servingWord: (n: number): string => (n === 1 ? "serving" : "servings"),
    fewer: "Fewer servings",
    more: "More servings",
    names: (names: string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`),
  },
  timers: {
    label: "Timers",
    over: "Time’s up",
    stop: (title: string, step: number) => `Stop the timer for ${title}, step ${step}`,
    second: "sec",
    minute: "min",
    hour: "h",
  },
  app: {
    tabs: { week: "Week", recipes: "Recipes", shopping: "Shopping" },
    pages: { recipes: "Recipes", shopping: "Shopping", add: "Add a recipe", check: "New recipe", file: "Recipes from a file", ours: "Starter recipes" },
    closed: "The kitchen is closed",
    skip: "Skip to content",
    home: "Dinner planner, this week",
    main: "Main",
    add: (more: More) => <>Add{more(" recipe")}</>,
    notLoaded: "Your recipes couldn’t be loaded.",
    offline: "No connection. This is the copy on this device; changes have to wait.",
  },
  signIn: {
    title: (hand: More) => <>What’s for dinner {hand("this week?")}</>,
    invited: "You’ve been invited to plan dinners with someone. Sign in to see who it is; nothing is shared until you say yes.",
    lead: "Decide once, on the sofa. Then cook from your own recipes and shop from one list.",
    failed: "Sign-in didn’t work. Please try again.",
    with: (provider: string) => `Continue with ${provider}`,
    free: "Free, no ads. We store your name and what you write here, never your email address.",
  },
  welcome: {
    hungry: "Hungry?",
    title: (name: string | null) => (name ? `Welcome, ${name}` : "Welcome"),
    lead: "A week of dinners starts with a few you like. Tap the ones you’d eat, or bring your own.",
    own: "Paste a recipe of mine",
    skip: "Skip to the week",
    plan: (n: number) => `Plan my week with ${people(n, "recipe", "recipes")}`,
  },
  join: {
    failed: "The invitation can’t be opened",
    none: "No invitation here",
    openAgain: "Open the link you were sent once more.",
    toWeek: "To my week",
    already: "You’re already in",
    alreadyLead: "This invitation is to the household you are in. Send the link to someone else, or take it back in the settings.",
    one: "One household at a time",
    oneLead: (who: ReactNode, provider: string, sharing: string) => (
      <>
        {who} ({provider}) invites you, but you already share one with {sharing}. Leave it in the settings first, then open the link again.
      </>
    ),
    together: (names: string) => `You now plan together with ${names}.`,
    noRoom: (n: number) => `There isn’t room for ${n === 1 ? "one of your recipes" : `${n} of your recipes`} there. You can join without them; they stay stored for you.`,
    offline: "There’s no connection right now. Try again.",
    title: (who: ReactNode) => <>Plan dinners with {who}</>,
    lead: (who: ReactNode, provider: string) => (
      <>
        {who} signs in with {provider}. Only say yes if you know who it is.
      </>
    ),
    inHousehold: "In the household",
    share: "You will share",
    shareWhat: (recipes: number) => `Every recipe (${recipes} there now), the week, the shopping list and what is at home. Everyone can change and delete them.`,
    see: "They will see",
    seeWhat: "Your name, and where you sign in",
    now: "What you have now",
    nowWhat: "Is put away, and comes back if you leave. You then get a copy of the shared recipes too.",
    bring: (n: number) => (n === 1 ? "Bring a copy of my recipe" : `Bring copies of my ${n} recipes`),
    joining: "Joining…",
    yes: "Join the household",
    no: "No, thanks",
  },
  household: {
    title: "Household",
    you: "(you)",
    sendLink: "Send this link to one person",
    linkRules: "It works once, for 7 days. Whoever opens it and says yes sees and changes everything you do here, and only they can take themselves out again.",
    shareText: "Plan dinners with me",
    share: "Share",
    copy: "Copy",
    copied: "Copied. Paste it anywhere.",
    copyFailed: "Copying isn’t allowed here.",
    sharing: "You share recipes, the week, what is at home and the shopping list. What one of you ticks or adds to the list, everyone sees.",
    planWith: "Plan with someone: you then share recipes, the week, what is at home and the shopping list.",
    invite: "Invite someone",
    open: "Open invitations",
    thisLink: "This link",
    linkFrom: (who: ReactNode) => <>Link from {who}</>,
    until: (date: string) => `works until ${date}`,
    takeBack: "Take back",
    takeBackThis: "Take back this link",
    takeBackFrom: (who: string, date: string) => `Take back the link from ${who}, ${date}`,
    takenBack: "That link no longer works.",
    alone: "You plan on your own again.",
    cameAlong: (n: number) => ` ${people(n, "recipe", "recipes")} came along.`,
    lost: " Changes that were waiting for the old shopping list were not saved.",
    tooMany: (n: number) => (
      <>
        <strong>Not everything fits.</strong> There is no room for {n} of the shared recipes in your own household. You can leave without {n === 1 ? "it" : "them"}, or stay and
        save what you want first.
      </>
    ),
    leaveSure: (names: string) => (
      <>
        <strong>Leave the household?</strong> You get copies of the shared recipes. The week, the shopping list and what is at home stay with {names}. If you came here by
        invitation, what you had before comes back. To return you need a new invitation.
      </>
    ),
    leaveWithout: "Leave without them",
    leaveNow: "Leave",
    stay: "Stay",
    leave: "Leave the household",
  },
  count: {
    ingredients: (n: number) => people(n, "ingredient", "ingredients"),
    servings: (n: number) => people(n, "serving", "servings"),
    recipes: (n: number) => people(n, "recipe", "recipes"),
  },
};

export type Texts = typeof en;
