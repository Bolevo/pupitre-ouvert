import { describe, expect, it } from 'vitest';
import { roomFor, type Ink } from '../src/ui/arrowRoom';

// A piece of a page 100 px wide and 110 px high, a staff space of 10 px; the arrow's tip is put at
// (50, 100) by what the pack knows.
const at = { x: 50, y: 100, space: 10 };
function ink(boxes: [x0: number, x1: number, y0: number, y1: number][] = []): Ink {
  const w = 100;
  const h = 110;
  const dark = new Uint8Array(w * h);
  for (const [x0, x1, y0, y1] of boxes) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) dark[y * w + x] = 1;
  return { w, h, x0: 0, y0: 0, per: 1, dark };
}

describe('the arrow of a guide, where the printed page is blank', () => {
  it('blank paper: where it was put, at its full length', () => {
    expect(roomFor(ink(), at)).toEqual({ ...at, length: 4.4 });
  });
  it('a note just above its place: it stands over that note', () => {
    const r = roomFor(ink([[45, 55, 85, 95]]), at);
    expect(r.y).toBe(82.5); // the first quarter of a space from which nothing is covered
    expect(r.length).toBe(4.4);
    expect(r.x).toBe(50);
  });
  it('little room between that note and a beam higher up: a shorter arrow', () => {
    expect(roomFor(ink([[45, 55, 85, 95], [0, 100, 50, 54]]), at)).toMatchObject({ y: 82.5, length: 2.6 });
    expect(roomFor(ink([[45, 55, 85, 95], [0, 100, 44, 48]]), at)).toMatchObject({ y: 82.5, length: 3.4 });
  });
  it('ink beside its shaft, clear of its head: not in its way', () => {
    expect(roomFor(ink([[70, 100, 0, 80], [0, 30, 0, 80]]), at)).toEqual({ ...at, length: 4.4 });
  });
  it('nothing blank within reach: near its note, where it covers the least', () => {
    const r = roomFor(ink([[0, 100, 0, 110]]), at);
    expect(r).toMatchObject({ y: 100, length: 2.6 });
    // a beam it cannot get over (more than four spaces up): it stays under it, short
    const under = roomFor(ink([[0, 100, 40, 75]]), at);
    expect(under.length).toBe(2.6);
    expect(under.y).toBeGreaterThanOrEqual(80);
  });
  it('a picture at another scale than the page, read from a corner that is not the page\'s', () => {
    // twice as fine, the piece starting at (20, 40) of the picture: the same note, at (90..110, 170..190)
    const fine: Ink = { w: 160, h: 180, x0: 20, y0: 40, per: 2, dark: new Uint8Array(160 * 180) };
    for (let y = 170 - 40; y < 190 - 40; y++) for (let x = 90 - 20; x < 110 - 20; x++) fine.dark[y * 160 + x] = 1;
    expect(roomFor(fine, at)).toMatchObject({ y: 82.5, length: 4.4 });
  });
  it('nothing read of the picture there: left where it was', () => {
    expect(roomFor({ w: 0, h: 0, x0: 0, y0: 0, per: 1, dark: new Uint8Array(0) }, at)).toEqual(at);
  });
});
