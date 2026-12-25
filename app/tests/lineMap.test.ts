import { describe, expect, it } from 'vitest';
import type { Movement } from '../src/pack/types';
import { forward, measureUnder, ON_BARLINE_PX, tAtX, xAt, type Pt } from '../src/ui/lineMap';

// a barline at 100 px (t 0), a note at 180 px (t 500), the next barline at 300 px (t 1000), two
// times drawn at one place (a grace note) at 400 px, the end at 500 px
const pts = [
  { t: 0, x: 100 },
  { t: 500, x: 180 },
  { t: 1000, x: 300 },
  { t: 1500, x: 400 },
  { t: 1600, x: 400 },
  { t: 2000, x: 500 },
];

describe('the line as a map between time and place', () => {
  it('time to place, linear between the points', () => {
    expect(xAt(pts, 0)).toBe(100);
    expect(xAt(pts, 250)).toBe(140);
    expect(xAt(pts, 1000)).toBe(300);
    expect(xAt(pts, 5000)).toBe(500);
  });
  it('place to time: the inverse, before the start the start, a shared place its last time', () => {
    for (const t of [0, 250, 500, 750, 1000, 1250, 1800]) expect(tAtX(pts, xAt(pts, t))).toBeCloseTo(t, 6);
    expect(tAtX(pts, 20)).toBe(0);
    expect(tAtX(pts, 400)).toBe(1600);
    expect(tAtX(pts, 900)).toBe(2000);
    expect(tAtX([], 50)).toBe(0);
  });
});

// the measures of that line: 1 from t 0 (barline at 100 px), 2 from t 1000 (300 px), 3 from t 1500 (400 px)
const mv = { measures: [{ t: 0 }, { t: 1000 }, { t: 1500 }] } as unknown as Movement;

describe('the measure under the playhead', () => {
  it('a barline a few px ahead counts as under it: a finger that slips does not take the measure before', () => {
    expect(ON_BARLINE_PX).toBe(8);
    expect(measureUnder(pts, mv, 300)).toBe(1); // on the barline of measure 2
    expect(measureUnder(pts, mv, 299)).toBe(1); // 1 px before it
    expect(measureUnder(pts, mv, 293)).toBe(1); // 7 px before it
    expect(measureUnder(pts, mv, 291)).toBe(0); // 9 px before it: still in measure 1
    expect(measureUnder(pts, mv, 200)).toBe(0);
  });
  it('before the start, the first measure; past the end, the last', () => {
    expect(measureUnder(pts, mv, 0)).toBe(0);
    expect(measureUnder(pts, mv, 900)).toBe(2);
  });
});

describe('the points made to go forward', () => {
  const go = (pts: Pt[]) => {
    forward(pts);
    return pts.map((p) => p.x);
  };
  it('a note drawn where it should: unchanged, its accidental being where it starts', () => {
    expect(go([{ t: 0, x: 100 }, { t: 500, x: 140, head: 150 }, { t: 1000, x: 200 }])).toEqual([100, 140, 200]);
  });
  it('never back (a grace note, a note moved): on the one before', () => {
    expect(go([{ t: 0, x: 100 }, { t: 500, x: 90 }, { t: 1000, x: 200 }])).toEqual([100, 100, 200]);
  });
  it('accidentals beginning under the note before: half way to the heads, not standing still', () => {
    // a chord with a column of accidentals from 95 px, its heads at 130 px, after a note at 100 px
    expect(go([{ t: 0, x: 100 }, { t: 500, x: 95, head: 130 }, { t: 1000, x: 200 }])).toEqual([100, 115, 200]);
  });
  it('accidentals just after the note before: half way too (the line barely moved for a whole note)', () => {
    expect(go([{ t: 0, x: 100 }, { t: 500, x: 101, head: 130 }])).toEqual([100, 115]);
  });
  it('a point standing still because its heads are under the note before too: still on it', () => {
    expect(go([{ t: 0, x: 100 }, { t: 500, x: 80, head: 90 }])).toEqual([100, 100]);
  });
});
