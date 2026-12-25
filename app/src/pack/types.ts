// Song pack contract (produced by pipeline/build_pack.py). Times are ms at 100 % tempo.
// The pack carries only what the app reads: lyrics, staves, layers, chords and fermatas are in the
// MEI, which the app renders. Packs written before 10/2026 also carry note fields `staff, layer, q,
// dq, syl, fermata, chord` and movement fields `phrases` and an older `tempos` (v1 leftovers, without
// `m`): still accepted (packs already imported into IndexedDB keep them), simply ignored.

export const PACK_MAJOR = 1;
/** What this app knows to do with a work beyond reading it. A pack says the level it needs (`app`,
 *  absent: 1), and packs/index.json lists the online works by level (library.ts): an app never
 *  receives a work it would mishandle. 2 = a movement cut in two (`Movement.head`): the recording
 *  a device kept is brought to its new place (audio/take.ts, rebase). */
export const APP_LEVEL = 2;

export interface PackNote {
  sp?: string; // French spelled name: 'do', 'fas' (fa sharp), 'sib' (si flat)
  id: string;
  ids?: string[]; // every MEI note drawn that is this sound: a tied chain, the strokes of a tremolo played slower
  moved?: true; // played before the place where its head is drawn (a tremolo at half its written rate)
  /** Where the section divides (two voices on its staff, or a chord): 1 = sung by its upper half
   *  (« Soprano 1 »), 2 = by its lower half. Absent: sung by the whole section. */
  div?: 1 | 2;
  part: string;
  m: number; // measure index
  t: number;
  d: number;
  midi: number;
}

export interface Measure {
  id: string;
  n: string; // printed number, as written in the MEI (a string: '12', or e.g. '12a' if ever)
  t: number;
  q: number; // position in quarter notes (metronome)
  mark: string | null;
  tonic: number; // pitch class of the key's tonic (relative minor when `minor`)
  minor: boolean;
  fifths?: number; // key signature: sharps (> 0) or flats (< 0); packs before 11/2026 lack it
  ts: [number, number];
}

/** A clef from measure index `m` on (0 = the start); `octave` -1 = sounds an octave lower (tenor). */
export interface Clef {
  m: number;
  sign: 'G' | 'F' | 'C' | 'percussion';
  line: number;
  octave?: number;
}

/** A tempo from measure index `m` (time `t`, ms): `bpm` in quarter notes per minute (what is
 *  played at 100 %), `beat` the printed metronome unit in quarters when it is not the quarter,
 *  `text` the tempo word (Allegro…). */
export interface Tempo {
  t: number;
  m: number;
  bpm: number;
  beat?: number;
  text?: string;
}

export interface Part {
  id: string;
  name: string;
  sourceName: string;
  kind: 'voice' | 'accomp';
  staves: number[];
  range?: [number, number] | null;
}

export interface LyricLine {
  n: number;
  id: string;
  label: string;
  lang?: string | null;
}

export interface Movement {
  id: string;
  title: string;
  mei: string;
  parts: Part[];
  lyricLines: LyricLine[];
  measures: Measure[];
  notes: PackNote[];
  durationMs: number;
  clefs?: Record<string, Clef[]>; // by score staff number ('1'…'6')
  tempos?: Tempo[];
  /** the key's name from measure index `m` on, when known (work.yaml); null = not known there */
  keys?: { m: number; name: string | null }[];
  /** The beginning of this movement is a movement of its own, `id` (the piano's introduction,
   *  which a rehearsal starts after): it lasts `ms` at the written tempo, and was part of this
   *  movement in earlier editions of the work. A recording made then starts `ms` too late for
   *  this movement's time: see audio/take.ts, rebase. */
  head?: { id: string; ms: number };
}

export interface PageMeasure {
  mv: string; // movement id
  n: number; // printed measure number
  sys: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** First measure of a system: where its music starts, after the clef and the signatures
   *  (the playhead starts there instead of x0; tools/page_starts.py). */
  xn?: number;
  /** A system with `printed` (a voice printed on two staves): part id -> the printed staves
   *  (1-based, into `printed`) whose notes that part sings in this measure; a part resting
   *  there: those of its next entry (no tool of this repository writes it yet). */
  reads?: Record<string, number[]>;
}

export interface Page {
  page: number; // printed page number
  img: string; // path inside the pack
  w: number;
  h: number;
  /** staves: top / bottom line of each score staff in this system (index i = score staff i + 1),
   *  only when every staff could be found (tools/page_staves.py). printed: instead, where a voice
   *  is printed on two staves (Berlioz, the Bateleurs: two choirs; 18/12/2026), every printed
   *  staff, top to bottom; what each part reads is said per measure (PageMeasure.reads). */
  systems: {
    top: number;
    bottom: number;
    staves?: { top: number; bottom: number }[];
    printed?: { top: number; bottom: number }[];
  }[];
  measures: PageMeasure[];
}

export interface Pack {
  version: number;
  id: string;
  title: string;
  composer: string;
  notice?: string;
  defaultPart?: string | null;
  /** the movement the work is opened at, when it is not the first (see startMovement) */
  defaultMovement?: string;
  /** the level of app this pack needs (APP_LEVEL); absent: 1 */
  app?: number;
  movements: Movement[];
  pages?: Page[];
  fiche?: string; // the work's information sheet (Markdown file in the pack)
}

/** The movement a work is opened at: the one asked for (left last time) if the work has it, else
 *  the one the work names (`defaultMovement`: where the choir comes in, after an introduction
 *  shown as a movement of its own), else its first. */
export function startMovement(pack: Pick<Pack, 'movements' | 'defaultMovement'>, wanted?: string | null): string | undefined {
  const has = (id?: string | null): id is string => !!id && pack.movements.some((m) => m.id === id);
  return has(wanted) ? wanted : has(pack.defaultMovement) ? pack.defaultMovement : pack.movements[0]?.id;
}

/** A pack plus a way to fetch its files (built-in: URL; imported: IndexedDB). */
export interface LoadedPack {
  pack: Pack;
  source: 'builtin' | 'imported';
  getFile(name: string): Promise<string>;
  url(name: string): string; // for images

}
