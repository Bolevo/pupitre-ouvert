import { describe, expect, it } from 'vitest';
import { clearOfInk } from '../src/ui/LaneTools';

const box = (left: number, right: number, top: number, bottom: number) => ({ left, right, top, bottom });

describe('a page-turn mark on the line, clear of the notes', () => {
  it('stays at the height of the measure numbers when nothing is under it', () => {
    expect(clearOfInk(100, 140, 40, 17, [box(150, 160, 30, 90), box(60, 90, 40, 60)])).toBe(40);
  });
  it('rises over a note it would cover, and again over what it then meets', () => {
    // a note head at 50-58 under the mark (40-57): over it; then a slur at 25-35: over it too
    expect(clearOfInk(100, 140, 40, 17, [box(120, 130, 50, 58)])).toBe(31);
    expect(clearOfInk(100, 140, 40, 17, [box(120, 130, 50, 58), box(90, 200, 25, 35)])).toBe(6);
  });
  it('never above the top of the line', () => {
    expect(clearOfInk(100, 140, 40, 17, [box(120, 130, 10, 58)], 4)).toBe(4);
  });
});
