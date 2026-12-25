// Application state: one screen, a few signals.
import { batch, computed, effect, signal, untracked } from '@preact/signals';
import { Engine, type ChannelState } from './audio/engine';
import { OTHER_HALF } from './audio/plan';
import type { InstId } from './audio/instruments';
import { clicksFor, type MetroSub } from './audio/metronome';
import { exportWorkZip, hiddenWorks, importWorkZip, loadLibrary, loadWork, removeWork, shownWorks, withWork, type LibraryWork } from './pack/library';
import { startMovement, type LoadedPack, type Movement, type Part } from './pack/types';
import { measureIndexAt } from './ui/timing';
import { canHover, lowScreen, onHoverChange, onLayoutChange, onLowScreenChange, phoneLayout } from './ui/media';
import { RATE_MAX, RATE_MIN } from './score/info';
import { guidesOf, type Guide } from './score/guides';
import { cacheEarlySamples } from './offline';
import { NS } from './site';
import { saveBlob } from './util/download';
import { isLang, lang, partLabel, tt, type Lang } from './i18n';

export const BASE = import.meta.env.BASE_URL;

/** One track of the mixer (persisted per part id: S, A, T, B, P…): the engine's channel settings
 *  (volume, mute, solo, Soutien) and the instrument. */
export interface Track extends ChannelState {
  inst: InstId;
}

interface Prefs {
  work: string | null;
  mv: string | null;
  part: string; // the followed voice (shown in the lane below the pages)
  // the half followed in each section a work divides (« Soprano 2 »: { S: 2 }); unset: the upper
  halves?: Record<string, Half>;
  tracks: Record<string, Track>;
  rate: number;
  laneSize: number; // 0 small, 1 medium, 2 large
  lyrics: string; // lyric line shown in the line: 'auto', a line id ('ru', 'tr'…) or 'all'
  sound?: number; // version of the sound defaults already applied
  endMode?: EndMode; // at the end of a movement: stop, play it again, or go on to the next
  metro?: boolean; // metronome on
  metroSub?: MetroSub; // what it clicks (default: the beats of the time signature)
  // « Enregistrer ma voix » (off by default: no microphone, no panel)
  recOn?: boolean;
  takeOn?: boolean; // the recorded voice is heard (default on)
  takeVol?: number; // its volume, 0..1
  recDevice?: string; // the chosen microphone's deviceId ('' = automatic)
  recOffset?: number; // manual offset of the recorded voice (ms, + = later), this device
  // wide screens (styles.css): the track list unfolded above the controls (unset: see tracksOpen)
  tracksPanel?: boolean;
  volume?: number; // computers: the general volume's slider, 0..1 (the gain is its square)
  sideView?: SideView; // a screen lying down: what is shown between the bars (unset: see sideView)
  firstShown?: string; // the work shown at the arrival that this device has already been shown (FIRST_WORK)
  hidden?: string[]; // the examples hidden on this device (« Mes partitions »): ids of built-in works
  lang?: Lang; // the language of the app (unset: French)
  // « Repères d'entrée » (off by default): the note of my next entry, where another part has it
  guides?: boolean;
}
export type EndMode = 'stop' | 'loop' | 'next';
export type SideView = 'line' | 'page' | 'both';
const SIDE_VIEWS: readonly unknown[] = ['line', 'page', 'both'];
const DEFAULTS: Prefs = { work: null, mv: null, part: 'T', tracks: {}, rate: 1, laneSize: 1, lyrics: 'auto' };

/** Saved preferences (any version, possibly damaged) brought to the current shape. */
export function migratePrefs(raw: unknown): Prefs {
  const p: Prefs = { ...DEFAULTS, ...(raw && typeof raw === 'object' ? (raw as Partial<Prefs>) : {}) };
  if (typeof p.tracks !== 'object' || !p.tracks) p.tracks = {};
  p.rate = Math.max(RATE_MIN, Math.min(RATE_MAX, Number(p.rate) || 1)); // the speed control's bounds
  if (p.halves !== undefined) {
    const ok = p.halves && typeof p.halves === 'object' ? Object.entries(p.halves).filter(([, h]) => h === 1 || h === 2) : [];
    p.halves = ok.length ? Object.fromEntries(ok) : undefined;
  }
  p.laneSize = Math.max(0, Math.min(2, Number.isFinite(Number(p.laneSize)) ? Number(p.laneSize) : DEFAULTS.laneSize));
  // new sounds (10/2026): voices left on the old default "oohs" move to the new default choir
  if ((p.sound ?? 1) < 2) {
    for (const t of Object.values(p.tracks)) if ((t.inst as string) === 'oohs') t.inst = 'aahs';
    p.sound = 2;
  }
  // new balance (11/2026): volumes left at the old defaults (choir 0.75, piano 0.7) take the new ones
  if ((p.sound ?? 1) < 3) {
    for (const t of Object.values(p.tracks)) {
      if (t.inst === 'piano' && t.vol === 0.7) t.vol = VOL_ACCOMP;
      else if (t.inst !== 'clarinet' && t.inst !== 'piano' && t.vol === 0.75) t.vol = VOL_VOICE;
    }
    p.sound = 3;
  }
  // instruments removed (11/2026): voice "ou" → choir "ah"; flute and soft voice → clarinet
  if ((p.sound ?? 1) < 4) {
    for (const t of Object.values(p.tracks)) {
      const was = t.inst as string;
      if (was === 'oohs') t.inst = 'aahs';
      else if (was === 'flute' || was === 'synth') t.inst = 'clarinet';
    }
    p.sound = 4;
  }
  delete (p as Partial<Prefs> & { reverb?: unknown }).reverb; // the room acoustics were removed (10/2026)
  if (p.recOffset !== undefined) p.recOffset = clampOffset(p.recOffset);
  if (p.takeVol !== undefined) p.takeVol = Math.max(0, Math.min(1, Number.isFinite(Number(p.takeVol)) ? Number(p.takeVol) : 0.9));
  if (p.recDevice !== undefined && typeof p.recDevice !== 'string') delete p.recDevice;
  delete (p as Partial<Prefs> & { pitchOn?: unknown }).pitchOn; // « Justesse » was removed (11/2026)
  if (p.tracksPanel !== undefined && typeof p.tracksPanel !== 'boolean') delete p.tracksPanel;
  if (p.volume !== undefined) p.volume = Number.isFinite(Number(p.volume)) ? Math.max(0, Math.min(1, Number(p.volume))) : 1;
  if (p.sideView !== undefined && !SIDE_VIEWS.includes(p.sideView)) delete p.sideView;
  if (p.lang !== undefined && !isLang(p.lang)) delete p.lang;
  if (p.hidden !== undefined) {
    p.hidden = Array.isArray(p.hidden) ? [...new Set(p.hidden.filter((id) => typeof id === 'string'))] : [];
    if (!p.hidden.length) delete p.hidden;
  }
  if (p.guides !== undefined && typeof p.guides !== 'boolean') delete p.guides;
  return p;
}
/** The recorded voice's manual offset: −800…+800 ms, by 10 ms (a Bluetooth headset's latency
 *  is not always reported, and can reach several hundred ms). */
export const OFFSET_MAX = 800;
export function clampOffset(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(-OFFSET_MAX, Math.min(OFFSET_MAX, Math.round(n / 10) * 10)) : 0;
}
function readPrefs(): Prefs {
  try {
    return migratePrefs(JSON.parse(localStorage.getItem(NS) ?? '{}'));
  } catch {
    return { ...DEFAULTS };
  }
}
export const prefs = signal<Prefs>(readPrefs());
export function setPrefs(p: Partial<Prefs>) {
  prefs.value = { ...prefs.value, ...p };
  schedulePersist();
}

/** The language of the app: French unless English was chosen (Réglages › Langue), or asked for by
 *  the address (`?lang=en`, as the English pages of the site open the app; kept from then on). */
function startLang(): Lang {
  let asked: string | null = null;
  try {
    const url = new URL(location.href);
    asked = url.searchParams.get('lang');
    if (asked !== null) {
      url.searchParams.delete('lang');
      history.replaceState(null, '', url); // the address stays the app's own
    }
  } catch {
    /* no address to read (tests) */
  }
  if (isLang(asked) && asked !== (prefs.value.lang ?? 'fr')) setPrefs({ lang: asked });
  return prefs.value.lang ?? 'fr';
}
export function setLang(l: Lang) {
  if (l !== (prefs.value.lang ?? 'fr')) setPrefs({ lang: l });
  lang.value = l;
  if (typeof document !== 'undefined') document.documentElement.lang = l;
}
setLang(startLang());

// Preferences are written a moment after the last change (a volume slider fires dozens of
// changes a second: one synchronous localStorage write each was wasted work), and at once when
// the page is hidden or closed.
const PERSIST_MS = 250;
let persistTimer = 0;
function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(persistNow, PERSIST_MS) as unknown as number;
}
function persistNow() {
  clearTimeout(persistTimer);
  persistTimer = 0;
  try {
    localStorage.setItem(NS, JSON.stringify(prefs.value));
  } catch {
    /* private mode */
  }
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', persistNow);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && persistNow());
}

/** Default volumes (the slider's value; the gain is its square): the followed voice in front of
 *  the others (+3.6 dB over each of them, the choir and the piano 11/2026: before, +1.1 dB only, and
 *  the clarinet was heard through its brightness), the accompaniment a little below the choir. */
export const VOL_MINE = 0.8;
export const VOL_VOICE = 0.65;
export const VOL_ACCOMP = 0.6;

/** Defaults: the followed voice on clarinet (a clear, distinct line), the other voices on the
 *  choir "ah" lower, the accompaniment on piano. */
export function defaultTrack(part: Part): Track {
  if (part.kind === 'accomp') return { vol: VOL_ACCOMP, mute: false, solo: false, inst: 'piano' };
  return part.id === myPart.value ? { vol: VOL_MINE, mute: false, solo: false, inst: 'clarinet' } : { vol: VOL_VOICE, mute: false, solo: false, inst: 'aahs' };
}

export function trackOf(part: Part): Track {
  return { ...defaultTrack(part), ...prefs.value.tracks[part.id] };
}

export function setTrack(part: Part, patch: Partial<Track>) {
  // solo and mute exclude each other: turning one on turns the other off
  if (patch.solo) patch = { ...patch, mute: false, support: false };
  if (patch.mute) patch = { ...patch, solo: false, support: false };
  if (patch.support) patch = { ...patch, mute: false, solo: false };
  const next = { ...trackOf(part), ...patch };
  setPrefs({ tracks: { ...prefs.value.tracks, [part.id]: next } });
  if (patch.inst && eng) eng.setInstrument(part.id, patch.inst);
  applyMix();
}

/** Every listening setting back to its default (the followed voice, the work and the place stay):
 *  followed voice on clarinet, the others on "ah" lower, piano, the line at its middle size (as on
 *  a new device; the small one until 11/2026), the score's tempo. */
export function resetSettings() {
  if (prefs.value.rate !== DEFAULTS.rate) stopRecording();
  setPrefs({ tracks: {}, rate: DEFAULTS.rate, laneSize: DEFAULTS.laneSize, lyrics: DEFAULTS.lyrics });
  const mv = movement.value;
  if (eng && mv) {
    for (const p of mv.parts) eng.setInstrument(p.id, defaultTrack(p).inst);
    eng.setRate(DEFAULTS.rate);
  }
  applyMix();
}

/** Follow another part: a voice moves to the clarinet, the other voices to the choir "ah"
 *  (volumes, solo and mute are kept, except that the new followed part is brought up to its
 *  default level if it was lower, and the part left, if still at the followed voice's default
 *  level, goes back to the level of the others). The piano can be followed too: it keeps its piano. */
export function followPart(id: string, half?: Half) {
  const mv = movement.value;
  const before = mv?.parts.find((p) => p.id === myPart.value);
  const mode = before ? myModeOf(trackOf(before)) : 'on';
  if (half) setPrefs({ halves: { ...prefs.value.halves, [id]: half } });
  setPrefs({ part: id });
  // the other half of the same section: only the notes heard and shown as mine change (see the
  // route below); the track settings stay as they are
  if (!mv || before?.id === id) return;
  // "my voice" (heard / alone / support / muted) moves with the followed part; the previous one
  // goes back to normal
  const tracks = { ...prefs.value.tracks };
  for (const p of mv.parts) {
    const mine = p.id === myPart.value;
    const t = { ...trackOf(p) };
    if (p.kind === 'voice') {
      t.inst = mine ? 'clarinet' : 'aahs';
      eng?.setInstrument(p.id, t.inst);
    }
    // the new followed part is heard at least at the default level (it may have been turned down
    // in the mix while it was another part: following it must not leave it hard to hear)
    if (mine && p.id !== before?.id) t.vol = Math.max(t.vol, defaultTrack(p).vol);
    // the part left goes back into the mix, unless its level was chosen
    if (!mine && p.id === before?.id && t.vol === VOL_MINE) t.vol = defaultTrack(p).vol;
    if (mine) Object.assign(t, { mute: mode === 'mute', solo: mode === 'solo', support: mode === 'support' });
    else if (p.id === before?.id) Object.assign(t, { mute: false, solo: false, support: false });
    else t.support = false;
    tracks[p.id] = t;
  }
  setPrefs({ tracks });
  applyMix();
}

/** How my voice is heard: normally, alone (solo), only the second half of each note, or not. */
export type MyMode = 'on' | 'solo' | 'support' | 'mute';
export function myModeOf(t: Track): MyMode {
  return t.mute ? 'mute' : t.solo ? 'solo' : t.support ? 'support' : 'on';
}
export function setMyMode(part: Part, mode: MyMode) {
  const mv = movement.value;
  if (mode === 'solo' && mv) {
    // alone: no other voice stays soloed
    const tracks = { ...prefs.value.tracks };
    for (const p of mv.parts) if (p.id !== part.id && trackOf(p).solo) tracks[p.id] = { ...trackOf(p), solo: false };
    setPrefs({ tracks });
  }
  setTrack(part, { mute: mode === 'mute', solo: mode === 'solo', support: mode === 'support' });
}

/** Back to hearing everything (no solo, no mute); volumes and instruments are kept. */
export function unmuteAll() {
  const mv = movement.value;
  if (!mv) return;
  const tracks = { ...prefs.value.tracks };
  for (const p of mv.parts) tracks[p.id] = { ...trackOf(p), mute: false, solo: false, support: false };
  setPrefs({ tracks });
  applyMix();
}

/** The track list is open. Phones: it takes the line's place while open, and is closed at each
 *  launch. Wide screens: a panel unfolded above the controls, kept as the user left it; until
 *  they fold or unfold it, it is open where it stands beside the pages (tracksRoom). */
export const tracksOpen = signal(false);
let roomHeard = true;
function restoreTracks() {
  roomHeard = true;
  tracksOpen.value = !phoneLayout() && !!prefs.value.tracksPanel;
}
restoreTracks();
onLayoutChange(restoreTracks); // a window made narrow or wide again: each layout has its own state
export function setTracksOpen(open: boolean) {
  tracksOpen.value = open;
  if (!phoneLayout()) setPrefs({ tracksPanel: open });
}
/** Wide screens: whether the unfolded list stands beside the pages or over them (PageView knows).
 *  Heard while the screen settles (the pages' size follows the line's height, known a moment
 *  after the launch), until the first press or key: after that the list never folds or unfolds
 *  by itself (a larger line must not fold it under the pointer). */
export function tracksRoom(beside: boolean) {
  if (roomHeard && !phoneLayout() && prefs.value.tracksPanel === undefined) tracksOpen.value = beside;
}
if (typeof window !== 'undefined') for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, () => (roomHeard = false), true);

/** The general volume: computers only (a mouse or a trackpad). A phone or a tablet has its volume
 *  keys at hand: no control there, and nothing applied. */
export const hasVolume = signal(canHover());
const outGain = () => (hasVolume.value ? (prefs.value.volume ?? 1) ** 2 : 1);
export function setVolume(v: number) {
  setPrefs({ volume: Math.max(0, Math.min(1, v)) });
  eng?.setVolume(outGain());
}
// the mouse arrives or leaves (a tablet and its keyboard cover): the control comes or goes; the
// level follows the control when it arrives, and stays where it is when it leaves (never louder
// by itself in the middle of the music)
onHoverChange(() => {
  hasVolume.value = canHover();
  if (hasVolume.value) eng?.setVolume(outGain());
});

/** Every work of this device: the examples served with the app, the works added in this browser. */
export const library = signal<LibraryWork[]>([]);
/** The works listed (the selector, « Mes partitions »): all but the examples hidden here. */
export const works = computed(() => shownWorks(library.value, prefs.value.hidden));
/** The examples hidden on this device, which « Mes partitions » can put back. */
export const hiddenExamples = computed(() => hiddenWorks(library.value, prefs.value.hidden));
/** « Mes partitions » is open: add a work, remove one, hide or put back an example. */
export const libraryOpen = signal(false);
export const booted = signal(false);
export const work = signal<LoadedPack | null>(null);
export const error = signal<string | null>(null);

export const movement = computed<Movement | null>(() => {
  const w = work.value;
  if (!w) return null;
  const id = startMovement(w.pack, prefs.value.mv);
  return w.pack.movements.find((m) => m.id === id) ?? null;
});

/** Lyric verses shown in the line (null = all). By default the singable transliteration when there is one. */
export const lyricVerses = computed<number[] | null>(() => {
  const lines = movement.value?.lyricLines ?? [];
  if (lines.length < 2) return null;
  const want = prefs.value.lyrics;
  if (want === 'all') return null;
  const pick = lines.find((l) => l.id === want) ?? lines.find((l) => l.id === 'tr') ?? lines[lines.length - 1];
  return [pick.n];
});

/** The followed part in the current movement: a voice, or the piano. */
export const myPart = computed(() => {
  const mv = movement.value;
  const want = prefs.value.part;
  if (!mv) return want;
  const voices = mv.parts.filter((p) => p.kind === 'voice');
  // a work without that voice: the voice of the same family (S for S1), else the first voice;
  // a work without voices (instruments only): its first part
  return (mv.parts.find((p) => p.id === want) ?? voices.find((p) => p.id[0] === want[0]) ?? voices[0] ?? mv.parts[0])?.id ?? want;
});

/** The half of a divided section: 1 the upper (« Soprano 1 »), 2 the lower. */
export type Half = 1 | 2;
/** The sections the work divides somewhere (the pack's `div`, pipeline/build_pack.py mark_halves):
 *  each of their halves is followed apart, in every movement of the work (17/12/2026). */
export const dividedParts = computed<ReadonlySet<string>>(() => {
  const out = new Set<string>();
  for (const mv of work.value?.pack.movements ?? []) for (const n of mv.notes ?? []) if (n.div) out.add(n.part);
  return out;
});
/** The followed half of the followed section, where the work divides it (null: a whole section,
 *  as in a work that does not divide it). Unset: the upper half (a choice made before halves
 *  existed is the section's first half). */
export const myHalf = computed<Half | null>(() => {
  const me = myPart.value;
  if (!dividedParts.value.has(me)) return null;
  return prefs.value.halves?.[me] === 2 ? 2 : 1;
});
/** A section's name with its half: « Soprano 2 », « Ténor ». */
export function voiceName(p: Part, half: Half | null): string {
  const name = partLabel(p.name);
  return half ? `${name} ${half}` : name;
}

/** The work's information sheet is open (over the pages). */
export const ficheOpen = signal(false);

/** A screen lying down (styles.css › phone turned sideways) shows the line of my voice alone, the
 *  printed page alone, or both side by side. The choice is made in the bottom bar and kept. Until
 *  then: the line on a phone, where each of the two would have half of a small screen; both on
 *  a small tablet, where half of the screen is as wide as a phone held upright or wider, and in
 *  a computer's low window (a mouse: as it was before there was a choice). */
const low = signal(lowScreen());
onLowScreenChange(() => (low.value = lowScreen()));
export const sideView = computed<SideView>(() => prefs.value.sideView ?? (low.value && !hasVolume.value ? 'line' : 'both'));
/** Shows that view. The work's sheet, which lies over the pages, is put away: the view chosen
 *  is the one seen. */
export function setSideView(v: SideView) {
  if (v !== sideView.value) setPrefs({ sideView: v });
  ficheOpen.value = false;
}

// ---------- playback ----------
// « Enregistrer ma voix » (rec.ts): anything that moves or stops the music first stops a recording
// in progress (what was recorded is kept). One hook, called from every such path below.
let stopRecordingHook: (() => void) | null = null;
export function onMove(fn: () => void) {
  stopRecordingHook = fn;
}
const NO_GUIDES: Guide[] = [];
/** « Repères d'entrée »: the guide notes of the followed voice in the current movement
 *  (score/guides.ts); none while the setting is off (nothing is worked out then), for the
 *  accompaniment, or if the movement gives nothing to work them out from. */
export const guides = computed<Guide[]>(() => {
  const mv = movement.value;
  if (!prefs.value.guides || !mv) return NO_GUIDES;
  try {
    return guidesOf(mv, myPart.value, myHalf.value);
  } catch (e) {
    console.warn('guides', e); // an unexpected pack: no guide, and nothing else is disturbed
    return NO_GUIDES;
  }
});

export function setGuidesOn(on: boolean) {
  setPrefs({ guides: on });
}

function stopRecording() {
  stopRecordingHook?.();
}
let engineHook: (() => void) | null = null;
/** Called once the engine exists (the recorded voice is handed to it then). */
export function onEngine(fn: () => void) {
  engineHook = fn;
  if (eng) fn();
}

let eng: Engine | null = null;
export function engine(): Engine {
  if (!eng) {
    const e = (eng = new Engine(BASE));
    // the system took the audio away (a call, another app): stopped where it was, ▶ resumes;
    // when the system gives it back, the music goes on by itself (see systemResumed)
    e.onInterrupt = () => {
      stopRecording();
      cancelNext();
      parked.value = e.position();
      playing.value = false;
      remember(null);
    };
    e.onRestore = () => void systemResumed();
    e.setVolume(outGain(), true);
    configure();
    engineHook?.();
  }
  return eng;
}
export const hasEngine = () => !!eng;

export const playing = signal(false);
/** Parked position (ms) when not playing. */
export const parked = signal(0);

export function position(): number {
  return eng && eng.isPlaying ? eng.position() : parked.value;
}

let configured: Movement | null = null;
function configure() {
  const mv = movement.value;
  if (!eng || !mv) return;
  configured = mv;
  const split = splitParts(mv);
  eng.setScore(
    mv.notes.map((n) => ({ t: n.t, d: n.d, midi: n.midi, part: n.part, sp: n.sp, ...(n.div ? { div: n.div } : {}) })),
    [
      ...mv.parts.map((p) => ({ id: p.id, inst: trackOf(p).inst, pan: PAN[p.id[0]] ?? 0 })),
      // where a section divides, the half not followed is sung by the choir's "ah" (routeHalves)
      ...[...split].map((id) => ({ id: id + OTHER_HALF, inst: 'aahs' as InstId, pan: PAN[id[0]] ?? 0 })),
    ],
    mv.durationMs,
    myPart.value,
    myHalf.value ?? 1,
  );
  eng.rate = prefs.value.rate;
  applyMetro();
  applyGuides();
  applyMix();
}

/** The guide notes handed to the engine as notes of the followed voice: its channel plays them
 *  (its instrument, its volume, « Muet », « Seul », « Soutien »). */
function applyGuides() {
  const mv = movement.value;
  if (!eng || !mv || configured !== mv) return; // (a movement not set yet: configure() will)
  const me = myPart.value;
  eng.setGuides(guides.value.map((g) => ({ t: g.t, d: g.d, midi: g.midi, part: me, sp: g.note.sp })));
}

function applyMetro() {
  const mv = movement.value;
  if (!eng || !mv) return;
  const p = prefs.value;
  eng.setClicks(p.metro ? clicksFor(mv.measures, mv.durationMs, p.metroSub ?? 'beat') : null);
}

/** Metronome on / off, and what it clicks; heard at once, the music goes on. */
export function setMetro(on: boolean) {
  setPrefs({ metro: on });
  applyMetro();
}
export function setMetroSub(sub: MetroSub) {
  setPrefs({ metroSub: sub, metro: true });
  applyMetro();
}
// a light stereo spread, as a choir stands: sopranos left, basses right
const PAN: Record<string, number> = { S: -0.3, A: -0.12, T: 0.12, B: 0.3 };

/** The other half of my section (where it divides), against the other voices: a little softer. */
export const HALF_LEVEL = 0.85;

export function mixFor(mv: Movement, tracks: Record<string, Partial<Track>>): Record<string, ChannelState> {
  const out: Record<string, ChannelState> = {};
  const others: number[] = [];
  let othersMuted = true;
  for (const p of mv.parts) {
    const t = { ...defaultTrack(p), ...tracks[p.id] };
    // support is a way of hearing MY voice: never active on another one (no hidden state)
    out[p.id] = { vol: t.vol, mute: t.mute, solo: t.solo, support: !!t.support && p.id === myPart.value };
    if (p.kind === 'voice' && p.id !== myPart.value) {
      others.push(t.vol);
      othersMuted &&= t.mute;
    }
  }
  // the other half of my section is one more voice of the choir: heard with the others (my voice
  // muted: « tout sauf ma voix »), silent when my voice is heard alone (solo) and when they are
  // all muted, at their level, a little lower (17/12/2026). No setting of its own.
  const level = HALF_LEVEL * (others.length ? others.reduce((a, b) => a + b, 0) / others.length : VOL_VOICE);
  const mute = others.length > 0 && othersMuted;
  for (const id of splitParts(mv)) out[id + OTHER_HALF] = { vol: level, mute, solo: false };
  return out;
}

const splitCache = new WeakMap<Movement, ReadonlySet<string>>();
/** The sections this movement divides (notes with a `div`). */
function splitParts(mv: Movement): ReadonlySet<string> {
  let s = splitCache.get(mv);
  if (!s) splitCache.set(mv, (s = new Set((mv.notes ?? []).filter((n) => n.div).map((n) => n.part))));
  return s;
}

/** Parts actually heard with the current solo/mute settings. */
export function audibleParts(mv: Movement, tracks: Record<string, Partial<Track>>): string[] {
  const mix = mixFor(mv, tracks);
  const anySolo = Object.values(mix).some((c) => c.solo);
  return mv.parts.filter((p) => (anySolo ? mix[p.id].solo && !mix[p.id].mute : !mix[p.id].mute)).map((p) => p.id);
}

export function applyMix() {
  const mv = movement.value;
  if (!eng || !mv) return;
  eng.setMix(mixFor(mv, prefs.value.tracks));
}

/** The followed section and half to the engine (the notes of the other half on their channel),
 *  the music going on. */
function applyRoute() {
  const mv = movement.value;
  if (!eng || !mv || configured !== mv) return; // (a movement not set yet: configure() will)
  applyMix(); // the other half's level is the others' (they changed with the followed voice)
  eng.setRoute(myPart.value, myHalf.value ?? 1);
}

/** Plays from `from` (default: where it is parked). A recording in progress stops first, unless
 *  this is the recording's own start (`recording`). */
/** Run at the very start of play(), still inside the user's gesture (iOS starts media only there). */
export const playStartHooks = new Set<() => void>();

export async function play(from?: number, recording = false) {
  interruption = null; // started again: by the user, or by the system's giving the sound back
  for (const h of playStartHooks) h();
  if (!recording) stopRecording();
  await startEngine((e, mv) => {
    let st = from ?? parked.value;
    if (st >= mv.durationMs - 30) st = 0;
    e.play(st, { onEnd: movementEnded });
  });
}

/** A start under way: the audio waking (play() waits for it before starting the engine). */
const starting = signal(false);
let startToken = 0;
/** The music is on, or goes on by itself in a moment: playing, the breath between two movements
 *  (« Boucle », « Enchaîner »), a start under way (the audio waking, a jump to another movement
 *  while playing). The media element that holds the media session stays playing all along
 *  (mediaKeys.ts): on Android, a session paused while the phone is locked loses its standing as
 *  a music app, and the system stops the page a few seconds after the music started again
 *  (17/12/2026: « le son s'est arrêté après deux ou trois mesures après passage au mouvement
 *  suivant », phone locked, every time). */
export const musicOn = computed(() => playing.value || between.value || starting.value);

/** Starts the engine (`start`) once the audio is awake; not if the music was paused, or started
 *  from elsewhere, meanwhile. The music counts as on from the call (musicOn). */
async function startEngine(start: (e: Engine, mv: Movement) => void) {
  const token = ++startToken;
  batch(() => {
    starting.value = true;
    cancelNext();
  });
  try {
    const e = engine();
    const mv = movement.value;
    if (!mv) return;
    if (configured !== mv) configure();
    await e.resume();
    if (token !== startToken) return; // paused, or started again, meanwhile
    start(e, movement.value ?? mv);
    playing.value = true;
  } finally {
    if (token === startToken) starting.value = false;
  }
}

/** The movement has played to its end: stop, play it again, or go on to the next one, after a
 *  short breath (cancelled by any action of the user meanwhile). */
const BREATH_MS = 1200;
let nextTimer = 0;
export const between = signal(false); // the pause between two movements (or two loops)
function cancelNext() {
  window.clearTimeout(nextTimer);
  nextTimer = 0;
  breathClock?.();
  breathClock = null;
  between.value = false;
}
let breathTo: string | null = null; // during the breath: the movement it leads to
let breathClock: (() => void) | null = null; // the breath's end on the audio clock (its cancellation)
function movementEnded() {
  stopRecording(); // a recording ends with its movement (« Boucle », « Enchaîner » go on without it)
  const mode = prefs.value.endMode ?? 'stop';
  const w = work.value;
  const mv = movement.value;
  const list = w?.pack.movements ?? [];
  // the movement to go on with (none: the music stops; after the last one, the work is over)
  const next = mode === 'stop' || !w || !mv ? undefined : mode === 'loop' ? mv : list[list.findIndex((m) => m.id === mv.id) + 1];
  // the breath begins as the playing ends: the music stays on (musicOn) from one to the other
  batch(() => {
    if (next) {
      between.value = true;
      breathTo = next.id;
    }
    playing.value = false;
    parked.value = 0;
  });
  if (!next) return;
  // the breath's end: a page timer, and the audio clock (a phone locked in a pocket gets its
  // timers late, see engine.ts › heartbeat); the first of the two (play() cancels the other)
  const go = () => {
    if (!between.value || breathTo !== next.id) return; // (cancelled meanwhile)
    // the next movement set up (the engine reconfigured), then started: `between` is over
    // once the start is under way, without a moment when the music is not on
    if (next.id !== movement.value?.id) setPrefs({ mv: next.id });
    void play(0);
  };
  nextTimer = window.setTimeout(go, BREATH_MS);
  breathClock = eng?.after(BREATH_MS / 1000, go) ?? null;
}

export function setEndMode(m: EndMode) {
  setPrefs({ endMode: m });
}

export function pause() {
  stopRecording();
  startToken++; // a start under way (the audio waking) does not happen
  batch(() => {
    cancelNext();
    starting.value = false;
    if (eng?.isPlaying) {
      eng.stop();
      parked.value = eng.position();
    }
    playing.value = false;
  });
}

export function toggle() {
  if (musicOn.value) pause();
  else void play();
}

// ---------- the system taking the sound away, and giving it back ----------
// A call, a voice message, a navigation voice: Android (and iOS) take the sound from the page,
// and give it back when they are over. The music then stops where it is, and goes on by itself
// when the sound comes back (asked on 17/12/2026: an hour of listening, the phone locked in a
// pocket), as a music app does. Not if the music was moved, started or changed meanwhile, nor
// after a long while. Headphones unplugged (or a headset lost): the system does not give the
// sound back, and the music stays paused (it would go on through the loudspeaker).
/** How long after being stopped the music may go on by itself. */
export const RESUME_WITHIN_MS = 15 * 60 * 1000;
let interruption: { work: string; from: string; mv: string; at: number; parked: number; when: number } | null = null;
/** The music stopped by the system: where it is to go on (`next`: the breath before this movement). */
function remember(next: string | null) {
  const w = work.value;
  const mv = movement.value;
  interruption = w && mv ? { work: w.pack.id, from: mv.id, mv: next ?? mv.id, at: next ? 0 : parked.value, parked: parked.value, when: Date.now() } : null;
}
/** Something done by the user (a note pressed, ↺, ●, another work, headphones plugged or
 *  unplugged): the music does not go on by itself any more. */
export function forgetInterruption() {
  interruption = null;
}
// a headset or headphones connected or disconnected meanwhile: the sound given back could come out
// of the loudspeaker (where such changes are reported)
try {
  navigator.mediaDevices?.addEventListener?.('devicechange', forgetInterruption);
} catch {
  /* not reported here */
}
/** The system took the sound away while the music played (mediaKeys.ts: the media element that
 *  holds the media session paused by the system): it stops where it is. */
export function systemPaused() {
  if (!musicOn.value) return;
  const next = between.value ? breathTo : null;
  pause();
  remember(next);
}
/** The system gave the sound back: the music goes on where it stopped, if it was the system that
 *  stopped it, nothing was done since, and not long ago. Returns whether it goes on. */
export function systemResumed(): boolean {
  const i = interruption;
  interruption = null;
  const mv = movement.value;
  if (!i || !mv || musicOn.value) return false;
  if (work.value?.pack.id !== i.work || mv.id !== i.from || Math.abs(parked.value - i.parked) > 1 || Date.now() - i.when > RESUME_WITHIN_MS) return false;
  // (one batch: the media element is not paused between the change of movement and the start)
  batch(() => {
    if (i.mv !== mv.id) setPrefs({ mv: i.mv }); // stopped in the breath before the next movement
    void play(i.at);
  });
  return true;
}

/** Jump to a time; keeps playing if playing, otherwise starts (a click on the score means "from here"). */
export function startFrom(t: number) {
  parked.value = Math.max(0, t);
  void play(parked.value);
}

/** Hear again what was just sung: from the start of the previous measure up to here with the
 *  followed voice alone, then the music goes on with the normal track settings. */
export async function replayMine() {
  stopRecording();
  forgetInterruption();
  const mv = movement.value;
  if (!mv) return;
  const now = position();
  const i = measureIndexAt(mv, now);
  const from = mv.measures[Math.max(0, i - 1)].t;
  const until = Math.max(now, mv.measures[i].t);
  await startEngine((e, mv) => {
    const part = mv.parts.find((p) => p.id === myPart.value);
    e.play(from, {
      focus: part ? { part: part.id, vol: Math.max(0.75, trackOf(part).vol), until } : undefined,
      onEnd: movementEnded,
    });
  });
}

export function seekParked(t: number) {
  if (playing.value) void play(t);
  else parked.value = Math.max(0, t);
}

/** Playback speed, as a ratio of the score's tempo (RATE_MIN 0.4 to RATE_MAX 2; the tempo control shows it as a
 *  metronome value). */
export function setRate(r: number) {
  r = Math.max(RATE_MIN, Math.min(RATE_MAX, Math.round(r * 10000) / 10000));
  if (r !== prefs.value.rate) stopRecording(); // a take keeps one tempo
  setPrefs({ rate: r });
  if (eng) eng.setRate(r);
}

// ---------- press-and-hold a note ----------
// `resume`/`at`: the music to start again on release (where it was at the first press: pressing
// another note while one is held changes the note, not the place to go back to)
interface Held {
  release: (() => void) | null; // null while the audio wakes
  resume: boolean;
  at: number;
}
let held: Held | null = null;
/** The note pressed in the line of my voice, or the notes of the chord it belongs to (low to high);
 *  `resume`: the music, paused by the press, plays again at the release. */
export const heldNote = signal<{ ids: string[]; midis: number[]; resume: boolean } | null>(null);
/** The notes of a chord pressed are heard one after the other, low to high, this far apart (s),
 *  each held until the release: one by one, then together. */
export const ARPEGGIO_S = 0.32;

export function holdNote(id: string, midi: number, sp?: string) {
  return holdNotes([{ id, midi, sp }]);
}

export async function holdNotes(notes: { id: string; midi: number; sp?: string }[]) {
  forgetInterruption();
  const prev = held;
  held = null;
  prev?.release?.(); // the previous note stops; the music stays paused
  const e = engine();
  const woke = e.resume(); // within the gesture (autoplay rules)
  const resume = prev ? prev.resume : playing.value;
  if (!prev && resume) pause();
  const h: Held = { release: null, resume, at: prev ? prev.at : parked.value };
  held = h;
  heldNote.value = { ids: notes.map((n) => n.id), midis: notes.map((n) => n.midi), resume };
  await woke;
  if (held !== h) return; // released (or another note pressed) while the audio was waking
  const part = movement.value?.parts.find((p) => p.id === myPart.value);
  const inst = part ? trackOf(part).inst : 'aahs';
  const stops = notes.map((n, i) => e.holdNote(n.midi, inst, n.sp, part?.id, i * ARPEGGIO_S));
  h.release = () => stops.forEach((stop) => stop());
}

export function releaseNote() {
  if (!held) return;
  const h = held;
  held = null;
  heldNote.value = null;
  h.release?.();
  if (h.resume) void play(h.at);
}

// ---------- loading ----------
/** The work shown when one arrives in the app: the example. Every device is shown it once, at
 *  its first visit (and again if this line names another work one day). After that the app
 *  reopens the work and the movement left last time. */
const FIRST_WORK = 'bruckner-locus-iste';

/** Which work to open at the start. `shown`: the FIRST_WORK this device has already been shown.
 *  Where FIRST_WORK is not there: the last work opened, else the first of the list. */
export function startWorkId(list: { id: string }[], last: string | null, shown?: string): string | undefined {
  const first = list.find((w) => w.id === FIRST_WORK)?.id;
  if (first && shown !== first) return first;
  if (last && list.some((w) => w.id === last)) return last;
  return first ?? list[0]?.id;
}

/** Opens it; the work left last time at the movement left. */
async function openStartWork() {
  const p = prefs.value;
  const id = startWorkId(works.value, p.work, p.firstShown);
  if (!id) return;
  await openWork(id, id === p.work ? (p.mv ?? undefined) : undefined); // a movement belongs to its work
  if (id === FIRST_WORK && p.firstShown !== id) setPrefs({ firstShown: id });
}

export async function boot() {
  cacheEarlySamples(); // first visit: let the service worker cache the instruments loaded now
  try {
    library.value = await loadLibrary();
    await openStartWork();
    if (work.value) engine(); // start loading the instruments now (the audio itself starts on the first play)
  } catch (e) {
    error.value = String(e instanceof Error ? e.message : e);
  }
  booted.value = true;
}

/** Add a work from its .zip archive (docs/ARCHIVE.md); it stays in this browser. Says whether
 *  it was added (and opened); when not, `error` says why. */
export async function importZip(file: File): Promise<boolean> {
  try {
    error.value = null;
    const w = await importWorkZip(file);
    library.value = withWork(library.value, { ...w, source: 'imported' });
    await openWork(w.id);
    engine();
    keepStorage();
    return true;
  } catch (e) {
    error.value = `${tt('Import impossible.')} ${e instanceof Error ? e.message : e}`;
    return false;
  }
}

/** Asks the browser to keep what this site stores (the imported works, the recordings) when the
 *  device runs short of room: without it a browser may clear a site little used. Granted
 *  silently or not at all, according to the browser (an installed app usually is). */
function keepStorage() {
  void navigator.storage?.persist?.().catch(() => false);
}

/** Removes a work added in this browser, with its recordings and the progress in its text. If it
 *  was the open one, another is opened (see `openAnother`). */
export async function removeImportedWork(id: string) {
  if (library.value.find((x) => x.id === id)?.source !== 'imported') return;
  const open = work.value?.pack.id === id;
  if (open) pause();
  try {
    error.value = null;
    const builtin = await removeWork(id); // the example of the same id takes its place
    library.value = builtin ? withWork(library.value, builtin) : library.value.filter((x) => x.id !== id);
    if (open) await openAnother(id);
  } catch (e) {
    error.value = `${tt('Retrait impossible.')} ${e instanceof Error ? e.message : e}`;
  }
}

/** Saves the archive of a work added in this browser as a file (<id>.zip): what was added, with
 *  its sources when it came with them. To give to whoever corrects it, or to keep. */
export async function saveWork(id: string) {
  try {
    error.value = null;
    const zip = await exportWorkZip(id);
    if (zip) saveBlob(zip, `${id}.zip`);
  } catch (e) {
    error.value = `${tt('Enregistrement impossible.')} ${e instanceof Error ? e.message : e}`;
  }
}

/** Hides an example on this device: it leaves the list until it is put back (nothing is erased). */
export async function hideExample(id: string) {
  const hidden = prefs.value.hidden ?? [];
  if (!hidden.includes(id)) setPrefs({ hidden: [...hidden, id] });
  if (work.value?.pack.id === id && work.value.source === 'builtin') await openAnother(id);
}

/** Puts hidden examples back in the list: this one, or all of them. With no work on the screen,
 *  the first one put back is opened. */
export async function restoreExamples(id?: string) {
  const back = hiddenExamples.value.filter((x) => id === undefined || x.id === id);
  const hidden = (prefs.value.hidden ?? []).filter((x) => id !== undefined && x !== id);
  setPrefs({ hidden: hidden.length ? hidden : undefined });
  if (!work.value && back[0]) await openWork(back[0].id);
}

/** The open work `id` has left the list (removed, hidden): opens the one that takes its place,
 *  the example of the same id if it is listed, else the first of the list; none: the empty screen. */
async function openAnother(id: string) {
  pause();
  work.value = null;
  const next = works.value.some((x) => x.id === id) ? id : works.value[0]?.id;
  if (next) await openWork(next);
  else setPrefs({ work: null, mv: null });
}

export async function openWork(id: string, mv?: string) {
  pause();
  forgetInterruption();
  ficheOpen.value = false;
  const w = await loadWork(id);
  work.value = w;
  // the movement left last time, else where the work says to start (after a piano introduction)
  const mvId = startMovement(w.pack, mv)!;
  setPrefs({ work: id, mv: mvId, part: prefs.value.part || w.pack.defaultPart || 'T' });
  parked.value = 0;
}

export function openMovement(id: string) {
  if (prefs.value.mv === id) return;
  pause();
  setPrefs({ mv: id });
  parked.value = 0;
}

/** Opens movement `id` and plays it: from its start, or, for the movement already open, from
 *  where it is (it goes on if it is playing). The sheet's « Jouer ce mouvement ». */
export function playMovement(id: string) {
  if (prefs.value.mv === id) {
    if (!playing.value) void play();
    return;
  }
  // one batch, here and below: while the music plays, it stays on from one movement to the
  // other (musicOn), as at the end of a movement (the media element is not paused)
  batch(() => {
    openMovement(id);
    void play(0);
  });
}

/** A score position past which « previous » means « back to the start of this movement ». */
const RESTART_MS = 2000;

/** The navigator's ⏮: back to the start of the movement, or (already there) to the previous
 *  movement. Keeps playing if playing. */
export function previousMovement() {
  batch(goPrevious);
}
function goPrevious() {
  const w = work.value;
  const mv = movement.value;
  if (!w || !mv) return;
  const go = musicOn.value;
  if (position() > RESTART_MS) {
    stopRecording();
    cancelNext();
    if (go) void play(0);
    else parked.value = 0;
    return;
  }
  const list = w.pack.movements;
  const prev = list[list.findIndex((m) => m.id === mv.id) - 1];
  if (!prev) {
    if (go) void play(0);
    else parked.value = 0;
    return;
  }
  openMovement(prev.id);
  if (go) void play(0);
}

/** The navigator's ⏭: the next movement, from its start. Keeps playing if playing. */
export function nextMovement() {
  const w = work.value;
  const mv = movement.value;
  if (!w || !mv) return;
  const list = w.pack.movements;
  const next = list[list.findIndex((m) => m.id === mv.id) + 1];
  if (!next) return;
  const go = musicOn.value;
  batch(() => {
    openMovement(next.id);
    if (go) void play(0);
  });
}

// the guide notes follow the setting and the followed voice, at once, the music going on
effect(() => {
  guides.value;
  untracked(applyGuides);
});

// the notes of my half, and of the other one, follow the followed voice and half, the music going on
effect(() => {
  myPart.value;
  myHalf.value;
  untracked(applyRoute);
});

// reconfigure the engine when the movement changes (following another voice changes nothing audible)
// Only a change of movement may stop the music: everything read while reconfiguring (track
// settings, speed…) is read untracked, so muting, solo, volume or speed never restart anything.
let lastMv: Movement | null = null;
effect(() => {
  const mv = movement.value;
  if (mv === lastMv) return;
  lastMv = mv;
  untracked(() => {
    stopRecording();
    if (eng) {
      eng.stop(false);
      playing.value = false;
      parked.value = 0;
      // (a start of this movement under way, in the same batch, has already set it up)
      if (configured !== mv) configure();
    }
  });
});
