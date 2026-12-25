import { describe, expect, it } from 'vitest';
import { guideSpot, noteY, placeInMeasure, stepOf } from '../src/score/guideSpot';
import type { Clef, Movement, Page, PackNote } from '../src/pack/types';

describe('a note as a step of the scale', () => {
  it('from its spelled name', () => {
    expect(stepOf({ midi: 60, sp: 'do' })).toBe(28);
    expect(stepOf({ midi: 62, sp: 're' })).toBe(29);
    expect(stepOf({ midi: 66, sp: 'fas' })).toBe(31); // fa sharp
    expect(stepOf({ midi: 66, sp: 'solb' })).toBe(32); // sol flat: a step higher on the staff
    expect(stepOf({ midi: 70, sp: 'sib' })).toBe(34);
    expect(stepOf({ midi: 59, sp: 'dob' })).toBe(28); // a do flat is written as a do of the octave above its sound
    expect(stepOf({ midi: 60, sp: 'sis' })).toBe(27); // and a si sharp as a si of the octave below
    expect(stepOf({ midi: 48, sp: 'do' })).toBe(21);
  });
  it('without a name: the sound, read as a sharp', () => {
    expect(stepOf({ midi: 60 })).toBe(28);
    expect(stepOf({ midi: 61 })).toBe(28);
    expect(stepOf({ midi: 70 })).toBe(33); // la sharp
    expect(stepOf({ midi: 71 })).toBe(34);
  });
});

describe('the height of a note on a staff', () => {
  const staff = { top: 100, bottom: 140 }; // a space of 10
  const clef = (sign: Clef['sign'], line: number, octave?: number): Clef => ({ m: 0, sign, line, octave });
  it('treble clef: mi on the bottom line, fa on the top one, do under the staff', () => {
    expect(noteY(staff, clef('G', 2), { midi: 64, sp: 'mi' })).toBe(140);
    expect(noteY(staff, clef('G', 2), { midi: 77, sp: 'fa' })).toBe(100);
    expect(noteY(staff, clef('G', 2), { midi: 60, sp: 'do' })).toBe(150);
  });
  it('the tenors\' clef shows every note an octave above its sound', () => {
    expect(noteY(staff, clef('G', 2, -1), { midi: 52, sp: 'mi' })).toBe(140);
    expect(noteY(staff, clef('G', 2, -1), { midi: 57, sp: 'la' })).toBe(125);
  });
  it('bass clef: sol on the bottom line, the middle do above the staff', () => {
    expect(noteY(staff, clef('F', 4), { midi: 43, sp: 'sol' })).toBe(140);
    expect(noteY(staff, clef('F', 4), { midi: 60, sp: 'do' })).toBe(90);
  });
  it('a do clef on the third line; no clef known: the treble clef', () => {
    expect(noteY(staff, clef('C', 3), { midi: 60, sp: 'do' })).toBe(120);
    expect(noteY(staff, undefined, { midi: 64, sp: 'mi' })).toBe(140);
    expect(noteY(staff, clef('percussion', 3), { midi: 64, sp: 'mi' })).toBe(140);
  });
});

describe('where an instant is printed along its measure', () => {
  it('a single long note: the share of the time', () => {
    expect(placeInMeasure(0, 0, 2000, [0])).toBe(0);
    expect(placeInMeasure(1000, 0, 2000, [0])).toBeCloseTo(0.5);
    expect(placeInMeasure(3000, 0, 2000, [0])).toBe(1);
    expect(placeInMeasure(-5, 0, 2000, [0])).toBe(0);
  });
  it('short notes take more room than their share of the time', () => {
    // two eighths then a quarter and a half: the quarter starts after more than a quarter of the room
    const onsets = [0, 250, 500, 1000];
    const at = placeInMeasure(500, 0, 2000, onsets);
    expect(at).toBeGreaterThan(0.3);
    expect(at).toBeLessThan(0.5);
    expect(placeInMeasure(1000, 0, 2000, onsets)).toBeGreaterThan(0.5);
    // in order, whatever the order and the repeats of the instants given
    expect(placeInMeasure(250, 0, 2000, [1000, 0, 500, 250, 250])).toBeLessThan(at);
  });
  it('an empty or senseless measure: its start', () => {
    expect(placeInMeasure(100, 0, 0, [])).toBe(0);
    expect(placeInMeasure(100, 0, 2000, [])).toBeCloseTo(0.05);
  });
});

describe('where to point on the printed page', () => {
  const note = (part: string, t: number, midi: number, sp: string): PackNote => ({ id: `${part}${t}`, part, m: Math.floor(t / 2000), t, d: 500, midi, sp });
  const la = note('S', 3000, 69, 'la');
  const mv: Movement = {
    id: 'm',
    title: 'm',
    mei: 'm.mei',
    parts: [
      { id: 'S', name: 'Soprano', sourceName: 'S', kind: 'voice', staves: [1] },
      { id: 'P', name: 'Piano', sourceName: 'P', kind: 'accomp', staves: [2, 3] },
    ],
    lyricLines: [],
    measures: [0, 1].map((i) => ({ id: `b${i}`, n: String(i + 1), t: i * 2000, q: i * 4, mark: null, tonic: 0, minor: false, ts: [4, 4] as [number, number] })),
    notes: [note('S', 2000, 67, 'sol'), la, note('P', 2000, 48, 'do'), note('P', 2000, 72, 'do')],
    durationMs: 4000,
    clefs: { '1': [{ m: 0, sign: 'G', line: 2 }], '2': [{ m: 0, sign: 'G', line: 2 }], '3': [{ m: 0, sign: 'F', line: 4 }] },
  };
  const staves = [0, 1, 2].map((i) => ({ top: 100 + i * 100, bottom: 140 + i * 100 }));
  const box = { mv: 'm', n: 2, sys: 0, x0: 400, x1: 700, y0: 80, y1: 360 };
  const page = (withStaves = true): Page => ({ page: 1, img: 'p.webp', w: 1000, h: 1400, systems: [{ top: 100, bottom: 340, staves: withStaves ? staves : undefined }], measures: [box] });

  it('just above the staff of the part, over the note along the measure', () => {
    const s = guideSpot(mv, page(), box, 1, 'S', la, la.t)!;
    expect(s.space).toBe(10);
    expect(s.y).toBe(93); // 0.7 space above the top line: the la stands inside the staff
    expect(s.x).toBeGreaterThan(400 + 300 * 0.4);
    expect(s.x).toBeLessThan(400 + 300 * 0.7);
    // the first note of the measure: a little after the barline
    const first = guideSpot(mv, page(), box, 1, 'S', mv.notes[0], 2000)!;
    expect(first.x).toBeCloseTo(400 + 20 + 6);
    expect(first.x).toBeLessThan(s.x);
  });
  it('above the note when it stands over the staff', () => {
    const high = note('S', 3000, 84, 'do'); // two ledger lines above
    expect(guideSpot(mv, page(), box, 1, 'S', high, 3000)!.y).toBe(100 - 20 - 10 - 7);
  });
  it('a system\'s first measure starts where its music does', () => {
    const s = guideSpot(mv, page(), { ...box, xn: 460 }, 1, 'S', mv.notes[0], 2000)!;
    expect(s.x).toBeCloseTo(460 + 4 + 6);
  });
  it('the piano: the staff the note sits on', () => {
    expect(guideSpot(mv, page(), box, 1, 'P', mv.notes[3], 2000)!.y).toBe(193); // the do of the right hand
    expect(guideSpot(mv, page(), box, 1, 'P', mv.notes[2], 2000)!.y).toBe(293); // the do of the left hand
  });
  it('above every note of the part that sits on that staff at that instant: a chord is shown whole', () => {
    // the left hand's do, with the si above it, just over the same staff
    const both = { ...mv, notes: [...mv.notes, note('P', 2000, 59, 'si')] };
    expect(guideSpot(both, page(), box, 1, 'P', both.notes[2], 2000)!.y).toBe(295 - 10 - 7);
    expect(guideSpot(both, page(), box, 1, 'P', both.notes[3], 2000)!.y).toBe(193); // the right hand's do: nothing above it
    // a note held over the barline is printed again there; one that started earlier in the measure is not above a later note
    const held = { ...mv, notes: [...mv.notes, { ...note('P', 1000, 59, 'si'), d: 2500 }] };
    expect(guideSpot(held, page(), box, 1, 'P', held.notes[2], 2000)!.y).toBe(278);
    const later = note('P', 3000, 48, 'do');
    expect(guideSpot({ ...held, notes: [...held.notes, later] }, page(), box, 1, 'P', later, 3000)!.y).toBe(293);
    // a note that sits as well on the staff above (the middle do, between the two) is not counted
    // here: the pack does not say which hand has it, the page's picture does (ui/arrowRoom.ts)
    const middle = { ...mv, notes: [...mv.notes, note('P', 2000, 60, 'do')] };
    expect(guideSpot(middle, page(), box, 1, 'P', middle.notes[2], 2000)!.y).toBe(293);
  });
  it('nothing where the staves of the system are not known, or the part or measure is not there', () => {
    expect(guideSpot(mv, page(false), box, 1, 'S', la, la.t)).toBeNull();
    expect(guideSpot(mv, page(), box, 1, 'X', la, la.t)).toBeNull();
    expect(guideSpot(mv, page(), box, 7, 'S', la, la.t)).toBeNull();
    expect(guideSpot(mv, page(), { ...box, sys: 3 }, 1, 'S', la, la.t)).toBeNull();
    expect(guideSpot(mv, { ...page(), systems: [{ top: 100, bottom: 340, staves: staves.slice(0, 2) }] }, box, 1, 'P', mv.notes[2], 2000)).toBeNull();
  });
});
