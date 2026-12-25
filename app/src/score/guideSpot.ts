// Where a guide note (score/guides.ts) is printed on the page of the score, to point at it: the
// staff of the part that has it, the height of the note on that staff, and its place along the
// measure. The pack knows the staves of each system and the box of each measure, not where each
// note is printed: the place along the measure is worked out as an engraver spaces one.
import type { Clef, Movement, Page, PageMeasure, PackNote } from '../pack/types';

const STEPS: Record<string, number> = { do: 0, re: 1, ré: 1, mi: 2, fa: 3, sol: 4, la: 5, si: 6 };
const NATURAL = [0, 2, 4, 5, 7, 9, 11]; // semitones of do, ré… above do
const BY_SOUND = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6]; // a pitch class without its spelled name: as a sharp
/** The note a clef names, counted in steps (octave × 7 + step, do4 = middle do = 28). */
const CLEF_NOTE: Record<string, number> = { G: 4 * 7 + 4, F: 3 * 7 + 3, C: 4 * 7 };

/** A note as a number of steps of the scale (octave × 7 + its letter): what sets its height on a
 *  staff. The spelled name says the letter (a fa sharp and a sol flat are a step apart); without
 *  it, the sound read as a sharp. */
export function stepOf(n: Pick<PackNote, 'midi' | 'sp'>): number {
  const midi = Math.round(n.midi);
  const letter = STEPS[n.sp?.match(/^(do|ré|re|mi|fa|sol|la|si)/)?.[1] ?? ''];
  if (letter === undefined) return (Math.floor(midi / 12) - 1) * 7 + BY_SOUND[((midi % 12) + 12) % 12];
  // the octave of the natural note under the accidental (a do flat belongs to the octave above its sound)
  const alter = ((((midi - NATURAL[letter]) % 12) + 18) % 12) - 6;
  return (Math.floor((midi - alter) / 12) - 1) * 7 + letter;
}

/** The height (page px) of a note on a staff whose first and fifth lines are at `top` and `bottom`. */
export function noteY(staff: { top: number; bottom: number }, clef: Clef | undefined, n: Pick<PackNote, 'midi' | 'sp'>): number {
  const space = (staff.bottom - staff.top) / 4;
  const c = clef && CLEF_NOTE[clef.sign] !== undefined ? clef : ({ sign: 'G', line: 2, m: 0 } as Clef);
  // the bottom line: the clef's note sits on its line; a clef that sounds an octave lower (the
  // tenors') shows every note an octave higher than it sounds
  const bottomStep = CLEF_NOTE[c.sign] - 2 * (c.line - 1) + 7 * (c.octave ?? 0);
  return staff.bottom - ((stepOf(n) - bottomStep) * space) / 2;
}

/** Where along its measure (0 at its first note, 1 at the next barline) the instant `t` is printed.
 *  Every instant at which some part starts a note has its place, and the room after it grows as
 *  the square root of the time to the next one: two eighths take more than half the room of a
 *  quarter. `onsets`: those instants (ms), `from`…`to`: the measure. Tried on the printed pages of
 *  both works: the simple share of the time put the mark on the neighbouring note one time in
 *  four. */
export function placeInMeasure(t: number, from: number, to: number, onsets: Iterable<number>): number {
  if (!(to > from)) return 0;
  const at = [...new Set([from, ...onsets])].filter((x) => x >= from && x < to).sort((a, b) => a - b);
  let total = 0;
  let before = 0;
  for (let k = 0; k < at.length; k++) {
    const a = at[k];
    const b = at[k + 1] ?? to;
    const w = Math.sqrt(b - a);
    if (t >= b) before += w;
    else if (t > a) before += (w * (t - a)) / (b - a);
    total += w;
  }
  return total > 0 ? Math.max(0, Math.min(1, before / total)) : 0;
}

export interface GuideSpot {
  /** the point just above the note and its staff (page px): where an arrow points */
  x: number;
  y: number;
  /** a staff space there (page px): the scale of what is drawn */
  space: number;
  /** how long the arrow is (staff spaces), when the printed page leaves less room than ARROW
   *  (ui/arrowRoom.ts) */
  length?: number;
}
/** An arrow's length where nothing says otherwise (staff spaces). */
export const ARROW = 4.4;

/** The pack's times are whole milliseconds. */
const TOL_MS = 2;
/** Where to point on the printed page for the note `n` of `part`, printed at the instant `t` in
 *  the measure of index `i`, whose box on `page` is `box`. null when the staves of that system are
 *  not known (the page then shows nothing: never a mark in the wrong place). An accompaniment on
 *  two staves: the one the note sits best on (the pack does not say which hand has a note). The
 *  point stands above the staff and above every note of the part that sits on that staff at that
 *  instant (a chord: it shows the chord). What else is printed there, the page's picture alone
 *  knows: ui/arrowRoom.ts moves the arrow to blank paper. */
export function guideSpot(mv: Movement, page: Page, box: PageMeasure, i: number, part: string, n: PackNote, t: number): GuideSpot | null {
  const staves = page.systems[box.sys]?.staves;
  const nums = mv.parts.find((p) => p.id === part)?.staves ?? [];
  const m = mv.measures[i];
  if (!staves || !nums.length || !m) return null;
  if (nums.some((no) => !staves[no - 1])) return null;
  const clefOf = (no: number) => {
    const clefs = mv.clefs?.[String(no)] ?? [];
    let clef = clefs[0];
    for (const c of clefs) if (c.m <= i) clef = c;
    return clef;
  };
  /** The staff of the part a note sits best on (the fewest ledger lines), and its height there. */
  const place = (x: PackNote) => {
    let best: { no: number; y: number; off: number } | null = null;
    for (const no of nums) {
      const st = staves[no - 1];
      const y = noteY(st, clefOf(no), x);
      const off = Math.max(0, st.top - y, y - st.bottom);
      if (!best || off < best.off) best = { no, y, off };
    }
    return best!;
  };
  const mine = place(n);
  const st = staves[mine.no - 1];
  const space = (st.bottom - st.top) / 4;
  const to = mv.measures[i + 1]?.t ?? mv.durationMs;
  const onsets: number[] = [];
  let high = mine.y; // the highest note printed there on that staff
  for (const x of mv.notes) {
    if (x.m === i) onsets.push(x.t);
    if (x.part !== part || x === n) continue;
    // printed at that place: it starts at that instant, or (the arrow standing at a barline) is
    // held over that barline, where it is printed again
    const there = Math.abs(x.t - t) <= TOL_MS || (t <= m.t + TOL_MS && x.t < t && x.t + x.d > t + TOL_MS);
    if (!there) continue;
    const y = noteY(st, clefOf(mine.no), x);
    if (y >= high) continue;
    if (place(x).no === mine.no) high = y; // (a note between the two staves may be on either: left to the picture)
  }
  // after a barline the first note stands a little in; a system's first measure starts at the
  // place measured on the page (xn), close to its first note already
  const left = box.xn ?? box.x0;
  const pad = space * (box.xn !== undefined ? 0.4 : 2);
  const room = Math.max(0, box.x1 - left - pad - space * 0.8);
  const x = left + pad + room * placeInMeasure(t, m.t, to, onsets) + space * 0.6; // the middle of the note's head
  // above the staff, and above the highest note when it stands over it
  return { x, y: Math.min(st.top, high - space) - space * 0.7, space };
}
