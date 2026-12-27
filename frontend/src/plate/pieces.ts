/**
 * The food a plate is drawn from. A piece is one flat shape around
 * 0,0; `size` is how much room it takes in a 400 unit plate. Everything is
 * plain SVG text built from numbers and fixed colours: nothing the user typed
 * ends up in it. ./render gives the shapes their shade and their outline in ink.
 */
export const INK = "#3d1822";

export type Rng = () => number;

export interface Piece {
  size: number;
  /** How closely pieces lie in a pile; below 1 they overlap. */
  pack: number;
  /** Most pieces in one pile. */
  max: number;
  /** Long pieces lie side by side instead of at random angles. */
  bundle?: boolean;
  draw: (r: Rng) => string;
}

export const n = (value: number) => Math.round(value * 10) / 10;
const pick = <T,>(r: Rng, list: readonly T[]): T => list[Math.floor(r() * list.length)];

export const circle = (x: number, y: number, radius: number, fill: string, extra = "") =>
  `<circle cx="${n(x)}" cy="${n(y)}" r="${n(radius)}" fill="${fill}" ${extra}/>`;
export const ellipse = (x: number, y: number, rx: number, ry: number, fill: string, extra = "") =>
  `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(rx)}" ry="${n(ry)}" fill="${fill}" ${extra}/>`;
export const path = (d: string, fill: string, extra = "") => `<path d="${d}" fill="${fill}" ${extra}/>`;
export const line = (d: string, stroke: string, width: number, extra = "") =>
  `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;
export const at = (x: number, y: number, angle: number, body: string, scale = 1) =>
  `<g transform="translate(${n(x)} ${n(y)}) rotate(${n(angle)})${scale === 1 ? "" : ` scale(${n(scale * 100) / 100})`}">${body}</g>`;

/** The same, as a thing of its own: with shade and an outline (see ./render), a thinner one for what is small. */
export const lit = (x: number, y: number, angle: number, body: string, scale = 1, small = false) =>
  `<g filter="url(#${small ? "small" : "lit"})" transform="translate(${n(x)} ${n(y)})">${at(0, 0, angle, body, scale)}</g>`;

/** A closed, slightly uneven round shape, as if cut by hand. */
export function blob(r: Rng, radius: number, uneven = 0.08, points = 9): string {
  const ring = Array.from({ length: points }, (_, i) => {
    const angle = (i / points) * Math.PI * 2;
    const reach = radius * (1 - uneven + r() * uneven * 2);
    return [Math.cos(angle) * reach, Math.sin(angle) * reach];
  });
  const mid = (a: number[], b: number[]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const start = mid(ring[points - 1], ring[0]);
  let d = `M${n(start[0])} ${n(start[1])}`;
  ring.forEach((p, i) => {
    const end = mid(p, ring[(i + 1) % points]);
    d += `Q${n(p[0])} ${n(p[1])} ${n(end[0])} ${n(end[1])}`;
  });
  return `${d}Z`;
}

/** The same without chance: a round thing drawn by a hand that isn't quite steady. */
const round = (radius: number, fill: string, uneven = 0.045) => {
  let i = 0;
  return path(blob(() => (Math.sin(++i * 2.3) + 1) / 2, radius * 1.04, uneven, 8), fill);
};

const wedges = (count: number, inner: number, outer: number, fill: string) =>
  Array.from({ length: count }, (_, i) => {
    const from = ((i + 0.12) / count) * Math.PI * 2;
    const to = ((i + 0.88) / count) * Math.PI * 2;
    const p = (angle: number, reach: number) => `${n(Math.cos(angle) * reach)} ${n(Math.sin(angle) * reach)}`;
    return path(`M${p((from + to) / 2, inner)}L${p(from, outer)}Q${p((from + to) / 2, outer * 1.16)} ${p(to, outer)}Z`, fill);
  }).join("");

const citrus = (skin: string, pith: string, flesh: string) => () =>
  round(29, skin) + round(25.5, pith) + wedges(8, 3.5, 20.5, flesh);

const leafShape = (length: number, width: number) =>
  `M0 ${n(length / 2)}C${n(-width)} ${n(length / 5)} ${n(-width * 0.8)} ${n(-length / 3)} 0 ${n(-length / 2)}C${n(width * 0.8)} ${n(-length / 3)} ${n(width)} ${n(length / 5)} 0 ${n(length / 2)}Z`;
const leaf = (length: number, width: number, fill: string, vein: string) =>
  path(leafShape(length, width), fill) + line(`M0 ${n(length / 2)}L0 ${n(-length / 3)}`, vein, 2);

function sprig(r: Rng, colour: string, light: string): string {
  let fronds = "";
  let shine = "";
  for (let i = 0; i < 5; i++) {
    const y = 20 - i * 11;
    const reach = 25 - i * 3.4;
    for (const side of [-1, 1]) {
      const x = side * reach * (0.85 + r() * 0.3);
      fronds += line(`M0 ${n(y)}Q${n(x * 0.5)} ${n(y - 2)} ${n(x)} ${n(y - 13)}M${n(x * 0.5)} ${n(y - 4)}L${n(x * 0.95)} ${n(y - 2)}`, colour, 4.6);
      shine += line(`M${n(x * 0.3)} ${n(y - 3)}L${n(x * 0.8)} ${n(y - 10)}`, light, 1.8);
    }
  }
  return line("M1 36Q3 4 -1 -36", colour, 4.6) + fronds + shine;
}

const slab = (w: number, h: number, bend = 0.3) =>
  `M${-w / 2} ${n(-h * 0.2)}C${-w / 2} ${-h / 2} ${-w * bend} ${-h / 2} 0 ${-h / 2}C${w * 0.35} ${-h / 2} ${w / 2} ${n(-h * 0.35)} ${w / 2} ${n(h * 0.05)}C${w / 2} ${n(h * 0.4)} ${w * 0.3} ${h / 2} 0 ${h / 2}C${-w * 0.35} ${h / 2} ${-w / 2} ${n(h * 0.35)} ${-w / 2} ${n(-h * 0.2)}Z`;

/** A cube seen a little from above. */
const cube = (side: string, front: string, top: string, seared = "") =>
  path("M-24 -12L6 -24 26 -8V14L-2 27 -24 10Z", side) + path("M-24 -12L-2 3V27L-24 10Z", front) + path("M-24 -12L6 -24 26 -8 -2 3Z", top) + line("M-24 -12L-2 3L26 -8M-2 3V27", INK, 2.2) + (seared && line("M-15 -11L5 -19M-4 -5L15 -13", seared, 3.4));

const legume = (fill: string, shine: string) => () => path("M-13 2C-15 -8 -6 -11 0 -7C6 -11 15 -8 13 2C11 11 -11 11 -13 2Z", fill) + line("M-7 -4Q-4 -7 0 -4", shine, 2.4);

const chopped = path(slab(84, 60), "#b87a3c", 'transform="translate(0 4)"') + path(slab(84, 57), "#f6e2c0") + path(slab(70, 44), "#dc9c66") + line("M-20 -11L-9 12M-3 -14L9 14M15 -12L24 8", "#a9622c", 4.2);

export const PIECES = {
  salmon: {
    size: 78, pack: 0.8, max: 2, bundle: true,
    draw: () =>
      path(slab(150, 66), "#d9694a", 'transform="translate(0 5)"') +
      path(slab(150, 62), "#f2936f") +
      [-48, -26, -4, 18, 40].map((x) => line(`M${x} -22Q${x + 17} 0 ${x - 2} 22`, "#fbc4a6", 3.6)).join(""),
  },
  whitefish: {
    size: 46, pack: 0.95, max: 6,
    draw: (r) => path(slab(56, 40), "#e4dccb", 'transform="translate(0 4)"') + path(slab(56, 38), "#fffaf0") + line(`M-12 -11Q${n(-4 + r() * 4)} 0 -12 11M6 -12Q14 0 6 12`, "#e4d8c0", 2.6),
  },
  shrimp: {
    size: 40, pack: 0.95, max: 6,
    draw: () =>
      line("M-15 12A19 19 0 1 1 15 12", "#ee7f62", 15) +
      line("M-15 12A19 19 0 1 1 15 12", "#f9ad92", 7, 'stroke-dasharray="7 6.5"') +
      path("M12 8L27 12 20 24 10 17Z", "#dd6245"),
  },
  meatball: {
    size: 42, pack: 0.93, max: 8,
    draw: (r) => path(blob(r, 23, 0.05), "#6f3b20") + path(blob(r, 20, 0.05), "#8d5130", 'transform="translate(-1 -2.5)"') + line("M-11 -7Q-6 -15 3 -15", "#c08457", 3.6),
  },
  chicken: {
    size: 60, pack: 0.86, max: 4,
    draw: () => path(slab(82, 54), "#b9752a", 'transform="translate(0 4)"') + path(slab(82, 52), "#e0a04a") + line("M-24 -14L-12 16M-6 -19L8 19M14 -18L25 11", "#a8611f", 4.4),
  },
  drumstick: {
    size: 88, pack: 0.8, max: 2,
    draw: () =>
      line("M34 30L58 52", "#fbf1dc", 13) + circle(62, 49, 8.5, "#fbf1dc") + circle(55, 59, 8.5, "#fbf1dc") +
      path("M46 40C30 52 2 44 -22 28C-54 8 -58 -30 -34 -46C-8 -62 26 -44 38 -16C46 4 56 26 46 40Z", "#a9631f") +
      path("M42 34C28 44 4 38 -19 23C-48 4 -52 -28 -32 -42C-9 -56 22 -40 33 -14C41 6 50 24 42 34Z", "#d58f3a") +
      line("M-33 -18Q-26 -35 -7 -34", "#f1bd6c", 6),
  },
  beef: {
    size: 58, pack: 0.8, max: 4, bundle: true,
    draw: () => path(slab(80, 46), "#4c2518") + path(slab(67, 34), "#b5524a") + path(slab(48, 20), "#d4766a"),
  },
  stewbeef: {
    size: 38, pack: 0.9, max: 7,
    draw: (r) => path(blob(r, 23, 0.14, 6), "#4c2518") + path(blob(r, 19, 0.14, 6), "#7d4028", 'transform="translate(-1 -2.5)"') + line("M-9 -5L7 -8M-7 4L9 1", "#a8623f", 3),
  },
  mince: {
    size: 26, pack: 0.72, max: 24,
    draw: (r) => path(blob(r, 13, 0.24, 7), pick(r, ["#6b3a22", "#7f482b", "#935a37"])) + circle(-3, -3, 3.4, "#b67a50"),
  },
  kebab: {
    size: 44, pack: 0.66, max: 11,
    draw: (r) => {
      const w = 50 + r() * 16;
      return path(slab(w, 25, 0.1), "#74391f") + path(slab(w - 7, 17, 0.1), pick(r, ["#a9623a", "#bb7447"]), 'transform="translate(-1 -2)"') + line(`M${n(-w * 0.3)} -4L${n(w * 0.22)} -6M-8 4L${n(w * 0.3)} 2`, "#d39a68", 2.6);
    },
  },
  chop: {
    size: 84, pack: 0.82, max: 2,
    draw: () => line("M30 -14Q48 -34 64 -36", "#fbf1dc", 12) + circle(65, -37, 8, "#fbf1dc") + chopped,
  },
  pork: { size: 62, pack: 0.84, max: 4, draw: () => chopped },
  sausage: {
    size: 34, pack: 0.95, max: 9,
    draw: (r) => `<rect x="-24" y="-9" width="48" height="18" rx="8" fill="#b8493a"/><rect x="-24" y="-9" width="48" height="13" rx="6.5" fill="${pick(r, ["#e07a63", "#e58a70"])}"/>`,
  },
  // A thick sausage in slices: pink, with a thin red skin, and browned where it lay in the pan.
  falukorv: {
    size: 50, pack: 0.8, max: 6,
    draw: (r) =>
      path(blob(r, 30, 0.03, 10), "#a8382a", 'transform="translate(2 5)"') + path(blob(r, 30, 0.03, 10), "#c94f3a") + path(blob(r, 26.5, 0.04, 10), "#f3b39c") +
      at(0, 0, r() * 360, line("M-15 -9Q-9 -17 1 -17M16 6Q12 15 3 17", "#b9683a", 5) + line("M-10 5Q-3 0 6 3M-3 -8L5 -9", "#d08a5c", 4.5)),
  },
  bacon: {
    size: 40, pack: 0.8, max: 5, bundle: true,
    draw: () =>
      line("M-34 0Q-25 -14 -15 0T4 0T23 0T38 -4", "#9c3426", 19) + line("M-34 -2Q-25 -16 -15 -2T4 -2T23 -2T38 -6", "#e9a48b", 5.5) + line("M-34 5Q-25 -9 -15 5T4 5T23 5T38 1", "#c95a43", 4),
  },
  halloumi: {
    size: 56, pack: 0.86, max: 5,
    draw: () => '<rect x="-32" y="-19" width="64" height="42" rx="7" fill="#c98d2f"/><rect x="-32" y="-23" width="64" height="41" rx="7" fill="#f7dc93"/>' + line("M-19 -14L-9 11M-3 -15L7 12M13 -14L22 10", "#b87a22", 5),
  },
  tofu: { size: 42, pack: 0.95, max: 8, draw: () => cube("#d9b77c", "#e9cf9b", "#fff6e2", "#dcb478") },
  paneer: { size: 42, pack: 0.95, max: 8, draw: () => cube("#cf8126", "#f0b14d", "#ffe7a6", "#c8761f") },
  gnocchi: {
    size: 34, pack: 0.92, max: 14,
    draw: () => path("M-21 0C-21 -13 -9 -14 0 -14C9 -14 21 -13 21 0C21 13 9 14 0 14C-9 14 -21 13 -21 0Z", "#dba94f") + path("M-19 -2C-19 -13 -8 -14 0 -14C8 -14 19 -13 19 -2C19 9 8 10 0 10C-8 10 -19 9 -19 -2Z", "#fbe2a0") + line("M-10 -10Q-6 -2 -10 6M0 -11Q4 -2 0 7M10 -10Q14 -2 10 6", "#d9a748", 2.8),
  },
  egg: {
    size: 48, pack: 1, max: 3,
    draw: (r) => path(blob(r, 28, 0.09), "#fffdf6") + circle(1, 1, 12.5, "#f3a922") + line("M-5 -3Q-2 -8 4 -7", "#fbd477", 3),
  },
  potato: {
    size: 44, pack: 0.92, max: 9,
    draw: (r) => path(blob(r, 25, 0.09), "#d59a35") + path(blob(r, 21.5, 0.09), "#f6d47c", 'transform="translate(0 -2)"') + line(`M-10 ${n(-3 + r() * 5)}Q-3 -9 8 -7`, "#fdeab3", 3.6),
  },
  wedge: {
    size: 44, pack: 0.86, max: 9,
    draw: () => path("M-34 6C-20 -20 18 -22 34 4C20 18 -18 20 -34 6Z", "#c4822a") + path("M-32 3C-18 -17 17 -19 31 1C17 7 -17 9 -32 3Z", "#f8d680") + line("M-17 -3Q0 -10 17 -4", "#fdecb9", 3),
  },
  mash: {
    size: 130, pack: 1, max: 1,
    draw: (r) =>
      path(blob(r, 72, 0.08, 11), "#e2bd6a") + path(blob(r, 67, 0.08, 11), "#fae6a8", 'transform="translate(0 -3)"') +
      line("M-38 6C-38 -34 34 -40 38 -4C40 26 -14 32 -18 6C-20 -14 14 -16 16 0", "#e6c471", 5) +
      '<rect x="-11" y="-9" width="23" height="19" rx="4" fill="#f7c638" transform="rotate(14)"/>',
  },
  rice: {
    size: 130, pack: 1, max: 1,
    draw: (r) => {
      let out = path(blob(r, 70, 0.07, 12), "#ddd3bd") + path(blob(r, 67, 0.07, 12), "#fffcf3", 'transform="translate(0 -3)"');
      for (let i = 0; i < 46; i++) {
        const reach = 60 * Math.sqrt((i + 0.5) / 46);
        const angle = i * 2.4;
        const [x, y] = [Math.cos(angle) * reach, Math.sin(angle) * reach - 3];
        const a = r() * Math.PI;
        out += line(`M${n(x - Math.cos(a) * 3.6)} ${n(y - Math.sin(a) * 3.6)}L${n(x + Math.cos(a) * 3.6)} ${n(y + Math.sin(a) * 3.6)}`, "#d9ccaf", 3);
      }
      return out;
    },
  },
  bean: {
    size: 26, pack: 0.62, max: 7, bundle: true,
    draw: (r) => {
      const bend = n(-10 + r() * 20);
      return line(`M-47 0Q0 ${bend} 47 0`, "#5c9a34", 10.5) + line(`M-43 -1.6Q0 ${n(bend - 1.6)} 41 -1.6`, "#a9d264", 3.2);
    },
  },
  blackbean: { size: 22, pack: 0.9, max: 24, draw: () => ellipse(0, 0, 12.5, 8.5, "#2c1f2a") + line("M-5 -3Q0 -6 5 -3", "#8f7f91", 2.4) },
  kidney: { size: 23, pack: 0.9, max: 22, draw: legume("#8c2433", "#dd8790") },
  whitebean: { size: 23, pack: 0.9, max: 22, draw: legume("#f1e2bf", "#fffaf0") },
  chickpea: { size: 20, pack: 0.93, max: 26, draw: (r) => path(blob(r, 10.5, 0.06), "#d9a857") + circle(-2, -2.5, 5, "#f2cf8a") + line("M4 6L7 9", "#b27f35", 3) },
  lentil: { size: 17, pack: 0.95, max: 26, draw: (r) => circle(0, 0, 7.5, pick(r, ["#d9642b", "#ec8a3e", "#c9531f"])) },
  pea: { size: 18, pack: 0.92, max: 34, draw: (r) => round(9, pick(r, ["#7fb53a", "#93c64a"])) + line("M-3.5 -3Q-1 -5.5 2 -5", "#cfe08f", 2.2) },
  corn: { size: 17, pack: 0.92, max: 24, draw: () => '<rect x="-7" y="-7" width="14" height="14" rx="5" fill="#f3b92c"/>' },
  carrot: {
    size: 34, pack: 0.95, max: 9,
    draw: (r) => path(blob(r, 18.5, 0.05), "#cf5c1c") + path(blob(r, 16, 0.05), "#f08a35", 'transform="translate(0 -1.5)"') + circle(0, -1.5, 6.5, "#f8ae5c"),
  },
  tomato: {
    size: 44, pack: 0.95, max: 6,
    draw: () => round(24, "#c22a1c") + round(21.5, "#ee4a34") + wedges(5, 5, 16.5, "#f58c6b"),
  },
  cherry: { size: 34, pack: 0.95, max: 12, draw: (r) => path(blob(r, 18, 0.05), "#b8291c") + path(blob(r, 15.5, 0.05), "#e64f35", 'transform="translate(-.5 -2)"') + line("M-8 -7Q-4 -12 3 -11", "#fbb49b", 3.2) },
  cucumber: {
    size: 40, pack: 0.9, max: 8,
    draw: () =>
      round(21, "#4a8a3c") + round(18, "#dff0b4") + circle(0, 0, 11, "#c5dc92") +
      Array.from({ length: 6 }, (_, i) => at(Math.cos(i * 1.047) * 7, Math.sin(i * 1.047) * 7, i * 60, ellipse(0, 0, 2.8, 1.4, "#f7fbe4"))).join(""),
  },
  avocado: {
    size: 58, pack: 0.95, max: 3,
    draw: () =>
      path("M0 -38C16 -38 26 -12 26 8C26 26 14 36 0 36C-14 36 -26 26 -26 8C-26 -12 -16 -38 0 -38Z", "#35552c") +
      path("M0 -33C12 -33 21 -11 21 8C21 22 12 31 0 31C-12 31 -21 22 -21 8C-21 -11 -12 -33 0 -33Z", "#dbe58c") +
      circle(0, 10, 12, "#7a4323") + line("M-6 6Q-3 1 3 2", "#b87a4b", 3),
  },
  broccoli: {
    size: 52, pack: 0.86, max: 6,
    draw: (r) =>
      path("M-7 4L7 4 11 30Q0 36 -11 30Z", "#bfdc7c") +
      [[-15, 0, 14], [15, 0, 14], [0, -13, 16], [-9, -6, 13], [9, -6, 13]].map(([x, y, s]) => circle(x, y, s, "#559a3a")).join("") +
      Array.from({ length: 9 }, () => circle(-20 + r() * 40, -23 + r() * 24, 2.7, "#a2cd62")).join(""),
  },
  cauliflower: {
    size: 52, pack: 0.86, max: 6,
    draw: (r) =>
      path("M-7 4L7 4 11 30Q0 36 -11 30Z", "#d9e0a8") +
      [[-15, 0, 14], [15, 0, 14], [0, -13, 16], [-9, -6, 13], [9, -6, 13]].map(([x, y, s]) => circle(x, y, s, "#f3e6c6")).join("") +
      Array.from({ length: 10 }, () => circle(-20 + r() * 40, -23 + r() * 24, 2.7, pick(r, ["#fffaf0", "#dcc697"]))).join(""),
  },
  pumpkin: { size: 40, pack: 0.95, max: 8, draw: () => cube("#c65f16", "#e07a22", "#f9a648") },
  pepper: {
    size: 34, pack: 0.8, max: 9,
    draw: (r) => {
      const [dark, bright] = pick(r, [["#a8231a", "#e5452f"], ["#c98a12", "#f7c02f"], ["#a8231a", "#ea5236"]] as const);
      return line("M-26 6Q0 -20 26 4", dark, 13) + line("M-25 3Q0 -22 25 1", bright, 7);
    },
  },
  mushroom: {
    size: 44, pack: 0.9, max: 7,
    draw: () => path("M-7 -2L7 -2 9 22Q0 28 -9 22Z", "#f0e0c6") + path("M-24 0C-24 -20 -10 -25 0 -25C10 -25 24 -20 24 0C15 7 -15 7 -24 0Z", "#a97850") + path("M-19 -1C-12 -8 12 -8 19 -1C11 3 -11 3 -19 -1Z", "#6e472c"),
  },
  aubergine: {
    size: 78, pack: 0.84, max: 2, bundle: true,
    draw: () =>
      path("M-76 0C-70 -13 -30 -30 14 -31C54 -32 76 -16 76 1C76 20 52 33 14 32C-30 31 -70 13 -76 0Z", "#43204a") +
      path("M-62 0C-52 -10 -24 -23 13 -24C46 -25 67 -13 67 1C67 16 44 26 13 25C-24 24 -52 10 -62 0Z", "#c9772f") +
      line("M-36 -10L-20 12M-18 -16L2 17M2 -19L22 19M22 -19L42 16M42 -16L56 8M-20 -10L-38 9M2 -16L-20 16M22 -19L0 19M42 -17L22 19M56 -9L42 15", "#8f4a1c", 3) +
      Array.from({ length: 8 }, (_, i) => ellipse(-36 + i * 12, ((i * 7) % 5) * 5 - 10, 3.6, 2.2, "#fdf0cf")).join(""),
  },
  onion: {
    size: 42, pack: 0.8, max: 5,
    draw: () => `<circle r="20" fill="none" stroke="#a63f6b" stroke-width="6"/><circle r="19" fill="none" stroke="#f0bfd0" stroke-width="2.6"/><circle r="10.5" fill="none" stroke="#c9668d" stroke-width="4"/>`,
  },
  yellowonion: {
    size: 40, pack: 0.72, max: 8,
    draw: () => line("M-19 9A21 21 0 0 1 19 9", "#b9772a", 7) + line("M-19 7A21 21 0 0 1 19 7", "#efbf69", 3) + line("M-10 13A11 11 0 0 1 10 13", "#d39a45", 5),
  },
  leek: { size: 28, pack: 0.9, max: 8, draw: () => round(14, "#8fc05a") + round(11, "#eaf5c0") + '<circle r="6.5" fill="none" stroke="#a9c873" stroke-width="2.4"/>' },
  olive: { size: 26, pack: 0.95, max: 8, draw: () => round(13, "#55405c") + circle(0, 0, 5, "#c9b9a4") + line("M-8 -5Q-5 -9 0 -9.5", "#9584a0", 2.4) },
  berry: { size: 21, pack: 0.93, max: 14, draw: () => round(11, "#3a4f9a") + circle(0, -1, 9, "#5570c0") + path("M0 -5L1.6 -2 5 -1.6 2.5 .8 3 4 0 2.5 -3 4 -2.5 .8 -5 -1.6 -1.6 -2Z", "#2b3767") },
  lingon: { size: 15, pack: 0.9, max: 22, draw: (r) => round(8, pick(r, ["#cf2438", "#e23c4a"])) + circle(-2.5, -2.8, 2, "#f0a1a0") },
  beet: { size: 42, pack: 0.9, max: 6, draw: () => circle(0, 0, 22, "#6d1440") + circle(0, -1, 19, "#9c2257") + '<circle cy="-1" r="12" fill="none" stroke="#c9507f" stroke-width="3"/>' },
  lemon: { size: 50, pack: 0.86, max: 3, draw: citrus("#e9b21c", "#fff3bf", "#f7ce45") },
  lime: { size: 50, pack: 0.86, max: 2, draw: citrus("#5f9135", "#eef6cb", "#a9cc5b") },
  cheese: { size: 34, pack: 0.9, max: 8, draw: (r) => { const x = n(-2 + r() * 8); return path(`M-18 3L${x} -15 18 3V12L-18 12Z`, "#e8a92f") + path(`M-18 3L${x} -15 18 3Z`, "#fbd569"); } },
  shaving: { size: 30, pack: 0.9, max: 7, draw: (r) => path(slab(38, 13 + r() * 5), "#fff0b8") + line("M-13 0Q0 5 13 -1", "#e5c876", 2) },
  dill: { size: 60, pack: 0.8, max: 3, draw: (r) => sprig(r, "#5fa336", "#b4dc78") },
  thyme: {
    size: 50, pack: 0.8, max: 2,
    draw: () => line("M1 34Q5 0 -2 -32", "#6f8f3c", 4) + Array.from({ length: 5 }, (_, i) => [-1, 1].map((side) => at(side * 8.5, 20 - i * 12 - side * 2, side * -28, ellipse(0, 0, 7.5, 4.4, "#8fb04f") + line("M-3 -1.4H2", "#d3e59a", 1.6))).join("")).join(""),
  },
  basil: { size: 42, pack: 0.8, max: 4, draw: () => leaf(54, 25, "#4c9a3c", "#a4d274") },
  mint: {
    size: 40, pack: 0.8, max: 4,
    draw: () => at(-9, 6, -48, leaf(34, 14, "#459a5f", "#a3d9ac")) + at(9, 6, 48, leaf(34, 14, "#459a5f", "#a3d9ac")) + at(0, -9, 0, leaf(38, 16, "#58b076", "#b6e4bd")),
  },
  parsley: {
    size: 26, pack: 0.9, max: 7,
    draw: (r) => `<g transform="rotate(${n(r() * 360)})">` + [0, 120, 240].map((a) => at(0, 0, a, ellipse(0, -8, 6, 8.5, "#5ba23c"))).join("") + circle(0, 0, 2.5, "#a6cf73") + "</g>",
  },
  cream: { size: 50, pack: 1, max: 1, draw: (r) => path(blob(r, 29, 0.1), "#e8dcc4", 'transform="translate(0 4)"') + path(blob(r, 28, 0.1), "#fffdf7") + line("M-12 2C-12 -12 12 -13 13 0C13 10 -3 10 -3 2", "#e5d8bd", 3.4) },
  sesame: { size: 13, pack: 1, max: 16, draw: () => ellipse(0, 0, 3.6, 2.2, "#fdf3d8") },
} satisfies Record<string, Piece>;

export type PieceName = keyof typeof PIECES;

/** Whole ingredients, drifting around a dish's name. Drawn in a 200 unit square. */
export const WHOLE = {
  tomato: () =>
    path("M0 -58C44 -72 82 -40 80 8C78 54 42 78 0 78C-42 78 -78 54 -80 8C-82 -40 -44 -72 0 -58Z", "#e8412c") +
    path("M0 -50C-10 -62 -36 -66 -48 -56C-34 -50 -22 -46 -14 -42C-24 -34 -28 -22 -26 -12C-16 -20 -6 -30 0 -38C6 -30 16 -20 28 -14C28 -26 24 -36 14 -43C24 -46 38 -50 50 -58C36 -66 12 -62 0 -50Z", "#4d7d33") +
    line("M0 -48Q2 -66 12 -78", "#5b8a3c", 8) +
    line("M-60 0Q-60 -24 -46 -34", "#ff9a7c", 9),
  lemon: () => path("M-92 10C-88 -2 -80 -8 -72 -18C-50 -52 14 -62 52 -36C70 -24 76 -16 92 -14C94 0 84 10 76 22C54 56 -12 66 -52 42C-70 32 -78 18 -92 10Z", "#fbcf3a") +
    line("M-52 -6Q-34 -30 -4 -34", "#fff0a8", 9),
  lemonhalf: () => round(76, "#f2bd22") + round(67, "#fff6cf") + wedges(9, 9, 56, "#f8d24e") + circle(0, 0, 6, "#fff6cf"),
  limehalf: () => round(70, "#64a336") + round(62, "#eef6cb") + wedges(9, 8, 52, "#a9cc5b") + circle(0, 0, 6, "#eef6cb"),
  potato: () => path("M-74 6C-80 -34 -40 -58 2 -54C46 -52 84 -30 80 12C76 48 34 62 -8 58C-46 56 -70 42 -74 6Z", "#e3b069") + [[-38, -18], [22, -28], [46, 14], [-10, 28]].map(([x, y]) => ellipse(x, y, 6, 3.5, "#a8763a")).join("") +
    line("M-54 -8Q-46 -34 -14 -38", "#f8dcaa", 9),
  carrot: () =>
    [-28, -10, 8, 24].map((x, i) => line(`M0 -56Q${x / 2} -76 ${x} ${-90 + (i % 2) * 8}`, "#55883a", 7)).join("") +
    path("M-26 -52C-14 -64 14 -64 26 -52C30 -18 18 46 2 94C0 98 -2 98 -4 94C-20 46 -32 -18 -26 -52Z", "#f58a2c") +
    line("M-22 -28Q-10 -24 -2 -27M20 -6Q10 -2 4 -5M-15 22Q-8 25 -2 23M12 38Q7 41 3 40", "#c95a17", 4) +
    line("M-14 -44Q-20 -22 -14 4", "#ffc07a", 6),
  onion: () => onionBody("#b9702a", "#d9973f") +
    line("M-50 4Q-48 -14 -36 -22", "#f4cd8c", 7),
  redonion: () => onionBody("#7b2250", "#a63f72") +
    line("M-50 4Q-48 -14 -36 -22", "#dc8fb4", 7),
  garlic: () =>
    path("M0 -78C6 -56 14 -46 34 -34C66 -14 74 24 54 48C38 66 -38 66 -54 48C-74 24 -66 -14 -34 -34C-14 -46 -6 -56 0 -78Z", "#fbf3ea") +
    line("M-3 -50C-30 -20 -34 24 -22 58M3 -50C30 -20 34 24 22 58M0 -44V60", "#dcc6cf", 3.5) +
    line("M-48 14Q-48 -6 -34 -18", "#fff", 7),
  chilli: () =>
    line("M-62 -50Q-80 -58 -84 -74", "#5b8a3c", 9) +
    path("M-74 -44C-56 -66 -26 -54 0 -28C28 0 54 34 92 40C64 62 10 48 -26 22C-56 0 -82 -20 -74 -44Z", "#e8412c") + path("M-80 -36C-80 -56 -62 -66 -44 -60C-54 -48 -64 -38 -80 -36Z", "#5b8a3c") +
    line("M-48 -42Q-28 -42 -6 -18", "#ff9a7c", 7),
  egg: () => path("M0 -70C32 -70 56 -22 56 12C56 46 32 66 0 66C-32 66 -56 46 -56 12C-56 -22 -32 -70 0 -70Z", "#f6cfab") +
    line("M-36 2Q-30 -34 -10 -48", "#fff0de", 9),
  aubergine: () =>
    path("M-34 -60C-6 -78 26 -58 46 -18C70 26 60 74 20 80C-22 86 -56 50 -62 4C-64 -22 -56 -44 -34 -60Z", "#6a3478") + path("M-50 -38C-52 -60 -40 -76 -26 -88L-14 -80C-16 -74 -14 -68 -6 -62C2 -58 6 -50 2 -42C-10 -50 -34 -50 -50 -38Z", "#5f8a42") +
    line("M-40 6Q-40 -18 -30 -30", "#a878b4", 9),
  tomatowedge: () =>
    path("M-80 -30C-66 -52 64 -54 80 -30C72 50 -66 54 -80 -30Z", "#e8412c") + path("M-60 -28C-40 -38 44 -40 60 -28C46 20 -44 22 -60 -28Z", "#ff8560") +
    [[-27, -13, 40], [1, -4, 0], [28, -14, -40]].map(([x, y, a]) => at(x, y, a, ellipse(0, 0, 5.5, 9, "#ffe08a"))).join("") + line("M-58 2Q-44 24 -20 30", "#ff9a7c", 7),
  greenbeans: () =>
    [[-26, -8, 3], [24, 6, -10], [0, -2, 0]].map(([y, tilt, x]) => at(x, y, tilt - 24, line("M-74 6Q0 -16 74 4", INK, 29) + line("M-74 6Q0 -16 74 4", "#5fa336", 19) + line("M74 4L86 0", "#5fa336", 7) + line("M-62 0Q-10 -14 46 -5", "#b4dc78", 5))).join(""),
  pepperstrip: () => line("M-62 34C-52 -46 48 -54 64 24", "#b3211a", 34) + line("M-63 28C-52 -52 48 -60 65 18", "#ee4a34", 20) + line("M-50 -2Q-36 -34 -8 -38", "#ff9a7c", 6),
  noodles: () =>
    path("M-82 4C-84 -42 -40 -62 2 -60C48 -62 86 -38 82 4C80 46 38 62 -2 60C-46 62 -82 44 -82 4Z", "#f6c755") +
    line("M-66 6C-66 -34 -30 -46 4 -45C42 -45 66 -24 65 6C62 32 34 45 2 45C-34 46 -52 26 -50 4C-46 -20 -22 -30 4 -29C30 -28 48 -14 46 6C42 22 22 29 2 28C-20 28 -34 16 -30 2C-24 -10 -8 -14 6 -12C20 -10 26 0 20 8", INK, 4) +
    line("M-73 -12Q-62 -44 -26 -52", "#ffeaa6", 6),
  pakchoi: () =>
    [[-24, "#4c9a3c"], [24, "#4c9a3c"], [0, "#62b04a"]].map(([a, green]) => at(0, 54, Number(a), path("M-8 -46C-46 -62 -44 -132 0 -138C44 -132 46 -62 8 -46Z", String(green), `stroke="${INK}" stroke-width="5"`) + line("M0 -56V-112M0 -72L-16 -90M0 -72L16 -90", "#d9efb4", 5))).join("") +
    path("M-14 -4C-24 24 -48 38 -38 66C-26 84 26 84 38 66C48 38 24 24 14 -4C6 -12 -6 -12 -14 -4Z", "#f4f7dc") + line("M-8 14C-10 36 -18 48 -14 66M10 14C12 36 18 48 14 66", "#bfd598", 5),
  springonion: () => round(62, "#7fbf4d") + round(48, "#eef8cf") + '<circle r="32" fill="none" stroke="#a6d274" stroke-width="7"/><circle r="15" fill="none" stroke="#a6d274" stroke-width="6"/>' + line("M-53 -8Q-48 -34 -26 -46", "#d3efa6", 6),
  paneer: () => at(0, 0, 0, cube("#d98a1c", "#f5b645", "#ffe48f"), 2.7),
} as const;

function onionBody(edge: string, body: string): string {
  return (
    path("M0 -82C4 -58 18 -50 40 -36C76 -14 80 34 46 56C20 72 -20 72 -46 56C-80 34 -76 -14 -40 -36C-18 -50 -4 -58 0 -82Z", body) +
    line("M-4 -52C-44 -22 -52 26 -28 62M4 -52C44 -22 52 26 28 62M0 -48C-12 -10 -12 30 0 66M-2 -50C-70 -10 -70 30 -44 54M2 -50C70 -10 70 30 44 54", edge, 3) +
    line("M-12 66L-15 76M0 68V80M12 66L16 76", "#c9a77c", 3)
  );
}

export type WholeName = keyof typeof WHOLE;
