// @vitest-environment happy-dom
// A chord pressed in the line of my voice (asked on 2026-12-13: « on n'entend qu'une note ») is
// heard as an arpeggio: its notes one after the other, low to high, each held until the release.
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import type { LoadedPack, Movement } from '../src/pack/types';

const holds: { midi: number; delay: number; stopped: boolean }[] = [];
class FakeEngine {
  ctx = { currentTime: 0, sampleRate: 48000, state: 'running' };
  isPlaying = false;
  setScore() {}
  after() {
    return () => {}; // (the breath's end on the audio clock: the page timer does it here)
  }
  setClicks() {}
  setGuides() {}
  setVolume() {}
  setMix() {}
  setInstrument() {}
  setRate() {}
  setTake() {}
  setTakeVolume() {}
  async resume() {}
  play() {}
  stop() {}
  position() {
    return 0;
  }
  anchor() {
    return null;
  }
  holdNote(midi: number, _inst: string, _name?: string, _part?: string, delay = 0) {
    const h = { midi, delay, stopped: false };
    holds.push(h);
    return () => {
      h.stopped = true;
    };
  }
}
vi.mock('../src/audio/engine', () => ({ Engine: FakeEngine }));
vi.mock('../src/offline', () => ({ cacheEarlySamples: () => {} }));

const mv: Movement = {
  id: 'a',
  title: 'a',
  mei: '',
  parts: [{ id: 'T', name: 'Ténor', sourceName: 'T', kind: 'voice', staves: [1], range: [48, 67] } as unknown as Movement['parts'][number]],
  lyricLines: [],
  measures: [{ id: 'm0', n: '1', t: 0, q: 0, mark: null, tonic: 0, minor: false, ts: [4, 4] }],
  notes: [],
  durationMs: 2000,
};
const S = await import('../src/state');
S.work.value = { pack: { version: 1, id: 'w', title: 'W', composer: '', movements: [mv] }, source: 'builtin', getFile: async () => '', url: () => '' } as LoadedPack;

describe('a chord pressed in my line', () => {
  it('sounds its notes one after the other, low to high, and names them all', async () => {
    await S.holdNotes([
      { id: 'c', midi: 60, sp: 'do' },
      { id: 'e', midi: 64, sp: 'mi' },
      { id: 'g', midi: 67, sp: 'sol' },
    ]);
    expect(holds.map((h) => [h.midi, h.delay])).toEqual([
      [60, 0],
      [64, S.ARPEGGIO_S],
      [67, 2 * S.ARPEGGIO_S],
    ]);
    expect(S.heldNote.value).toEqual({ ids: ['c', 'e', 'g'], midis: [60, 64, 67], resume: false });
    S.releaseNote();
    expect(holds.every((h) => h.stopped)).toBe(true);
    expect(S.heldNote.value).toBeNull();
  });
  it('a single note is held at once, as before', async () => {
    holds.length = 0;
    await S.holdNote('d', 62);
    expect(holds.map((h) => [h.midi, h.delay])).toEqual([[62, 0]]);
    S.releaseNote();
  });
});
