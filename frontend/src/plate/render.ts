import { drawBarePlate, drawOut, drawPlate, isBare } from "./draw";
import { at, PIECES, WHOLE, type Piece, type PieceName, type WholeName } from "./pieces";
import { randomFrom, readServing, type Ground } from "./read";

/**
 * Turns the flat drawings into pictures: an SVG filter lights every piece from
 * the upper left and lets it cast a shadow. They are used as images, so a page
 * with a hundred plates holds a hundred <img>, painted once, and not thousands
 * of shapes. Data URLs are what the CSP already allows for images.
 */
const light = (id: string, blur: number, height: number, drop: number) =>
  `<filter id="${id}" x="-40%" y="-40%" width="180%" height="190%" color-interpolation-filters="sRGB">` +
  `<feGaussianBlur in="SourceAlpha" stdDeviation="${blur}" result="b"/>` +
  `<feDiffuseLighting in="b" surfaceScale="${height}" diffuseConstant="1.12" lighting-color="#fff" result="d"><feDistantLight azimuth="235" elevation="58"/></feDiffuseLighting>` +
  '<feComposite in="SourceGraphic" in2="d" operator="arithmetic" k1=".82" k2=".22" result="l"/>' +
  `<feSpecularLighting in="b" surfaceScale="${height}" specularConstant=".5" specularExponent="26" lighting-color="#fff6e0" result="s"><feDistantLight azimuth="235" elevation="50"/></feSpecularLighting>` +
  '<feComposite in="l" in2="s" operator="arithmetic" k2="1" k3=".5"/><feComposite in2="SourceAlpha" operator="in"/>' +
  `<feDropShadow dx="${drop * 0.5}" dy="${drop}" stdDeviation="${drop * 0.7}" flood-color="#3a1710" flood-opacity=".36"/></filter>`;

const fade = (id: string, inner: string, outer: string) =>
  `<radialGradient id="${id}" cx=".38" cy=".32" r=".78"><stop stop-color="${inner}"/><stop offset="1" stop-color="${outer}"/></radialGradient>`;

const DEFS =
  "<defs>" + light("lit", 6, 7, 6) + light("big", 17, 26, 0) +
  '<filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="11"/></filter>' +
  fade("china", "#fffefa", "#f3eadb") + fade("well", "#f4ecdf", "#fffefa") + fade("deep", "#e6dac6", "#fbf5ea") + fade("iron", "#56505a", "#231f26") +
  fade("red", "#ee5a3c", "#b3211a") + fade("yellow", "#fbdc55", "#e3a010") + fade("orange", "#f79a45", "#dd6717") + fade("earth", "#e6bd7c", "#b8813f") + fade("shell", "#fbe3cd", "#dfae8a") + fade("plum", "#6d3a78", "#331338") +
  "</defs>";

const RIM: Record<Ground, string> = { butter: "#a86f00", sky: "#2f6385", pea: "#5c6d17", salmon: "#a8402a", lilac: "#6b4684", tomato: "#a03a20", mint: "#28704f", linen: "#7d6540" };

const picture = (half: number, body: string, rim = "") =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-half} ${-half} ${half * 2} ${half * 2}"><style>.rim{fill:${rim}}.rim-line{fill:none;stroke:${rim};stroke-width:3;stroke-linecap:round}.thin{stroke-width:1.5}.below{fill:#3a1710;opacity:.34;filter:url(#soft)}</style>${DEFS}${body}</svg>`,
  )}`;

export interface Dish {
  title: string;
  /** Ingredient names; undefined until they are known, and then the plate is still empty. */
  foods?: string[];
}

export interface PlatePicture {
  src: string;
  /** An empty plate with the same border, for a photo or an initial. */
  bare: string;
  ground: Ground;
  /** Shown on the plate when nothing in the recipe could be drawn. */
  initial: string | null;
}

const kept = new Map<string, PlatePicture>();

/** The picture and the colour of a dish: the same every time, everywhere. */
export function plateFor({ title, foods }: Dish): PlatePicture {
  const key = `${title}\n${foods?.join("\n") ?? "?"}`;
  let plate = kept.get(key);
  if (!plate) {
    const serving = readServing(title, foods ?? []);
    const rim = RIM[serving.ground];
    const bare = picture(220, drawBarePlate(title), rim);
    const empty = isBare(serving);
    plate = {
      ground: serving.ground,
      bare,
      src: foods && !empty ? picture(220, drawPlate(title, serving), rim) : bare,
      initial: foods && empty ? (title.trim().match(/\p{L}/u)?.[0].toUpperCase() ?? null) : null,
    };
    if (kept.size > 400) kept.clear();
    kept.set(key, plate);
  }
  return plate;
}

/** What an ingredient looks like before it is cooked, for the ones that drift around a title. */
const RAW: [RegExp, WholeName | PieceName][] = [
  [/vitlök|garlic/i, "garlic"],
  [/rödlök|red onion/i, "redonion"],
  [/lök|onion/i, "onion"],
  [/tomat(?!pur)|tomato(?! paste)/i, "tomato"],
  [/citron|lemon/i, "lemonhalf"],
  [/\blime/i, "limehalf"],
  [/potati|potato/i, "potato"],
  [/morot|morötter|carrot/i, "carrot"],
  [/chili|chilli|sambal|currypasta/i, "chilli"],
  [/aubergine|eggplant/i, "aubergine"],
  [/\bägg|\beggs?\b/i, "egg"],
  [/lingon/i, "lingon"],
  [/bär\b|berries/i, "berry"],
  [/gurka|cucumber/i, "cucumber"],
  [/avokado|avocado/i, "avocado"],
  [/svamp|champinjon|kantarell|mushroom/i, "mushroom"],
  [/broccoli/i, "broccoli"],
  [/räk|shrimp|prawn/i, "shrimp"],
  [/\bdill/i, "dill"],
  [/basilika|basil/i, "basil"],
  [/koriander|coriander|mynta|\bmint\b/i, "mint"],
  [/persilja|parsley/i, "parsley"],
  [/timjan|thyme|dragon|rosmarin/i, "thyme"],
  [/ärtor|\bpeas?\b/i, "pea"],
  [/oliver|olives/i, "olive"],
  [/lax(?!erande)|salmon/i, "salmon"],
  [/purjo|leek|salladslök|spring onion/i, "leek"],
];

export const looseFrom = (foods: string[]): (WholeName | PieceName)[] => [
  ...new Set(foods.flatMap((food) => RAW.find(([words]) => words.test(food))?.[1] ?? [])),
];

const loose = new Map<string, string>();

export function loosePicture(name: WholeName | PieceName): string {
  let src = loose.get(name);
  if (!src) {
    const r = randomFrom(name);
    if (name in WHOLE) src = picture(110, `<g filter="url(#big)">${WHOLE[name as WholeName]()}</g>`);
    else {
      const piece: Piece = PIECES[name as PieceName];
      const across = name === "salmon" ? 150 : piece.bundle ? 100 : piece.size;
      src = picture(110, `<g filter="url(#big)">${at(0, 0, 0, piece.draw(r), 150 / across)}</g>`);
    }
    loose.set(name, src);
  }
  return src;
}

let out = "";
export const outPicture = () => (out ||= picture(220, drawOut(), RIM.lilac));
