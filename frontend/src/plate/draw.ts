import { circle, INK, type Rng } from "./pieces";
import { randomFrom } from "./read";

/** Round a rim, one of five printed borders. */
function border(r: Rng, inner: number, outer: number): string {
  const kind = Math.floor(r() * 5);
  const mid = (inner + outer) / 2;
  const ring = (count: number, body: (i: number) => string) =>
    Array.from({ length: count }, (_, i) => `<g transform="rotate(${(360 / count) * i})">${body(i)}</g>`).join("");
  if (kind === 0) return ring(40, () => `<circle cy="${-mid}" r="3.4" class="rim"/>`);
  if (kind === 1) return ring(32, () => `<path d="M0 ${-mid - 9}Q7 ${-mid} 0 ${-mid + 9}Q-7 ${-mid} 0 ${-mid - 9}Z" class="rim"/>`);
  if (kind === 2) return `<circle r="${mid + 5}" class="rim-line"/><circle r="${mid - 3}" class="rim-line thin"/>`;
  if (kind === 3) return ring(60, (i) => `<path d="M0 ${-mid - (i % 2 ? 8 : 4)}V${-mid + (i % 2 ? 8 : 4)}" class="rim-line"/>`);
  return ring(26, () => `<path d="M-14 ${-mid + 6}Q0 ${-mid - 16} 14 ${-mid + 6}" class="rim-line"/><circle cy="${-mid + 5}" r="2.6" class="rim"/>`);
}

const edged = (radius: number, fill: string, width = 4) => circle(0, 0, radius, fill, `stroke="${INK}" stroke-width="${width}"`);

const china = (r: Rng) => edged(182, "#fffcf4") + border(r, 142, 180) + edged(138, "#fbf5e9", 2.5);

/** An empty plate with the dish's own border: while the recipe loads, and under a camera or an initial. */
export const drawBarePlate = (title: string) => '<circle cx="5" cy="16" r="178" class="below"/>' + china(randomFrom(title));

/** Eating out: a finished plate. */
export const drawOut = () =>
  '<circle cx="5" cy="16" r="178" class="below"/>' + china(() => 0.45) +
  '<g filter="url(#lit)" fill="#c9c3c0"><g transform="rotate(38) translate(-34 0)"><path d="M-7 -20H7L10 128Q0 142 -10 128Z"/><path d="M-25 -132V-62Q-25 -34 0 -28Q25 -34 25 -62V-132Q18 -140 14 -132V-76H6V-134Q0 -141 -6 -134V-76H-14V-132Q-18 -140 -25 -132Z"/></g><g transform="rotate(38) translate(34 0)"><path d="M-8 6H9L11 128Q0 142 -11 128Z"/><path d="M-9 -2V-134Q22 -118 21 -46Q20 -14 11 -2Z"/></g></g>';
