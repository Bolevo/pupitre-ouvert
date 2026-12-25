import { describe, expect, it } from 'vitest';
import { guidesFor, guidesOf, octaveWords } from '../src/score/guides';
import type { Movement, PackNote, Part } from '../src/pack/types';

// Measures of 4/4 lasting 2 s: a beat is 500 ms, half a beat 250 ms.
const BAR = 2000;
const PARTS: Part[] = [
  { id: 'S', name: 'Soprano', sourceName: 'S', kind: 'voice', staves: [1] },
  { id: 'A', name: 'Alto', sourceName: 'A', kind: 'voice', staves: [2] },
  { id: 'T', name: 'Ténor', sourceName: 'T', kind: 'voice', staves: [3] },
  { id: 'P', name: 'Piano', sourceName: 'P', kind: 'accomp', staves: [5, 6] },
];
type N = [part: string, t: number, d: number, midi: number];
function mv(notes: N[], bars = 8, ts: [number, number] = [4, 4], bar = BAR): Movement {
  const quarters = (ts[0] * 4) / ts[1];
  return {
    id: 'm',
    title: 'm',
    mei: 'm.mei',
    parts: PARTS,
    lyricLines: [],
    measures: Array.from({ length: bars }, (_, i) => ({ id: `b${i + 1}`, n: String(i + 1), t: i * bar, q: i * quarters, mark: null, tonic: 0, minor: false, ts })),
    notes: notes.map(([part, t, d, midi], k): PackNote => ({ id: `${part}${k}`, part, m: Math.floor(t / bar), t, d, midi })),
    durationMs: bars * bar,
  };
}
const brief = (m: Movement, part = 'T') => guidesFor(m, part).map((g) => ({ at: g.entry.t, from: g.from, t: g.t, d: g.d, midi: g.midi, octaves: g.octaves }));

describe('guide notes: which entries get one', () => {
  it('after a whole measure of silence, not after less', () => {
    const cue: N = ['S', 1000, 1500, 74]; // a ré, before both entries below
    expect(brief(mv([['T', 0, 500, 57], ['T', 2000, 500, 62], cue]))).toEqual([]); // three beats of rest
    expect(brief(mv([['T', 0, 500, 57], ['T', 2500, 500, 62], cue]))).toEqual([{ at: 2500, from: 'S', t: 1000, d: 500, midi: 74, octaves: 1 }]);
  });
  it('the first notes of the movement: a guide after rests, none at the very start', () => {
    expect(brief(mv([['T', 0, 500, 62], ['S', 0, 500, 74]]))).toEqual([]);
    expect(brief(mv([['T', 4000, 500, 62], ['S', 2000, 2000, 74]]))).toEqual([{ at: 4000, from: 'S', t: 2000, d: 500, midi: 74, octaves: 1 }]);
  });
  it('coming in on the very note I left: only after three whole measures', () => {
    const la = (back: number): N[] => [['T', 0, 2000, 57], ['T', back, 500, 57], ['S', back - 2000, 2000, 69]];
    expect(brief(mv(la(6000)))).toEqual([]); // two measures of rest
    expect(brief(mv(la(8000)))).toEqual([{ at: 8000, from: 'S', t: 6000, d: 500, midi: 69, octaves: 1 }]);
  });
  it('… the very last note only: a la sung two notes earlier does not count', () => {
    const m = mv([['T', 0, 1000, 57], ['T', 1000, 1000, 52], ['T', 4000, 500, 57], ['S', 2500, 1500, 69]]);
    expect(brief(m)).toEqual([{ at: 4000, from: 'S', t: 2500, d: 500, midi: 69, octaves: 1 }]);
  });
  it('… and the same name an octave away is another note', () => {
    const m = mv([['T', 0, 2000, 45], ['T', 4000, 500, 57], ['S', 2500, 1500, 69]]);
    expect(brief(m).length).toBe(1);
  });
  it('nothing where no note of that name is heard before the entry', () => {
    expect(brief(mv([['T', 0, 500, 57], ['T', 4000, 500, 62], ['S', 2000, 2000, 72]]))).toEqual([]);
  });
  it('two notes sung together at an entry: one guide, for the upper one', () => {
    const m = mv([['T', 4000, 500, 55], ['T', 4000, 500, 59], ['S', 2000, 2000, 71], ['A', 2000, 2000, 67]]);
    expect(brief(m)).toEqual([{ at: 4000, from: 'S', t: 2000, d: 500, midi: 71, octaves: 1 }]);
  });
  it('only for a voice of the movement', () => {
    const m = mv([['T', 0, 500, 57], ['T', 4000, 500, 62], ['S', 2000, 2000, 74], ['P', 4000, 500, 62], ['P', 0, 500, 50]]);
    expect(guidesFor(m, 'P')).toEqual([]);
    expect(guidesFor(m, 'X')).toEqual([]);
    expect(guidesFor({ ...m, measures: [] }, 'T')).toEqual([]);
  });
});

describe('guide notes: when they are heard', () => {
  const me: N[] = [['T', 0, 500, 57], ['T', 4000, 500, 62]]; // I come in on a ré at measure 3
  it('from the start of the real note, for one beat at most', () => {
    expect(brief(mv([...me, ['S', 2500, 1500, 74]]))).toEqual([{ at: 4000, from: 'S', t: 2500, d: 500, midi: 74, octaves: 1 }]);
    expect(brief(mv([...me, ['S', 2500, 300, 74]]))).toEqual([{ at: 4000, from: 'S', t: 2500, d: 300, midi: 74, octaves: 1 }]); // a shorter note: as long as it
  });
  it('for half a beat at least: a passing note is no cue', () => {
    expect(brief(mv([...me, ['S', 2500, 240, 74]]))).toEqual([]);
    expect(brief(mv([...me, ['S', 2500, 249, 74]])).length).toBe(1); // (the pack's times are rounded)
  });
  it('never in the half beat before I come in', () => {
    // it starts a beat before me: heard half a beat, then half a beat of silence
    expect(brief(mv([...me, ['S', 3500, 2000, 74]]))).toEqual([{ at: 4000, from: 'S', t: 3500, d: 250, midi: 74, octaves: 1 }]);
    expect(brief(mv([...me, ['S', 3400, 2000, 74]]))).toEqual([{ at: 4000, from: 'S', t: 3400, d: 350, midi: 74, octaves: 1 }]);
    // it starts later (half a beat before me, or a little more): not used
    expect(brief(mv([...me, ['S', 3600, 2000, 74]]))).toEqual([]);
    expect(brief(mv([...me, ['S', 3750, 250, 74]]))).toEqual([]);
  });
  it('never in the half beat after my last note: a note that starts as I stop is heard from there on', () => {
    const m = mv([['T', 0, 5000, 60], ['T', 7000, 500, 55], ['A', 5000, 1500, 67]]);
    expect(brief(m)).toEqual([{ at: 7000, from: 'A', t: 5250, d: 500, midi: 67, octaves: 1 }]);
    // … if half a beat of it is left
    expect(brief(mv([['T', 0, 5000, 60], ['T', 7000, 500, 55], ['A', 5000, 400, 67]]))).toEqual([]);
  });
  it('from the start of the measure before my entry', () => {
    const far: N[] = [['T', 0, 500, 57], ['T', 8000, 500, 62]]; // I come in at measure 5
    expect(brief(mv([...far, ['S', 2000, 1000, 74], ['A', 5000, 1000, 62]]))).toEqual([]); // heard in measures 2 and 3 only
    // a note that started earlier counts from that barline on
    expect(brief(mv([...far, ['A', 5500, 1000, 62]]))).toEqual([{ at: 8000, from: 'A', t: 6000, d: 500, midi: 62, octaves: 0 }]);
  });
  it('a beat is the one the metronome beats: a dotted quarter in 6/8, a half note in 4/2', () => {
    // 6/8, a measure of 1.8 s: a beat is 900 ms
    const six = mv([['T', 0, 300, 57], ['T', 3600, 300, 62], ['S', 2000, 1500, 74]], 4, [6, 8], 1800);
    expect(brief(six)).toEqual([{ at: 3600, from: 'S', t: 2000, d: 900, midi: 74, octaves: 1 }]);
    // 4/2, a measure of 4 s: a beat is 1 s; a note that starts a quarter (half a beat) before me is too late
    const breve = (t: number) => brief(mv([['T', 0, 500, 57], ['T', 8000, 500, 62], ['S', t, 3000, 74]], 4, [4, 2], 4000));
    expect(breve(5000)).toEqual([{ at: 8000, from: 'S', t: 5000, d: 1000, midi: 74, octaves: 1 }]);
    expect(breve(7500)).toEqual([]);
  });
});

describe('guide notes: which note is chosen', () => {
  const me: N[] = [['T', 0, 500, 57], ['T', 4000, 500, 55]]; // I come in on a sol
  it('a voice rather than the accompaniment, even an octave away', () => {
    const m = mv([...me, ['P', 2000, 2000, 55], ['A', 2000, 2000, 67]]);
    expect(brief(m)[0]).toMatchObject({ from: 'A', midi: 67, octaves: 1 });
  });
  it('in the accompaniment, the top of what it sounds rather than a middle note', () => {
    // a chord held under a sol heard on top for a beat: the top one, though the middle one lasts
    const m = mv([...me, ['P', 2000, 2000, 36], ['P', 2000, 2000, 43], ['P', 2000, 2000, 52], ['P', 2000, 500, 67]]);
    expect(brief(m)[0]).toMatchObject({ from: 'P', midi: 67, t: 2000, d: 500, octaves: 1 });
  });
  it('the bass of the accompaniment rather than a middle note', () => {
    const m = mv([...me, ['P', 2000, 2000, 31], ['P', 2000, 2000, 43], ['P', 2000, 2000, 59]]);
    expect(brief(m)[0]).toMatchObject({ from: 'P', midi: 31, octaves: -2 });
  });
  it('the one still sounding when I come in rather than one that stopped two beats before', () => {
    const m = mv([...me, ['S', 2000, 1000, 67], ['A', 3000, 1000, 67]]);
    expect(brief(m)[0]).toMatchObject({ from: 'A', t: 3000, d: 500 });
  });
  it('a tremolo is no cue: its strokes are too short', () => {
    const strokes: N[] = [2000, 2250, 2500, 2750, 3000, 3250, 3500].map((t) => ['P', t, 125, 43]);
    expect(brief(mv([...me, ...strokes]))).toEqual([]);
    // … a note held under it is one
    expect(brief(mv([...me, ...strokes, ['P', 2000, 2000, 31]]))[0]).toMatchObject({ from: 'P', midi: 31, t: 2000, d: 500 });
  });
  it('a bass struck on every half beat: its last stroke that leaves me half a beat', () => {
    const m = mv([...me, ['P', 2500, 250, 43], ['P', 3000, 250, 43], ['P', 3500, 250, 43], ['P', 3750, 250, 43]]);
    const [g] = guidesFor(m, 'T');
    expect([g.t, g.d, g.midi, g.octaves]).toEqual([3500, 250, 43, -1]);
    expect(g.note).toBe(m.notes[4]); // a real note of the score, not a made-up one
    expect(g.entry).toBe(m.notes[1]);
  });
  it('two as good as each other: the part printed higher; the same choice whatever the order of the notes in the pack', () => {
    const notes: N[] = [...me, ['A', 2000, 2000, 67], ['S', 2000, 2000, 67], ['P', 2000, 2000, 55]];
    const a = brief(mv(notes));
    expect(a[0]).toMatchObject({ from: 'S' });
    expect(brief(mv([...notes].reverse()))).toEqual(a);
    // … but first the one heard nearest to my entry, then the one heard longer
    expect(brief(mv([...me, ['S', 2000, 1100, 67], ['A', 2400, 1000, 67]]))[0]).toMatchObject({ from: 'A' });
    expect(brief(mv([...me, ['S', 3000, 300, 67], ['A', 2800, 500, 67]]))[0]).toMatchObject({ from: 'A', d: 500 });
  });
});

describe('guide notes: the list', () => {
  it('leaves the movement as it is, and is worked out once', () => {
    const m = mv([['T', 0, 500, 57], ['T', 4000, 500, 62], ['S', 2000, 2000, 74]]);
    const before = JSON.stringify(m);
    const g = guidesOf(m, 'T');
    expect(g.length).toBe(1);
    expect(guidesOf(m, 'T')).toBe(g);
    expect(guidesOf(m, 'S')).not.toBe(g);
    expect(JSON.stringify(m)).toBe(before);
  });
  it('says how far the real note is from the one drawn', () => {
    expect(octaveWords(0)).toBe('');
    expect(octaveWords(1)).toBe('+1 octave');
    expect(octaveWords(-1)).toBe('−1 octave');
    expect(octaveWords(-2)).toBe('−2 octaves');
    expect(octaveWords(3)).toBe('+3 octaves');
  });
});

describe('guide notes: a divided section', () => {
  it('the entries of my half: the other half singing before me is not my entry', () => {
    // sopranos: the first half comes in at 4000, the second at 6000 (S1 holds a mi, S2 a do)
    const m = mv([['S', 4000, 4000, 76], ['S', 6000, 2000, 72], ['T', 2000, 2000, 64], ['T', 4500, 1000, 60]]);
    m.notes[0].div = 1;
    m.notes[1].div = 2;
    const of = (half: 1 | 2 | null) => guidesFor(m, 'S', half).map((g) => [g.entry.t, g.note.part, g.midi]);
    expect(of(1)).toEqual([[4000, 'T', 64]]);
    expect(of(2)).toEqual([[6000, 'T', 60]]);
    expect(of(null)).toEqual([[4000, 'T', 64]]); // the whole section: one entry
    expect(guidesOf(m, 'S', 2)).not.toBe(guidesOf(m, 'S', 1)); // worked out for each half
  });
});
