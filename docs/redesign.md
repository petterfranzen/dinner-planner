# The redesign

A working prototype on `major/redesign`: real front-end code on today's API. Nothing here is live.

## The idea

1. **Tonight first.** The app opens on what you eat tonight. The rest of the week follows, and the past comes last.
2. **Every dish gets its own plate.** It is drawn from the recipe's name and ingredients, always the same, on a wash of the dish's colour. No borrowed photos, no grey placeholders, and your own photo can take its place.
3. **Atmosphere where you choose, calm where you work.** Loose ingredients and paint belong to tonight, recipe pages, sign-in and empty states. The week, cooking and shopping are plain, fast and large.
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

- **Type:** Hedvig Letters Serif for names and headings, Familjen Grotesk for everything you use, Covered By Your Grace for one handwritten phrase per page. All self-hosted, SIL Open Font License (texts in `src/fonts`).
- **Icons:** Phosphor (MIT), as paths in `src/ui/iconPaths.ts`.
- **Plates:** `src/plate`. `read.ts` turns words into food, `draw.ts` arranges it, `render.ts` lights it. They are SVG images in data URLs, so the CSP is unchanged.
- **Motion:** a slow drift and a little parallax, off for people who ask for less motion.

## What is real and what is not

Real, on today's API: recipes, the week, servings, moves and swaps, leftovers and eating out (stored as notes), ideas, cooking, the list, what is at home, paste and link import, starter recipes.

Kept only in this browser, until the server can hold it: photos, ticks, things added to the list by hand, unsaved recipes. Signing out clears them.

A mock-up: "Invite someone", shown only in a build with `VITE_PREVIEW=1`.

## What the backend needs

- **Photos.** One per recipe, owned like the recipe. Scale and re-encode on the server as well, which drops location data. Suggested limits: 5 MB upload, stored at 900 px (about 150 KB), 200 per user. Served only to the owner, deleted with the recipe and the account, and named on the privacy page and in the backup plan.
- **Import as a draft.** A link is saved at once today; the app then opens it for checking, with "Don't keep it". It should return a draft, as pasting does.
- **Household.** Invite, accept, leave; a shared week, recipes and list. This changes who owns a row, so it needs its own design and review.
- **The list.** Ticks and added items per week, in step between phones.
- **The week.** One call that swaps two days (it is two today, so a lost connection can leave half a swap), and a kind for leftovers and eating out instead of a note's first words.
- **Recipes.** Ingredient names in the list answer (the app fetches each recipe once today), and cooking time as a field instead of read from the method.
- **Aisles.** Move the corrections in `src/lib/aisles.ts` to the server and drop water there.

Breakfast and lunch can no longer be planned. Those already planned are still shown.

## The build, in PRs that can each be released

1. **Foundation.** Tokens, fonts, icons, plates, navigation, sign-in, privacy page. The old screens restyled.
2. **Recipes.** List, page, cooking mode, starter recipes.
3. **Adding.** One box, the editor, unsaved recipes kept; link import as a draft (backend).
4. **The week.** Tonight, moves and swaps with the one-call swap (backend), ideas.
5. **Shopping.** Aisles, ticks on the server, offline and install.
6. **Photos.** Upload, limits, backup and the privacy text.

The household comes after these, as a project of its own.
