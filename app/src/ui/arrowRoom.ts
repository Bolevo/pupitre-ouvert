// « Repères d'entrée » on the printed pages: where the arrow of a guide stands without hiding
// anything. score/guideSpot.ts says where the note is printed, from what the pack knows (the
// staff, the height of the note, its place along the measure). What else is printed around it —
// beams, slurs, the notes of the staff above, words — only the page's picture knows: the arrow
// is put on the first blank place above its note, shortened where the room is short.
import { ARROW, type GuideSpot } from '../score/guideSpot';

/** The lengths an arrow may have (staff spaces), the longest first. */
const LENGTHS = [ARROW, 3.4, 2.6];
/** How far above its lowest place the tip may go to find blank paper (staff spaces), by steps. */
const RISE = 4;
const STEP = 0.25;
/** Nothing blank within reach: the place that covers the least, this near its note at most. */
const NEAR = 2;
/** Blank: this share of the arrow's surface in ink at most (a speck of the print, not a note). */
const BLANK = 0.004;
/** An arrow's shape, in shares of its length: its head (half-width, height) and its shaft
 *  (half-width), the light edge around them included. */
const HEAD_HALF = 0.3;
const HEAD_TALL = 0.36;
const SHAFT_HALF = 0.12;
/** The picture is read this far under the tip (staff spaces): the tip touches nothing. */
const UNDER = 0.15;
/** Ink: darker than this (0-255). */
const DARK = 140;

/** A piece of a page's picture: `dark[y * w + x]` = 1 where it is printed. `x0`, `y0`: its corner
 *  in the picture (picture px); `per`: picture px per page px. */
export interface Ink {
  w: number;
  h: number;
  x0: number;
  y0: number;
  per: number;
  dark: Uint8Array;
}

/** The arrow of `at` moved to where the page is blank: its tip at the lowest place, from where
 *  guideSpot put it up to RISE staff spaces higher, where an arrow (the longest that fits) covers
 *  no ink; if there is none, the place near its note where it covers the least. */
export function roomFor(ink: Ink, at: GuideSpot): GuideSpot {
  const sp = at.space;
  /** Ink and surface of a box given in page px (what falls outside the piece read does not count). */
  const box = (xa: number, xb: number, ya: number, yb: number): [number, number] => {
    const x0 = Math.max(0, Math.round(xa * ink.per) - ink.x0);
    const x1 = Math.min(ink.w, Math.round(xb * ink.per) - ink.x0);
    const y0 = Math.max(0, Math.round(ya * ink.per) - ink.y0);
    const y1 = Math.min(ink.h, Math.round(yb * ink.per) - ink.y0);
    if (x1 <= x0 || y1 <= y0) return [0, 0];
    let n = 0;
    for (let y = y0; y < y1; y++) for (let x = x0, i = y * ink.w + x0; x < x1; x++, i++) n += ink.dark[i];
    return [n, (x1 - x0) * (y1 - y0)];
  };
  const cover = (y: number, len: number) => {
    const l = len * sp;
    const head = box(at.x - HEAD_HALF * l, at.x + HEAD_HALF * l, y - HEAD_TALL * l, y + UNDER * sp);
    const shaft = box(at.x - SHAFT_HALF * l, at.x + SHAFT_HALF * l, y - l, y - HEAD_TALL * l);
    return { dark: head[0] + shaft[0], area: head[1] + shaft[1] };
  };
  let least: { y: number; length: number; dark: number } | null = null;
  for (let k = 0; k * STEP <= RISE + 1e-9; k++) {
    const y = at.y - k * STEP * sp;
    for (const length of LENGTHS) {
      const c = cover(y, length);
      if (!c.area) continue;
      if (c.dark <= c.area * BLANK) return { ...at, y, length };
      // (clearly less: a pixel more or less from the rounding does not move it)
      if (k * STEP <= NEAR + 1e-9 && (!least || c.dark < least.dark * 0.9)) least = { y, length, dark: c.dark };
    }
  }
  return least ? { ...at, y: least.y, length: least.length } : at;
}

let canvas: HTMLCanvasElement | null = null;
/** The piece of a page's picture (decoded) that an arrow at `at` may stand on; `pageW`: the
 *  page's width in the pack's px. null where the picture cannot be read. */
export function inkAround(img: HTMLImageElement, pageW: number, at: GuideSpot): Ink | null {
  const per = img.naturalWidth / pageW;
  if (!(per > 0) || !(at.space > 0)) return null;
  const reach = HEAD_HALF * LENGTHS[0] * at.space;
  const x0 = Math.max(0, Math.floor((at.x - reach) * per));
  const x1 = Math.min(img.naturalWidth, Math.ceil((at.x + reach) * per));
  const y0 = Math.max(0, Math.floor((at.y - (RISE + LENGTHS[0]) * at.space) * per));
  const y1 = Math.min(img.naturalHeight, Math.ceil((at.y + UNDER * at.space) * per));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) return null;
  canvas ??= document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, x0, y0, w, h, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  const dark = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < dark.length; i++, j += 4) dark[i] = px[j] * 0.299 + px[j + 1] * 0.587 + px[j + 2] * 0.114 < DARK ? 1 : 0;
  return { w, h, x0, y0, per, dark };
}
