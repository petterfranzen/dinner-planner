# The redesign

The interface of Dinner planner: what it is after, and what comes next.

## The idea

1. **Tonight first.** The app opens on what you eat tonight. The rest of the week follows, and the past comes last.
2. **Every dish gets its own plate.** It is painted from the recipe's own photo, on a wash of the dish's colour, and the photograph itself is on the recipe's page. So every new recipe needs a photo. An older one without is an empty plate with a camera, which asks for one; no other picture stands in for it.
3. **Atmosphere where you choose, calm where you work.** Loose ingredients and paint belong to tonight, recipe pages, sign-in, open areas, empty states and the end of a page. The week, cooking and shopping are plain, fast and large.
4. **The app suggests, you decide.** Ideas come from your own recipes: not had lately, mostly at home, quick on weekdays. Nothing is saved before you say so.
5. **One hand, messy hands, bad reception.** 44 px targets everywhere, one step at a time when cooking, and a list that works offline.

## Where the old app failed

- On a phone it opened on Monday, not today, and never showed the week at once. On a laptop Sunday was off screen.
- Nothing helped you decide what to eat, which is the actual job.
- Three forms shared one 3,400 px page. A delete button sat beside every recipe, and 19 controls (34 on a laptop) were smaller than a thumb.
- A recipe was a block of text with no way to cook from it. The shopping list had nothing to tick, and it told you to buy water.

## Tokens

In `frontend/src/styles/tokens.css`. Text contrast is at least 4.5:1 in both themes.

| Token | Light | Dark | For |
| --- | --- | --- | --- |
| `--paper` | `#f7efe1` | `#22151a` | the page |
| `--card` | `#fffaf0` | `#3d2b32` | what you press or write in |
| `--ink`, `--ink-2` | `#35141f`, `#6c4e55` | `#faeede`, `#c9b1b0` | text, quieter text |
| `--action` | `#4d1a30` | `#f3c552` | the main button |
| `--accent` | `#b5311a` | `#ff9b7f` | the handwritten word, times, progress |
| `--g` | eight food colours | the same, thinner | the wash behind a plate, never under text |

- **Type:** Hedvig Letters Serif for names and headings, Familjen Grotesk for everything you use, Covered By Your Grace for one handwritten phrase per page. All self-hosted, SIL Open Font License (licences in `src/fonts`).
- **Icons:** Phosphor (MIT), as paths in `src/ui/iconPaths.ts`.
- **Plates:** `src/plate`. `Plate.tsx` shows the painted photo, or the empty plate from `draw.ts`. `read.ts` finds the food in a recipe's words, which gives the wash its colour. `pieces.ts` and `render.ts` draw the loose ingredients: a dark outline, flat colours, a shade to the lower right. What is drawn is SVG images in data URLs, so the CSP is unchanged. Safari draws the outlines of such an image at one pixel per CSS pixel, so on sharp screens they are laid out larger and scaled back (`--sharp` in `base.css`).
- **Loose ingredients:** `src/plate/Loose.tsx`. Cartoon food with the plates' ink line. The styles give each one a spot; it is only shown while it touches no text, button, plate or other ingredient, so long names, small screens and large text always come first. `Bench` is the row that ends a page and has room of its own. On a recipe page it shows only what the recipe uses, and is left out when fewer than three pieces can be drawn. A piece appears only once it is wholly above the bottom bar, so none is met cut in half. On dark pages the ink gets a thin light edge around it, as ink alone can't be seen there. A new page needs `position: relative`, `overflow-x: clip` and spots for `.loose [data-place]`.
- **Motion:** a slow drift, off for people who ask for less motion.

## Release 1: the new interface on today's API

- **Dinners only.** New breakfasts and lunches can't be planned. The ones people already have stay on their day, still count on the shopping list, and have a button that removes them (with undo). `src/screens/Others.tsx` can go once none are left.
- **No dinner is lost.** Two days swap in one request and one transaction (`POST /api/meal-plan/move`), so a connection that breaks leaves both dinners somewhere. Changes go one at a time (`src/kitchen/plan.ts`), each with the `version` it started from, so nobody overwrites a day someone else just changed; the page then shows how it is now.
- **No recipe is overwritten unseen.** Editing starts from the server's newest version, and says so if someone changed the recipe meanwhile, also between opening and saving. The same goes for deleting. The text of an unsaved recipe survives leaving the page and an ended session; its photo is only in memory: after a reload a page's own is fetched again, and any other is asked for.
- **26 starter recipes to begin with.** Shown a kind at a time (Swedish, British, further away, vegetarian) on the first visit and at `/add/ours`; people pick several and add them in one go. They are our own texts, in `src/starters/recipes.json`: a file of its own, fetched when the picker opens. Each is saved under its `key` (the SHA-256 of `["starter", id]`, written in the file because browsers can't make one over plain http), so the same one never gets a copy: don't change a `key` or an `id`. They are shown and saved in the reader's language, and one that is added counts as added in both. A starter recipe needs a photo we may use: fish gratin (`fiskgratang`) was left out because none was found, and must get that same `id` if it comes back.
- **Swedish and English, per person.** The browser decides until someone chooses, and nothing is stored before that. `index.html` leaves `<html lang>` to `src/i18n/lang.ts`, which sets it before the first drawing, so the wrong language is never seen. A change redraws the texts and keeps everything typed, in other tabs too. Recipes keep a `lang` of their own, for hyphens and screen readers. How it is built is in the [README](../README.md#swedish-and-english).
- **Kept in this browser:** the language, if someone has chosen one, running timers, unsaved recipes, copies of the week, list and recipes for when there is no connection, and taps on the shopping list the server hasn't got yet. Signing out removes all but the language. Everything else is kept per person: an answer that comes back after someone else has signed in, also in another tab, is dropped (`src/lib/session.ts`).
- **A tick is for an amount.** If the plan grows and more is needed than was ticked, the item comes back to the list and says how much is already in the basket (`src/kitchen/shopping.ts`).
- **Two people in the shop see each other's ticks and things.** Every tap shows at once, is written down with its time, and is sent when there is a connection, from any page. The list asks for the others' every 20 seconds while it is open. The newest tap on a thing wins (`src/kitchen/ticks.ts`). A tap that waited while the person moved to another household is dropped, with a message, and doesn't land on the new household's list. Two known limits: a tap made before this browser has ever heard from the server which household it is in goes to the one the person is in when it is sent, and of two tabs tapped within the same few milliseconds one tap can be lost.
- **Timers belong to the kitchen, not the page.** They run on outside cooking mode and through a reload, and are shown on every page (`src/kitchen/timers.ts`).
- **A plate never pretends.** It shows the recipe's own photo, painted, or no food at all. With a server from before photos, where none can be added, the empty plate has the dish's initial (`src/plate/Plate.tsx`). A loose ingredient is drawn as itself or not at all.
- **Nothing is saved unseen:** a link, a pasted page and a file of recipes are all shown as drafts first. The file is read in the browser (`src/lib/recipeFile.ts`) and saved recipe by recipe (`src/kitchen/fileImport.ts`); it goes on while you look at other pages, but not after a reload. The format is in the [README](../README.md#many-recipes-from-a-file).
- **One household:** people invite, leave and take links back in the settings (`src/screens/HouseholdPart.tsx`). The link is `/join#<token>` (`src/screens/JoinScreen.tsx`). After the `#` it reaches no server or log; it leaves the address at once and waits in the tab during sign-in (`src/lib/invitation.ts`). Nothing is joined without a yes. Joining or leaving drops the copies in the browser and starts the page over.

## The painted picture

A recipe with a photo is shown in the week and in lists as a painting of that photo: flat strokes and dark ink outlines, cut to a circle with a thin cream rim, on the dish's wash. The server makes it, in the same separate process that converts photos (`backend/src/services/pictureDish.ts`); nothing is sent anywhere else.

- It is made in the background, once per photo and circle, so adding a photo never waits for it. Photos from before get theirs after the update (`backend/src/dishes.ts`). The app asks now and then until it is there (`watchPainting` in `src/kitchen/recipes.ts`).
- The circle is the largest one in the middle, unless a file of recipes says otherwise (`crop` in the [README](../README.md#many-recipes-from-a-file)).
- Until it is made, if it can't be made or if it won't load, the photo itself is there, cut round. If that won't load either, the empty plate has the dish's initial.

## The photograph

One large picture on the recipe's page, its edge brushed into the paper. If it won't load, the plate comes back.

The page is built and tested against `photo` in the [API contract](https://github.com/petterfranzen/dinner-planner/pull/33#issuecomment-8002567855), and shows what the server says:

| `photo` on the recipe | The page shows |
| --- | --- |
| absent (a server from before photos) | an empty plate with the dish's initial |
| `null` | an empty plate with a camera, and "Add a photo" |
| a photo | the photograph, with a small link to its source if the server names one, as for the starter recipes |

The app scales a picture to 2000 px before sending it, which also drops the place and camera written in the file. The server does the same again for whatever it is sent. A recipe from a link brings the picture its page names, which can be changed before saving. A file of recipes brings its own, and a recipe without one gets it from the person before it is saved. How they are stored is in the [README](../README.md#recipe-pictures).

## What comes next

The server's side of each step is in the contract.

1. **Release 2.** Photos and drafts from a link are done. Still to come: the server turns down new breakfasts and lunches, so that a removed one can no longer be put back with undo.
2. **Release 3: one household.** Done: invitations, shared recipes, plan and pantry, and one shopping list with everyone's ticks and own items.
3. **Swedish and English.** Done, starter recipes included.

Not in the contract, and wished for: ingredient names in the recipe list. The app fetches each recipe once, for the colour of its wash among other things.
