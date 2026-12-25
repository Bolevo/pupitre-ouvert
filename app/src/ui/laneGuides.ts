// « Repères d'entrée » on the line of my voice: each guide note (score/guides.ts) is a small
// drawing laid over the line, where it is heard, at the height of the note I will come in on,
// with the name of the part that has it and how many octaves away the real note is. A drawing
// only: the line's own engraving is not changed (my rests keep their values; the one standing
// where the drawing goes is hidden while the drawings are shown).
//
// Drawn once, when the line is built or the list changes, never while it plays: everything is
// measured here, and the drawings then move with the line, in its own layer.
import type { Movement } from '../pack/types';
import { partLabel } from '../i18n';
import { octaveWords, type Guide } from '../score/guides';

const NS = 'http://www.w3.org/2000/svg';
/** What a label must not cover: the numbers and marks above the staff, the words, the notes. */
const TAKEN = 'g.mNum, g.reh, g.dynam, g.dir, g.verse, g.hairpin, g.slur, g.tie, g.note, g.beam, g.fermata, g.tuplet';
/** Where a label is tried, in order: [above the staff?, staff spaces aside]. Centred on the note
 *  first, above then under the staff; then as little aside as it takes. */
const TRIES: [boolean, number][] = [[true, 0], [false, 0]];
for (const k of [1.25, 2.5, 3.75, 5]) TRIES.push([true, -k], [true, k], [false, -k], [false, k]);

type Box = { left: number; right: number; top: number; bottom: number };
const meet = (a: Box, b: Box, pad = 0) => a.left < b.right + pad && a.right > b.left - pad && a.top < b.bottom + pad && a.bottom > b.top - pad;
/** The surface two boxes share (px²). */
const shared = (a: Box, b: Box) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

/** Takes the drawings away, and shows again the rests that stood under them. */
export function clearGuides(host: HTMLElement) {
  host.querySelector(':scope > .lane-guides')?.remove();
  for (const el of host.querySelectorAll('.under-guide')) el.classList.remove('under-guide');
}

/** Draws the guides over the line in `host` (the line of the movement `mv`): `els`, the line's
 *  notes by id; `mEls`, its measures by id; `xAt`, where the time t is along the line (px from the
 *  left of `host`). Returns how many were drawn. A guide whose entry or measure is not in the line
 *  is left out; nothing is drawn if the line is not displayed or not built as expected. The line
 *  is read first, then everything is written, then the labels are measured and placed: the page
 *  is laid out twice, however many guides there are. */
export function drawGuides(host: HTMLElement, mv: Movement, guides: readonly Guide[], els: ReadonlyMap<string, Element>, mEls: ReadonlyMap<string, Element>, xAt: (t: number) => number): number {
  clearGuides(host);
  if (!guides.length) return 0;
  const base = host.getBoundingClientRect();
  if (!(base.width > 0 && base.height > 0)) return 0;
  // what is seen of the line, from top to bottom: the area it scrolls in
  const seen = host.parentElement?.getBoundingClientRect() ?? base;
  const names = new Map(mv.parts.map((p) => [p.id, p.name]));

  // 1. the line as it is: where each drawing goes, what stands around it
  const plans: { g: Guide; cx: number; cy: number; rx: number; ry: number; top: number; bottom: number; sp: number; rests: Element[]; taken: Box[]; label?: Element; oct?: string }[] = [];
  for (const g of guides) {
    const entry = els.get(g.entry.id);
    const head = entry?.querySelector('.notehead');
    let i = 0;
    while (i + 1 < mv.measures.length && mv.measures[i + 1].t <= g.t) i++;
    const mEl = mEls.get(mv.measures[i].id);
    const lines = [...(mEl?.querySelector('g.staff')?.querySelectorAll(':scope > path') ?? [])].map((p) => p.getBoundingClientRect()).filter((r) => r.width > 0);
    if (!entry || !head || !mEl || lines.length < 2) continue;
    const r = head.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) continue;
    const top = Math.min(...lines.map((l) => l.top)) - base.top;
    const bottom = Math.max(...lines.map((l) => l.bottom)) - base.top;
    const sp = (bottom - top) / 4; // a staff space
    if (!(sp > 0)) continue;
    // the note I will sing, a little smaller, where the guide is heard: its left edge at that time
    // (on a first beat, a little after the barline, as a first note is; never over the note I come
    // in on, nor over the next barline: just before them)
    const cy = r.top + r.height / 2 - base.top;
    const rx = r.width * 0.46;
    const ry = r.height * 0.42;
    const entryLeft = Math.min(...[...entry.querySelectorAll('.notehead, .accid')].map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0).map((b) => b.left)) - base.left;
    const bar = xAt(mv.measures[i].t);
    let left = Math.max(xAt(g.t), bar + sp);
    if (mv.measures[i + 1]) left = Math.min(left, xAt(mv.measures[i + 1].t) - sp * 0.4 - rx * 2);
    left = Math.max(Math.min(left, entryLeft - sp * 0.35 - rx * 2), bar + sp * 0.2);
    const cx = left + rx;
    const own: Box = { left: left + base.left, right: left + rx * 2 + base.left, top: cy - ry + base.top, bottom: cy + ry + base.top };
    // my rest standing at that place along the line gives way to the drawing
    const rests = [...mEl.querySelectorAll('g.rest, g.mRest')].filter((el) => {
      const b = el.getBoundingClientRect();
      return b.left < own.right + 3 && b.right > own.left - 3;
    });
    const taken: Box[] = [own];
    for (const k of [i - 1, i, i + 1]) {
      const el = mv.measures[k] && mEls.get(mv.measures[k].id);
      if (el) for (const x of el.querySelectorAll(TAKEN)) taken.push(x.getBoundingClientRect());
    }
    plans.push({ g, cx, cy, rx, ry, top, bottom, sp, rests, taken });
  }
  if (!plans.length) return 0;

  // 2. the drawings; their labels, not placed yet (written on the top edge, centred on the note)
  const box = document.createElement('div');
  box.className = 'lane-guides';
  box.setAttribute('aria-hidden', 'true');
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', String(Math.ceil(base.width)));
  svg.setAttribute('height', String(Math.ceil(base.height)));
  box.appendChild(svg);
  const add = (parent: Element, tag: string, attrs: Record<string, string | number>, text?: string) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, typeof v === 'number' ? v.toFixed(2) : v);
    if (text) el.textContent = text;
    return parent.appendChild(el);
  };
  for (const p of plans) {
    const { cx, cy, rx, ry, top, bottom, sp } = p;
    for (const el of p.rests) el.classList.add('under-guide');
    const note = add(svg, 'g', { class: 'lg-note' });
    // ledger lines, when my note is off the staff
    for (let y = top - sp; y >= cy - sp * 0.3; y -= sp) add(note, 'line', { x1: cx - rx * 1.7, y1: y, x2: cx + rx * 1.7, y2: y });
    for (let y = bottom + sp; y <= cy + sp * 0.3; y += sp) add(note, 'line', { x1: cx - rx * 1.7, y1: y, x2: cx + rx * 1.7, y2: y });
    add(note, 'ellipse', { cx, cy, rx, ry, transform: `rotate(-20 ${cx.toFixed(2)} ${cy.toFixed(2)})` });
    // the stem up for a note in the lower half of the staff
    if (cy > (top + bottom) / 2) add(note, 'line', { x1: cx + rx * 0.92, y1: cy - ry * 0.3, x2: cx + rx * 0.92, y2: cy - sp * 2.6 });
    else add(note, 'line', { x1: cx - rx * 0.92, y1: cy + ry * 0.3, x2: cx - rx * 0.92, y2: cy + sp * 2.6 });
    // who has it, and how far the real note is from the one drawn
    const size = Math.max(11, Math.min(15, sp * 1.7));
    p.oct = octaveWords(p.g.octaves);
    p.label = add(svg, 'g', { class: 'lg-label' });
    add(p.label, 'text', { x: cx, y: 0, 'text-anchor': 'middle', 'font-size': size, class: 'lg-from' }, partLabel(names.get(p.g.from) ?? p.g.from));
    if (p.oct) add(p.label, 'text', { x: cx, y: size * 0.94, 'text-anchor': 'middle', 'font-size': size * 0.85, class: 'lg-oct' }, p.oct);
  }
  host.appendChild(box);

  // 3. the labels as written, and the layer itself (exactly over the line, whatever the host's edges)
  const at = svg.getBoundingClientRect();
  const sizes = plans.map((p) => p.label!.getBoundingClientRect());

  // 4. each label where it covers nothing: centred on its note above the staff, else under it,
  // else a little aside; where nothing is free, where it covers the least
  const ox = base.left - at.left;
  const oy = base.top - at.top;
  if (ox || oy) box.style.cssText = `left:${ox}px;top:${oy}px`;
  const placed: Box[] = [];
  plans.forEach((p, k) => {
    const b = sizes[k];
    const size = Math.max(11, Math.min(15, p.sp * 1.7));
    // the first line's baseline (px from the top of the line)
    const above = p.top - p.sp * 0.9 - (p.oct ? size * 0.94 : 0);
    const under = p.bottom + p.sp * 2.2;
    const boxAt = (up: boolean, dx: number): Box => {
      const dy = (up ? above : under) + oy;
      return { left: b.left + dx + ox, right: b.right + dx + ox, top: b.top + dy, bottom: b.bottom + dy };
    };
    const inside = (c: Box) => c.top >= seen.top && c.bottom <= seen.bottom;
    const clear = (c: Box) => inside(c) && !p.taken.some((o) => meet(c, o, 1)) && !placed.some((o) => meet(c, o, 1));
    let best = TRIES.find(([u, m]) => clear(boxAt(u, m * p.sp)));
    if (!best) {
      let least = Infinity;
      for (const t of TRIES) {
        const c = boxAt(t[0], t[1] * p.sp);
        if (!inside(c) && best) continue;
        const over = [...p.taken, ...placed].reduce((sum, o) => sum + shared(c, o), 0);
        if (over < least) [least, best] = [over, t];
      }
    }
    const [up, n] = best ?? TRIES[0];
    p.label!.setAttribute('transform', `translate(${(n * p.sp).toFixed(2)} ${(up ? above : under).toFixed(2)})`);
    placed.push(boxAt(up, n * p.sp));
  });
  return plans.length;
}
