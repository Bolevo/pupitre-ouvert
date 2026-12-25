// The line of my voice as a map between score time and place: points (time in ms, x in px from
// the line's left), linear between them, x never going back (Lane.tsx › build).
import type { Movement } from '../pack/types';
import { lastAtOrBefore } from '../util/search';
import { measureIndexAt } from './timing';

export interface Pt {
  t: number;
  x: number;
  head?: number; // a note (or chord): the left edge of its heads, x being that of its accidentals
}

/** The points (in time order) made to go forward: never back, and never standing still on a note
 *  whose accidentals begin under the note before, or just after it (a chord's column of
 *  accidentals, the other hand's): it goes half way to its heads at least. Before, such a note took
 *  the place of the one before, and the line stood still, or nearly, for the whole note. */
export function forward(pts: Pt[]) {
  for (let i = 1; i < pts.length; i++) {
    const { x, head = x } = pts[i];
    const prev = pts[i - 1].x;
    pts[i].x = Math.max(prev, x, (prev + head) / 2);
  }
}

/** Where time t is drawn on the line. */
export function xAt(pts: Pt[], t: number): number {
  if (!pts.length) return 0;
  const lo = lastAtOrBefore(pts, t, (p) => p.t);
  const a = pts[lo];
  const b = pts[lo + 1];
  if (!b || b.t <= a.t) return a.x;
  return a.x + ((b.x - a.x) * (t - a.t)) / (b.t - a.t);
}

/** The time drawn at x (the inverse of xAt; where several times share a place, the last). */
export function tAtX(pts: Pt[], x: number): number {
  if (!pts.length) return 0;
  const lo = lastAtOrBefore(pts, x, (p) => p.x);
  const a = pts[lo];
  const b = pts[lo + 1];
  if (x <= a.x || !b || b.x <= a.x) return a.t;
  return a.t + ((b.t - a.t) * (x - a.x)) / (b.x - a.x);
}

/** A barline this close ahead of the playhead (px) counts as under it: a finger that slips a
 *  little after the line was put on a barline does not take the measure before. */
export const ON_BARLINE_PX = 8;

/** The measure (index in mv.measures) under the point x of the line: the one whose start is at
 *  x + ON_BARLINE_PX or before. */
export function measureUnder(pts: Pt[], mv: Movement, x: number): number {
  return measureIndexAt(mv, tAtX(pts, x + ON_BARLINE_PX));
}
