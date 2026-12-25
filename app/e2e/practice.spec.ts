// What a singer practises with, on the examples and on small archives: the sound that opens with the
// first sound and goes on with the phone locked, the line alone as the score of a rehearsal, the
// entry cues, a divided section, the zoom while paused, the menu of the end of the movement.
// And the promise made to those who already use the app: what they added before goes on as it was.
import { expect, test, type Page } from '@playwright/test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { readFileSync } from 'node:fs';
import { FIXTURES } from './setup';

const IMPORT = '__import__';
const KYRIE = 'Franz Schubert — Messe en sol — Kyrie';
const NS = 'pupitre-ouvert';
const lane = (page: Page) => expect(page.locator('.lane-svg > svg')).toBeAttached({ timeout: 20000 });
const laneLeft = (page: Page) => page.locator('.lane-svg').evaluate((e) => e.getBoundingClientRect().left);
const play = (page: Page) => page.locator('.play');
const start = async (page: Page) => {
  await play(page).click();
  await expect(play(page)).toHaveAttribute('aria-label', 'Pause');
};
const prefs = (page: Page) => page.evaluate((ns) => JSON.parse(localStorage.getItem(ns) ?? '{}'), NS);

async function ready(page: Page, work?: string) {
  await page.goto('/');
  await lane(page);
  if (work) {
    await page.locator('.work-select').selectOption({ label: work });
    await expect(page.locator('.track-rows .t-name', { hasText: 'Piano' })).toBeAttached({ timeout: 15000 });
    await lane(page);
  }
}
async function add(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }, title: string) {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.work-select').selectOption(IMPORT);
  await (await chooser).setFiles(file);
  await expect.poll(() => page.locator('.work-select').evaluate((s: HTMLSelectElement) => s.selectedOptions[0]?.textContent ?? '')).toContain(title);
  await lane(page);
}
/** Two successive equal readings. */
async function settled(read: () => Promise<number>) {
  let prev = NaN;
  await expect.poll(async () => {
    const v = await read();
    const same = v === prev;
    prev = v;
    return same;
  }).toBe(true);
  return prev;
}
/** An analyser beside the loudspeakers, the page's audio contexts and media elements, its timers held
 *  on request (a page in the background). Before the first page.goto. */
async function listen(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __hold: boolean; __ctxs: AudioContext[]; __els: HTMLAudioElement[]; __an?: AnalyserNode };
    w.__hold = false;
    w.__ctxs = [];
    w.__els = [];
    const AC = window.AudioContext;
    window.AudioContext = class extends AC {
      constructor(o?: AudioContextOptions) {
        super(o);
        w.__ctxs.push(this);
      }
    };
    const A = window.Audio;
    window.Audio = class extends A {
      constructor(src?: string) {
        super(src);
        w.__els.push(this);
      }
    } as typeof Audio;
    const si = window.setInterval.bind(window);
    window.setInterval = ((fn: (...a: unknown[]) => void, ms?: number, ...a: unknown[]) => si(() => !w.__hold && fn(...a), ms)) as typeof window.setInterval;
    const st = window.setTimeout.bind(window);
    window.setTimeout = ((fn: (...a: unknown[]) => void, ms?: number, ...a: unknown[]) =>
      st(function later() {
        if (w.__hold) st(later, 200);
        else fn(...a);
      }, ms)) as typeof window.setTimeout;
    const connect = AudioNode.prototype.connect as (this: AudioNode, ...a: unknown[]) => unknown;
    AudioNode.prototype.connect = function (this: AudioNode, ...a: unknown[]) {
      if (a[0] instanceof AudioDestinationNode) {
        const c = this.context as BaseAudioContext & { __an?: AnalyserNode };
        if (!c.__an) {
          c.__an = c.createAnalyser();
          c.__an.fftSize = 2048;
          w.__an = c.__an;
        }
        connect.call(this, c.__an);
      }
      return connect.apply(this, a);
    } as typeof AudioNode.prototype.connect;
  });
}
/** The level heard, about ten times a second for `ms` (on animation frames: the held timers do not stop it). */
const levels = (page: Page, ms: number) =>
  page.evaluate(async (ms) => {
    const an = (window as unknown as { __an: AnalyserNode }).__an;
    const wave = new Float32Array(an.fftSize);
    const out: number[] = [];
    const t0 = performance.now();
    let last = 0;
    while (performance.now() - t0 < ms) {
      await new Promise((r) => requestAnimationFrame(r));
      if (performance.now() - last < 100) continue;
      last = performance.now();
      an.getFloatTimeDomainData(wave);
      out.push(Math.sqrt(wave.reduce((s, v) => s + v * v, 0) / wave.length));
    }
    return out;
  }, ms);
const heard = (ls: number[]) => ls.filter((l) => l > 0.002).length / Math.max(1, ls.length);

test('no sound output before the first sound; ▶ opens it and the music is heard', async ({ page }) => {
  await listen(page);
  await ready(page);
  await page.waitForTimeout(1200);
  const outputs = () =>
    page.evaluate(() => {
      const w = window as unknown as { __ctxs: AudioContext[]; __els: HTMLAudioElement[] };
      return { ctxs: w.__ctxs.map((c) => c.state), loaded: w.__els.map((e) => !!e.src) };
    });
  expect(await outputs()).toEqual({ ctxs: ['suspended'], loaded: [false] });
  await start(page);
  expect(Math.max(...(await levels(page, 2500)))).toBeGreaterThan(0.01);
  expect(await outputs()).toEqual({ ctxs: ['running'], loaded: [true] });
});

test('the page’s timers held (a locked phone): the music goes on', async ({ page }) => {
  await listen(page);
  await ready(page, KYRIE);
  await start(page);
  await page.waitForTimeout(1000);
  await page.evaluate(() => ((window as unknown as { __hold: boolean }).__hold = true));
  const after = (await levels(page, 6000)).slice(25); // far beyond what was planned before
  await page.evaluate(() => ((window as unknown as { __hold: boolean }).__hold = false));
  expect(after.length).toBeGreaterThan(20);
  expect(heard(after)).toBeGreaterThan(0.8);
});

test('the end of the movement: one button, its menu, the choice kept', async ({ page }) => {
  await ready(page);
  const button = page.locator('.end-mode-btn');
  await expect(button).toHaveAttribute('aria-label', 'Fin du mouvement : Arrêt');
  await button.click();
  await page.locator('.end-menu').getByRole('radio', { name: 'À la fin du mouvement : le rejouer depuis le début' }).click();
  await expect(page.locator('.end-menu')).toHaveCount(0);
  await page.reload();
  await lane(page);
  await expect(button).toHaveAttribute('aria-label', 'Fin du mouvement : Boucle');
});

test('entry cues: off by default; on, a green note before my entry and an arrow on the page', async ({ page }) => {
  await ready(page, KYRIE);
  await expect(page.locator('.lane-guides')).toHaveCount(0);
  const cues = page.getByRole('switch', { name: 'Repères d’entrée' });
  await expect(cues).toHaveAttribute('aria-checked', 'false');
  await cues.click();
  await expect(page.locator('.lane-guides .lg-note').first()).toBeAttached();
  const names = await page.locator('.lane-guides .lg-from').allTextContents();
  for (const n of names) expect(['Soprano', 'Alto', 'Basse', 'Piano']).toContain(n); // (the tenor is mine)
  await expect.poll(async () => (await prefs(page)).guides).toBe(true);
  await cues.click();
  await expect(page.locator('.lane-guides')).toHaveCount(0);
});

test('a divided section: its two halves in the list of voices, the other one faded', async ({ page }) => {
  await ready(page);
  await add(page, `${FIXTURES}/divided.zip`, 'Pupitre divisé');
  await page.locator('.lane-voice').click();
  await expect(page.locator('.voice-menu [role="radio"]')).toHaveText(['Soprano 1', 'Soprano 2', 'Alto']);
  await page.locator('.voice-menu').getByRole('radio', { name: 'Soprano 2', exact: true }).click();
  await expect(page.locator('.lane-voice')).toHaveText('Soprano 2');
  const mv = JSON.parse(strFromU8(unzipSync(readFileSync(`${FIXTURES}/divided.zip`))['pack.json'])).movements[0];
  const faded = (id: string) => page.locator(`.lane-svg g.note[id="${id}"]`).evaluate((g) => g.classList.contains('not-mine'));
  const first = (div: number) => mv.notes.find((n: { div?: number }) => n.div === div).id;
  await expect.poll(() => faded(first(1))).toBe(true);
  expect(await faded(first(2))).toBe(false);
  await start(page);
  await page.waitForTimeout(600);
  await play(page).click();
});

test('an archive made before all this, a recording and settings kept from then: everything goes on as it was', async ({ page }) => {
  // the same work as the kit of November made it: none of the fields added since
  const files = unzipSync(readFileSync(`${FIXTURES}/divided.zip`));
  const pack = JSON.parse(strFromU8(files['pack.json']));
  for (const mv of pack.movements) for (const n of mv.notes) delete n.div;
  expect(JSON.stringify(pack)).not.toMatch(/"(div|head|app|defaultMovement)"/);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // the settings of that time, a part named as a soloist among them (it must not be taken for another)
  await page.addInitScript((ns) => {
    if (!localStorage.getItem(ns)) localStorage.setItem(ns, JSON.stringify({ part: 'A', rate: 0.8, laneSize: 2, endMode: 'loop', recOn: true, sound: 9 }));
  }, NS);
  await ready(page);
  await add(page, { name: 'ancienne.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync({ ...files, 'pack.json': strToU8(JSON.stringify(pack)) })) }, 'Pupitre divisé');
  await expect(page.locator('.lane-voice')).toHaveText('Alto');
  // a recording as it was kept then (no `base`)
  await page.evaluate(async (ns) => {
    const db = await new Promise<IDBDatabase>((r) => {
      const q = indexedDB.open(ns);
      q.onsuccess = () => r(q.result);
    });
    const store = db.objectStoreNames[0];
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put({ v: 1, sr: 24000, pcm: new Int16Array(24000 * 3).fill(500).buffer, startSt: 8000, rate: 0.8, at: Date.UTC(2026, 10, 25), durMs: 3000, part: 'A' }, 'take:layout-divided:m1');
    await new Promise((r) => (tx.oncomplete = r));
    db.close();
  }, NS);
  await page.reload();
  await lane(page);
  await expect(page.locator('.rec-info')).toContainText('mes. 3'); // 8 s at 60 to the quarter: the third measure
  await expect(page.locator('.lane-voice')).toHaveText('Alto');
  await expect(page.locator('.end-mode-btn')).toHaveAttribute('aria-label', 'Fin du mouvement : Boucle');
  expect(await prefs(page)).toMatchObject({ part: 'A', rate: 0.8, laneSize: 2, endMode: 'loop', recOn: true });
  // whole sections, as before; nothing faded
  await page.locator('.lane-voice').click();
  await expect(page.locator('.voice-menu [role="radio"]')).toHaveText(['Soprano', 'Alto']);
  await page.locator('.voice-menu').getByRole('radio', { name: 'Soprano' }).click();
  await lane(page);
  await expect(page.locator('.not-mine')).toHaveCount(0);
  const left = await laneLeft(page);
  await start(page);
  await expect.poll(() => laneLeft(page), { timeout: 10000 }).toBeLessThan(left - 10);
  expect(errors).toEqual([]);
});

test.describe('a phone lying down: the line alone', () => {
  test.use({ viewport: { width: 780, height: 360 }, hasTouch: true, isMobile: true });

  async function swipe(page: Page, y: number, x0: number, x1: number) {
    const cdp = await page.context().newCDPSession(page);
    const go = (type: string, x?: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] });
    await go('touchStart', x0);
    for (let k = 1; k <= 10; k++) await go('touchMove', x0 + ((x1 - x0) * k) / 10);
    await go('touchEnd');
  }

  test('stopped: « Mesure suivante », and the measure the line is left at is where it plays from', async ({ page }) => {
    await ready(page);
    const n = page.locator('.lt-n');
    await expect(page.locator('.lt-where')).toHaveText(/^p\. 8\s*·\s*mes\. 1$/);
    await page.locator('.lt-next').tap();
    await expect(n).toHaveText('2');
    await settled(() => laneLeft(page));
    const drawing = (await page.locator('.lane-svg > svg').boundingBox())!;
    const box = (await page.locator('.lane').boundingBox())!;
    await swipe(page, Math.min(drawing.y + drawing.height + 12, box.y + box.height - 80), 600, 200);
    await settled(() => laneLeft(page));
    const seen = Number(await n.textContent());
    expect(seen).toBeGreaterThan(2);
    await start(page);
    await expect(page.locator('.lane-tools')).toHaveCount(0);
    await page.waitForTimeout(400);
    await play(page).click();
    await expect(page.locator('.lane-tools')).toBeVisible();
    const after = Number(await n.textContent());
    expect(after).toBeGreaterThanOrEqual(seen);
    expect(after).toBeLessThanOrEqual(seen + 1);
  });
});

test.describe('an upright phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('paused, pages turned: a pinch enlarges the page on the screen, it does not go back to the music’s', async ({ page }) => {
    await ready(page);
    await page.locator('.pn-turn, .page-nav button[aria-label="Page suivante"]').last().tap();
    const shown = () => page.locator('.sheet img').first().getAttribute('alt');
    await expect.poll(shown).toBe('Page 9');
    await page.waitForTimeout(4500); // (the page of the music came back from four seconds on)
    const box = (await page.locator('.pages').boundingBox())!;
    const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
    const cdp = await page.context().newCDPSession(page);
    const fingers = (d: number) => [{ x: cx - d, y: cy, id: 1 }, { x: cx + d, y: cy, id: 2 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(30) });
    for (let k = 1; k <= 10; k++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(30 + 3 * k) });
      await page.waitForTimeout(40);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.locator('.pages')).toHaveClass(/zoomed/);
    await page.waitForTimeout(800);
    expect(await shown()).toBe('Page 9');
  });
});
