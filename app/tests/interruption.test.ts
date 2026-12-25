// @vitest-environment happy-dom
// The system taking the sound away (a call, a voice message) and giving it back (17/12/2026): the
// music stops where it is and goes on by itself, unless something was done meanwhile or it was
// long ago. With a fake engine.
import 'fake-indexeddb/auto';
import { effect } from '@preact/signals';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LoadedPack, Movement } from '../src/pack/types';

class FakeEngine {
  ctx = { currentTime: 0, sampleRate: 48000, state: 'running' };
  rate = 1;
  isPlaying = false;
  outputLatency = 0.04;
  onInterrupt?: () => void;
  onRestore?: () => void;
  opts: { onEnd?: () => void } = {};
  plays: number[] = [];
  at = 5000;
  setScore() {}
  after() {
    return () => {}; // (the breath's end on the audio clock: the page timer does it here)
  }
  setRoute() {}
  setClicks() {}
  setGuides() {}
  setVolume() {}
  setMix() {}
  setInstrument() {}
  setRate() {}
  setTake() {}
  setTakeVolume() {}
  async resume() {}
  play(st: number, opts: { onEnd?: () => void } = {}) {
    this.opts = opts;
    this.isPlaying = true;
    this.plays.push(st);
  }
  stop() {
    this.isPlaying = false;
  }
  position() {
    return this.at;
  }
  anchor() {
    return null;
  }
}
vi.mock('../src/audio/engine', () => ({ Engine: FakeEngine }));
vi.mock('../src/offline', () => ({ cacheEarlySamples: () => {} }));

const mv = (id: string): Movement => ({
  id,
  title: id,
  mei: '',
  parts: [{ id: 'T', name: 'Ténor', sourceName: 'T', kind: 'voice', staves: [1], range: [48, 67] } as unknown as Movement['parts'][number]],
  lyricLines: [],
  measures: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => ({ id: `m${i}`, n: String(i + 1), t: i * 2000, q: i * 4, mark: null, tonic: 0, minor: false, ts: [4, 4] as [number, number] })),
  notes: [],
  durationMs: 20000,
});
const S = await import('../src/state');
S.work.value = { pack: { version: 1, id: 'w', title: 'W', composer: 'X', movements: [mv('a'), mv('b')] }, source: 'builtin', getFile: async () => '', url: () => '' } as LoadedPack;
const e = S.engine() as unknown as FakeEngine;
/** play() waits for the audio to wake before starting the engine. */
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  S.setPrefs({ mv: 'a', endMode: 'stop' });
  await S.play(4000);
  e.plays = [];
  e.at = 5000;
});
afterEach(() => {
  S.pause();
  vi.useRealTimers();
});

describe('the system takes the sound away, then gives it back', () => {
  it('the music stops where it is, and goes on from there', async () => {
    S.systemPaused();
    expect(S.playing.value).toBe(false);
    expect(S.parked.value).toBe(5000);
    vi.advanceTimersByTime(3 * 60 * 1000); // a call of three minutes
    expect(S.systemResumed()).toBe(true);
    await settle();
    expect(e.plays).toEqual([5000]);
    expect(S.playing.value).toBe(true);
    expect(S.systemResumed()).toBe(false); // once
  });
  it('the same when the audio itself was interrupted (the engine), and given back', async () => {
    e.isPlaying = false;
    e.onInterrupt!();
    expect(S.playing.value).toBe(false);
    e.onRestore!();
    await settle();
    expect(e.plays).toEqual([5000]);
  });
  it('not if the music was moved, started again, or stopped long ago', async () => {
    S.systemPaused();
    S.seekParked(8000); // moved meanwhile
    expect(S.systemResumed()).toBe(false);
    await settle();
    expect(S.playing.value).toBe(false);

    await S.play(8000);
    S.systemPaused();
    await S.play(); // ▶ pressed meanwhile, then ⏸
    e.at = 9000;
    S.pause();
    expect(S.systemResumed()).toBe(false);

    await S.play(8000);
    S.systemPaused();
    vi.advanceTimersByTime(S.RESUME_WITHIN_MS + 1000);
    const before = e.plays.length;
    expect(S.systemResumed()).toBe(false);
    await settle();
    expect(e.plays.length).toBe(before); // none by the system
  });
  it('not after something done by the user meanwhile (a note pressed, ↺, ●, another work, a headset)', async () => {
    S.systemPaused();
    S.forgetInterruption();
    expect(S.systemResumed()).toBe(false);
    await settle();
    expect(S.playing.value).toBe(false);
  });
  it('nothing when the music was not stopped by the system (paused by me, or never played)', async () => {
    S.pause();
    expect(S.systemResumed()).toBe(false);
    expect(S.playing.value).toBe(false);
  });
  it('in the breath before the next movement (« Enchaîner »): the next movement, from its start', async () => {
    S.setPrefs({ endMode: 'next' });
    e.opts.onEnd!(); // the end of « a »
    expect(S.between.value).toBe(true);
    S.systemPaused();
    expect(S.between.value).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(S.movement.value?.id).toBe('a'); // the breath was cancelled
    expect(S.systemResumed()).toBe(true);
    await settle();
    expect(S.movement.value?.id).toBe('b');
    expect(e.plays).toEqual([0]);
  });
});

describe('the music stays on from one movement to the next (the media session is never paused there)', () => {
  // 17/12/2026: on a locked Android phone the music stopped a few measures into the next
  // movement: the media element holding the session was paused, then started again, at each change
  /** Every value musicOn takes from now on. */
  const watch = () => {
    const seen: boolean[] = [];
    const off = effect(() => void seen.push(S.musicOn.value));
    return { seen, off };
  };
  it('« Enchaîner »: from the end of a movement, through the breath, to the next one playing', async () => {
    S.setPrefs({ endMode: 'next' });
    const w = watch();
    e.opts.onEnd!(); // the end of « a »
    expect(S.playing.value).toBe(false);
    vi.advanceTimersByTime(1200); // the breath
    await settle();
    w.off();
    expect(S.movement.value?.id).toBe('b');
    expect(e.plays).toEqual([0]);
    expect(S.playing.value).toBe(true);
    expect(S.between.value).toBe(false);
    expect(w.seen.every(Boolean)).toBe(true);
  });
  it('« Boucle »: the same movement again, the same', async () => {
    S.setPrefs({ endMode: 'loop' });
    const w = watch();
    e.opts.onEnd!();
    vi.advanceTimersByTime(1200);
    await settle();
    w.off();
    expect(S.movement.value?.id).toBe('a');
    expect(e.plays).toEqual([0]);
    expect(w.seen.every(Boolean)).toBe(true);
  });
  it('« Arrêt », and the last movement: the music stops', async () => {
    e.opts.onEnd!(); // endMode: 'stop'
    expect(S.musicOn.value).toBe(false);
    S.setPrefs({ endMode: 'next', mv: 'b' });
    await S.play(0);
    e.opts.onEnd!(); // the end of « b », the last one
    expect(S.musicOn.value).toBe(false);
    expect(S.between.value).toBe(false);
  });
  it('⏭ and ⏮ while playing (the headset\'s buttons too): on all along', async () => {
    const w = watch();
    S.nextMovement();
    await settle();
    expect(S.movement.value?.id).toBe('b');
    e.at = 0;
    S.previousMovement(); // at its start: the movement before
    await settle();
    w.off();
    expect(S.movement.value?.id).toBe('a');
    expect(e.plays).toEqual([0, 0]);
    expect(w.seen.every(Boolean)).toBe(true);
  });
  it('⏭ while paused: stays paused', async () => {
    S.pause();
    S.nextMovement();
    await settle();
    expect(S.movement.value?.id).toBe('b');
    expect(e.plays).toEqual([]);
    expect(S.musicOn.value).toBe(false);
  });
  it('paused while the audio wakes: the start does not happen', async () => {
    S.pause();
    let wake = () => {};
    e.resume = () => new Promise<void>((r) => (wake = r));
    const started = S.play(1000);
    expect(S.musicOn.value).toBe(true); // on from the press (the button shows « Pause »)
    S.toggle(); // ⏸ at once
    expect(S.musicOn.value).toBe(false);
    wake();
    await started;
    await settle();
    expect(e.plays).toEqual([]);
    expect(S.playing.value).toBe(false);
    delete (e as { resume?: unknown }).resume; // the class's own again
  });
});
