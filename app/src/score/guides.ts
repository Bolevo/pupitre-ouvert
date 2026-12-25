// « Repères d'entrée » (asked on 2026-11-28, refined on 2026-11-29 after the first try on a
// phone): after a real rest, the note a voice comes in on is usually heard a moment earlier in
// another voice or in the accompaniment. The guide notes of a voice are those notes: one per entry
// at most, the real note, at its real octave, from where it is really heard, for a beat at most:
// a cue for the pitch, not a note to sing along. They are worked out here from the notes of the
// pack: a list of its own (mostly silence), never written into the score, so it cannot disagree
// with it.
//
// Who uses the list: the engine plays it through the followed voice's channel (audio/engine.ts,
// setGuides), the line of my voice draws each one as a small note where my entry will be
// (ui/laneGuides.ts), the printed page points at the real note (score/guideSpot.ts).
import { beatQuarters } from '../audio/metronome';
import type { Movement, PackNote } from '../pack/types';

export interface Guide {
  /** my note that it prepares: the first after the rest */
  entry: PackNote;
  /** the real note, in another part */
  note: PackNote;
  /** the part that has it */
  from: string;
  /** when it is heard as a guide, inside my rest (ms in the movement), and for how long */
  t: number;
  d: number;
  /** its real pitch: what is played */
  midi: number;
  /** how many octaves the real note is above (+) or below (−) my entry, where it is drawn */
  octaves: number;
}

/** A rest counts from a whole measure of silence on (as « Entrée mesure N » does). */
const REST = 0.95;
/** Coming in on the very note I left: a guide only after three whole measures of silence. */
const SAME_NOTE_MEASURES = 3;
/** A guide is heard for one beat at most… */
const LONGEST = 1;
/** …and for half a beat at least: a tremolo's stroke or a passing note is no cue. */
const SHORTEST = 0.5;
/** Nothing of a guide in the half beat after my last note, nor in the half beat before I come in
 *  (beats): what my voice plays there would be taken for a note of mine. */
const CLEAR = 0.5;
/** The pack's times are whole milliseconds: a triplet's third is 333 or 334. */
const TOL_MS = 2;
/** No note of an accompaniment is held longer than this (ms): how far back its chords are read. */
const HELD_MS = 30_000;

type Kind = 'voice' | 'top' | 'bass' | 'middle';
/** Who has the note: a voice is heard best; in the accompaniment, the top, then the bass. */
const WHO: Record<Kind, number> = { voice: 1, top: 0.7, bass: 0.6, middle: 0.3 };

/** The guide notes of `part` in the movement, in the order of its entries. Nothing for an
 *  accompaniment, for a part that is not in the movement, or where no note of the same name is
 *  heard before an entry.
 *
 *  The rule, for each entry (my first note after a whole measure of silence; not the very note I
 *  left, unless the silence lasts three measures):
 *  - my quiet window: from the start of the measure before my entry, and half a beat after my
 *    last note at the earliest, to half a beat before I come in;
 *  - a cue: a note of another part with the name of my entry (any octave), heard in that window
 *    from its start — from the window's opening if it started before — for a beat at most, and
 *    for half a beat at least;
 *  - of several, the one best heard: a voice, else the top of the accompaniment, else its bass,
 *    else a middle note; then the one that sounds nearest to my entry; then my own octave. */
export function guidesFor(mv: Movement, part: string, half: 1 | 2 | null = null): Guide[] {
  const me = mv.parts.find((p) => p.id === part);
  if (!me || me.kind !== 'voice' || !mv.measures.length) return [];
  const ms = mv.measures;
  const lengthOf = (i: number) => (ms[i + 1]?.t ?? mv.durationMs) - ms[i].t;
  /** A beat of measure i (ms): the one the metronome beats (a half note in 4/2, a dotted quarter in 6/8). */
  const beatOf = (i: number) => {
    const full = (ms[i].ts[0] * 4) / (ms[i].ts[1] || 4);
    const quarters = ms[i + 1] && ms[i + 1].q > ms[i].q ? ms[i + 1].q - ms[i].q : full; // (a pickup is shorter)
    return (lengthOf(i) / (quarters || 4)) * beatQuarters(ms[i].ts);
  };
  const measureAt = (t: number) => {
    let lo = 0;
    let hi = ms.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ms[mid].t <= t) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const order = new Map(mv.parts.map((p, k) => [p.id, k]));
  const accomp = new Set(mv.parts.filter((p) => p.kind !== 'voice').map((p) => p.id));
  const mine: PackNote[] = [];
  const others: PackNote[] = [];
  const byPart = new Map<string, PackNote[]>(); // the accompaniment's notes, by time: for its chords
  for (const n of mv.notes) {
    if (n.part === part) {
      // a divided section: my half's notes (the other half's are not my entries, nor my cues)
      if (!half || !n.div || n.div === half) mine.push(n);
    } else {
      others.push(n);
      if (accomp.has(n.part)) {
        let l = byPart.get(n.part);
        if (!l) byPart.set(n.part, (l = []));
        l.push(n);
      }
    }
  }
  const byT = (a: PackNote, b: PackNote) => a.t - b.t || b.midi - a.midi;
  mine.sort(byT);
  others.sort(byT);
  for (const l of byPart.values()) l.sort(byT);

  /** Where a note of the accompaniment sits in what its part sounds when it starts. */
  const kindOf = (n: PackNote): Kind => {
    if (!accomp.has(n.part)) return 'voice';
    let top = n.midi;
    let bottom = n.midi;
    const l = byPart.get(n.part)!;
    // (what still sounds then started in the last few measures: no need to look further back)
    let lo = 0;
    let hi = l.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (l[mid].t < n.t - HELD_MS) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < l.length; i++) {
      const x = l[i];
      if (x.t > n.t) break;
      if (x.t + x.d <= n.t) continue;
      if (x.midi > top) top = x.midi;
      if (x.midi < bottom) bottom = x.midi;
    }
    return n.midi === top ? 'top' : n.midi === bottom ? 'bass' : 'middle';
  };

  const out: Guide[] = [];
  let end = 0; // where what I last sang ends
  let left: PackNote[] = []; // the note(s) I left on
  for (let k = 0; k < mine.length; k++) {
    const e = mine[k];
    const gap = e.t - end;
    const whole = lengthOf(measureAt(Math.min(end, mv.durationMs - 1)));
    // (one entry per instant: of two notes sung together, the upper one, first in the order)
    if (e.t > 0 && gap >= whole * REST && !(k > 0 && mine[k - 1].t === e.t)) {
      const same = left.some((x) => x.midi === e.midi);
      if (!(same && gap < whole * SAME_NOTE_MEASURES * REST)) {
        const g = guideOf(e, left.length ? end : null);
        if (g) out.push(g);
      }
    }
    const till = e.t + e.d;
    if (till > end + 1) {
      end = till;
      left = [e];
    } else if (till > end - 1) left.push(e);
  }
  return out;

  /** The guide of my entry `e`; `sungUntil`: where my last note ends (null: I have not sung yet). */
  function guideOf(e: PackNote, sungUntil: number | null): Guide | null {
    const m = Math.max(0, Math.min(ms.length - 1, e.m));
    const t = e.t;
    const beat = beatOf(m);
    if (!(beat > 0)) return null;
    const opens = Math.max(ms[Math.max(0, m - 1)].t, sungUntil === null ? 0 : sungUntil + beat * CLEAR);
    const closes = t - beat * CLEAR;
    let best: { n: PackNote; a: number; b: number; score: number; till: number } | null = null;
    for (const n of others) {
      if (n.t >= closes) break;
      if (n.t + n.d <= opens || (((n.midi - e.midi) % 12) + 12) % 12 !== 0) continue;
      const a = Math.max(n.t, opens);
      const b = Math.min(n.t + n.d, a + beat * LONGEST, closes);
      if (b - a < beat * SHORTEST - TOL_MS) continue;
      const till = Math.min(n.t + n.d, t); // the real note goes on, up to my entry at most
      const since = (t - till) / beat; // how long it has been silent when I come in
      let score = WHO[kindOf(n)];
      score *= since <= 0.05 ? 1 : since <= 1.01 ? 0.9 : since <= 2.01 ? 0.75 : since <= 4.01 ? 0.6 : 0.45;
      if (n.midi !== e.midi) score *= 0.9;
      if (!best || better(score, till, a, b, n, best)) best = { n, a, b, score, till };
    }
    if (!best) return null;
    const { n, a, b } = best;
    return { entry: e, note: n, from: n.part, t: a, d: b - a, midi: n.midi, octaves: Math.round((n.midi - e.midi) / 12) };
  }

  /** Of two cues as good as each other: the one whose note sounds nearest to my entry, then the
   *  one heard longer, then the part printed higher in the score, then the lower note (a fixed
   *  order: the same list whatever the order of the notes in the pack). */
  function better(score: number, till: number, a: number, b: number, n: PackNote, o: { n: PackNote; a: number; b: number; score: number; till: number }): boolean {
    if (Math.abs(score - o.score) > 1e-9) return score > o.score;
    if (till !== o.till) return till > o.till;
    if (b - a !== o.b - o.a) return b - a > o.b - o.a;
    const p = (order.get(n.part) ?? 0) - (order.get(o.n.part) ?? 0);
    if (p) return p < 0;
    if (n.midi !== o.n.midi) return n.midi < o.n.midi;
    return n.id < o.n.id;
  }
}

const cache = new WeakMap<Movement, Map<string, Guide[]>>();
/** guidesFor, worked out once for each movement, part and half. */
export function guidesOf(mv: Movement, part: string, half: 1 | 2 | null = null): Guide[] {
  let m = cache.get(mv);
  if (!m) cache.set(mv, (m = new Map()));
  const key = half ? `${part}|${half}` : part;
  let g = m.get(key);
  if (!g) m.set(key, (g = guidesFor(mv, part, half)));
  return g;
}

/** « +1 octave », « −2 octaves »; nothing when the real note is where it is drawn. */
export function octaveWords(octaves: number): string {
  if (!octaves) return '';
  const n = Math.abs(octaves);
  return `${octaves > 0 ? '+' : '−'}${n} octave${n > 1 ? 's' : ''}`;
}
