// The line of my voice used as the score in a rehearsal. A phone lying down shows the line alone,
// often silent: the choir sings, the singer follows on the line. While the music is stopped, at
// the bottom of the line: the page navigator (« p. 42 · mes. 59 »: touch it to go to a page or a
// measure, its arrows go to the start of a page), a scrollbar along the movement with its page
// turns, and at the right a large « Mesure suivante », pressed on each first beat to follow. In
// that view alone (styles.css › phone turned sideways). Where the pages turn is also marked on the
// line itself, at the same times (drawTurns), clear of the notes (clearOfInk). While the music
// plays, or is only paused by a note pressed in the line, none of it: the line is as it always was.
// With the tools in sight, the measure under the playhead is where « Lecture » starts: the line
// (or the scrollbar) moved by hand and let go takes the music to the start of that measure
// (asked on 19/12/2026: to choose where to start again from, with the line alone).
import { computed, signal } from '@preact/signals';
import type { RefObject } from 'preact';
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Movement } from '../pack/types';
import { heldNote, movement, musicOn, openMovement, seekParked, work } from '../state';
import { pageTurns, turnAt } from '../score/info';
import { GoTo } from './PageView';
import { tt } from '../i18n';
import { Icon } from './Icon';
import { useDismiss } from './popover';

/** The measure under the playhead (index in the movement's measures): where the music is, or
 *  where the line was moved by hand. Kept by Lane.tsx while the tools are shown. */
export const lookedMeasure = signal(0);
/** The line drawn: its movement, its length and the places where its pages turn (px). */
export const lineShape = signal<{ mv: Movement; len: number; turns: number[] } | null>(null);

/** The tools are on the screen (not only rendered: styles.css shows them in one view alone). Kept
 *  by LaneTools; read by Lane.tsx when the hand lets go of the line. */
export const toolsShown = signal(false);
/** The music stopped, as the tools see it: not on (nor between two movements, nor starting), nor
 *  paused by a note held in the line. The tools are there only then. */
export const lineStopped = computed(() => !musicOn.value && !heldNote.value?.resume);
/** A finger must move this far along the scrollbar (px) before it moves the line: one px of the
 *  bar is some 60 px of the line, more than enough to cross a barline. */
const BAR_SLACK_PX = 4;

/** What the tools ask of the line (Lane.tsx). */
export interface LineNav {
  /** The tools have just appeared: the line comes back to the music if it was moved by hand
   *  meanwhile (the navigator says where « Lecture » starts), the measure shown and the scrollbar
   *  are put in place. */
  shown: () => void;
  /** The measure shown and the scrollbar's thumb put in place (the bar changed its width). */
  look: () => void;
  /** The music (stopped) goes to time t of the movement shown; the line slides there. */
  go: (t: number) => void;
  /** The music goes one measure further than the one under the playhead. */
  next: () => void;
  /** The line is moved by hand, by dx px... */
  panBy: (dx: number) => void;
  /** ...or to put the point at `frac` of its length under the playhead. */
  lookAt: (frac: number) => void;
  /** ...and let go: the music goes to the start of the measure under the playhead. */
  settle: () => void;
  /** A hand takes the line or the bar: a move of the wheel not yet let go of is, first. */
  take: () => void;
}

export function LaneTools({ nav, thumb, lane }: { nav: LineNav; thumb: RefObject<HTMLDivElement | null>; lane: RefObject<HTMLElement | null> }) {
  const w = work.value;
  const mv = movement.value;
  const stopped = lineStopped.value;
  const [goto, setGoto] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(goto, box, () => setGoto(false));
  const pages = w?.pack.pages ?? [];
  const turns = useMemo(() => (mv ? pageTurns(pages, mv) : []), [pages, mv]);
  const root = useRef<HTMLDivElement>(null);
  // before they are painted: the navigator never shows, even for a frame, another measure than
  // the music's
  useLayoutEffect(() => {
    lane.current?.classList.toggle('lane-stopped', stopped); // the page turns on the line (styles.css)
    if (!stopped) {
      setGoto(false);
      return;
    }
    // shown or hidden by styles.css alone (another view, the track list, the work's sheet, the
    // screen turned): seen from their size, 0 while hidden. Their first look comes at once. The
    // scrollbar's width changes with the navigator's text: its thumb is put in place again.
    const el = root.current;
    const bar = el?.querySelector('.lt-bar');
    if (!el) return;
    let seen = false;
    const ro = new ResizeObserver((entries) => {
      const tools = entries.find((e) => e.target === el);
      const now = tools ? tools.contentRect.width > 0 : seen;
      if (now !== seen) {
        seen = now;
        toolsShown.value = now;
        if (now) return nav.shown(); // (the thumb with the rest)
      }
      if (seen && entries.some((e) => e.target === bar)) nav.look();
    });
    ro.observe(el);
    if (bar) ro.observe(bar);
    return () => {
      ro.disconnect();
      toolsShown.value = false;
    };
  }, [stopped, mv]);
  if (!w || !mv || !stopped) return null;
  const i = Math.max(0, Math.min(mv.measures.length - 1, lookedMeasure.value));
  const j = turnAt(turns, i);
  const turn = turns[j];
  const before = turn && i > turn.i ? turn : turns[j - 1];
  const after = turns[j + 1];
  const goTurn = (t: (typeof turns)[number] | undefined) => t && nav.go(mv.measures[t.i].t);
  // a page of another movement (« Aller à », page): that movement, from its first measure there
  const goPage = (k: number) => {
    const own = turns.find((t) => t.k === k);
    if (own) return nav.go(mv.measures[own.i].t);
    const b = pages[k]?.measures[0];
    const other = w.pack.movements.find((m) => m.id === b?.mv);
    const at = other?.measures.find((m) => parseInt(m.n, 10) === b!.n);
    if (!other || !at) return;
    openMovement(other.id);
    seekParked(at.t);
  };
  const shape = lineShape.value;
  const last = i >= mv.measures.length - 1;
  return (
    <div class="lane-tools" ref={root}>
      <div class="lt-nav-box" ref={box}>
        {goto && <GoTo pages={pages} at={turn?.k ?? 0} mv={mv} onPage={goPage} onMeasure={nav.go} onClose={() => setGoto(false)} />}
        <nav class="lt-nav" aria-label={tt('Pages et mesures de la ligne')}>
          {turns.length > 0 && (
            <button class="lt-turn" aria-label={before === turn ? tt('Début de la page {n}', { n: turn.page }) : tt('Page précédente')} title={before === turn ? tt('Début de la page {n}', { n: turn.page }) : tt('Page précédente')} disabled={!before} onClick={() => goTurn(before)}>
              <Icon name="chevron-left" size={20} />
            </button>
          )}
          <button class="lt-where" aria-haspopup="dialog" aria-expanded={goto} title={tt('Aller à une page ou à une mesure')} onClick={() => setGoto((g) => !g)}>
            {turn && (
              <>
                <span class="lt-page">p. {turn.page}</span>
                <span class="lt-sep" aria-hidden="true">
                  ·
                </span>
              </>
            )}
            <span class="lt-mes">{tt('mes.')}</span> <b class="lt-n">{mv.measures[i].n}</b>
          </button>
          {turns.length > 0 && (
            <button class="lt-turn" aria-label={tt('Page suivante')} title={after ? tt('Page suivante : {n}', { n: after.page }) : tt('Dernière page')} disabled={!after} onClick={() => goTurn(after)}>
              <Icon name="chevron-right" size={20} />
            </button>
          )}
        </nav>
      </div>
      <Scrollbar nav={nav} thumb={thumb} turns={shape?.mv === mv ? shape.turns.map((x) => x / Math.max(1, shape.len)) : []} />
      <button
        class="lt-next"
        aria-label={tt('Mesure suivante')}
        title={tt('Mesure suivante')}
        disabled={last}
        // at the touch, not at the release: pressed on the first beat, the line moves on it
        onPointerDown={(e) => {
          if (e.button !== 0 || last) return;
          e.preventDefault(); // no focus ring, no emulated mouse events
          nav.next();
        }}
        onClick={(e) => e.detail === 0 && nav.next()} // the keyboard (a touch was taken above)
      >
        <Icon name="measure-next" size={26} />
        <span>
          {tt('Mesure suivante').split(' ')[0]}
          <br />
          {tt('Mesure suivante').split(' ').slice(1).join(' ')}
        </span>
      </button>
    </div>
  );
}

/** Along the movement: the part of the line in sight (drag it, or touch the bar to go there) and
 *  the page turns. Let go, the music is at the measure then under the playhead. */
function Scrollbar({ nav, thumb, turns }: { nav: LineNav; thumb: RefObject<HTMLDivElement | null>; turns: number[] }) {
  const drag = useRef<number | null>(null);
  const from = useRef(0); // where the touch began
  const moved = useRef(false); // the line was moved by this touch (a touch on the thumb alone: not)
  const twoFingers = useRef(false); // another finger came down during this touch: nothing meant
  const track = useRef<HTMLDivElement>(null);
  const width = () => Math.max(1, track.current?.clientWidth ?? 1);
  const end = () => {
    if (drag.current === null) return;
    drag.current = null;
    // let go: the music to the measure under the playhead; two fingers: the line back to the music
    if (moved.current) (twoFingers.current ? nav.shown() : nav.settle());
    moved.current = false;
  };
  return (
    <div
      class="lt-bar"
      ref={track}
      role="presentation"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        nav.take();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        twoFingers.current = drag.current !== null;
        drag.current = from.current = e.clientX;
        if (!twoFingers.current) moved.current = false;
        // on the bar beside the thumb: that place comes under the playhead, then it is dragged
        if (!thumb.current?.contains(e.target as Node)) {
          const r = track.current!.getBoundingClientRect();
          nav.lookAt(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)));
          moved.current = true;
        }
      }}
      onPointerMove={(e) => {
        if (drag.current === null || e.clientX === drag.current) return;
        if (!moved.current && Math.abs(e.clientX - from.current) < BAR_SLACK_PX) return;
        const len = lineShape.value?.len ?? 0;
        nav.panBy((-(e.clientX - drag.current) * len) / width());
        drag.current = e.clientX;
        moved.current = true;
      }}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <div class="lt-track">
        {turns.map((f) => (
          <span class="lt-tick" style={{ left: `${f * 100}%` }} />
        ))}
        <div class="lt-thumb" ref={thumb} />
      </div>
    </div>
  );
}

/** Where the pages turn, on the line itself: « p. 42 » at the left of the barline the page
 *  starts at, at the height of the measure numbers (shown in the view of the line alone, on a
 *  screen lying down: styles.css). `x`, `y`: px in the line's drawing. */
/** The height of a « p. 42 » mark (px; styles.css › .lt-mark, its line-height). */
export const TURN_H = 17;

interface Ink {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** The top of a mark `h` px tall over [x0, x1]: at y0, the height of the measure numbers, or as
 *  much higher as it takes to cover nothing drawn there (a high note, its stem, a slur…: raised
 *  over one, it rises again over what it then meets), never above `ceiling`. */
export function clearOfInk(x0: number, x1: number, y0: number, h: number, inks: Ink[], ceiling = 0, gap = 2): number {
  let y = y0;
  for (let k = 0; k < 12; k++) {
    let top = Infinity;
    for (const b of inks) if (b.left < x1 && b.right > x0 && b.top < y + h && b.bottom > y) top = Math.min(top, b.top);
    if (top === Infinity) return y;
    if (top - gap - h <= ceiling) return ceiling; // no more room above: as high as it goes
    y = top - gap - h;
  }
  return y;
}

/** The marks of the page turns on the line: `right`, the right edge of each (left of the barline
 *  at x), `y` its top (clearOfInk). */
export function drawTurns(host: HTMLElement, marks: { x: number; right: number; y: number; page: number }[]) {
  host.querySelector(':scope > .lane-turns')?.remove();
  if (!marks.length) return;
  const box = document.createElement('div');
  box.className = 'lane-turns';
  box.setAttribute('aria-hidden', 'true');
  for (const m of marks) {
    const el = document.createElement('span');
    el.className = 'lt-mark';
    el.textContent = `p. ${m.page}`;
    el.style.cssText = `left:${m.right.toFixed(1)}px;top:${m.y.toFixed(1)}px`;
    box.appendChild(el);
  }
  host.appendChild(box);
}
