// The followed voice on one endless line that scrolls under a fixed playhead, with its lyrics.
// Touch a note to hear it (a tap plays it briefly, a long press holds it): the music pauses and
// resumes when you let go. Drag the line to look back: following resumes a few seconds later.
// A screen lying down showing the line alone has, while the music is stopped, the tools of a
// rehearsal at its bottom (LaneTools) and the page turns marked on the line; there the line moved
// by hand and let go takes the music with it (« Lecture » starts from the measure shown).
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { effect } from '@preact/signals';
import { airySyllables, filterMei } from '../score/meiFilter';
import { lineOptions, renderer } from '../score/renderer';
import { ARPEGGIO_S, between, dividedParts, followPart, guides, holdNotes, heldNote, lyricVerses, movement, musicOn, myHalf, myPart, playing, position, prefs, releaseNote, seekParked, startFrom, voiceName, work, type Half } from '../state';
import { drawGuides } from './laneGuides';
import { useDismiss } from './popover';
import { LA_HZ, noteName } from '../audio/notes';
import type { LoadedPack, Movement, PackNote, Part } from '../pack/types';
import { measureIndexAt, ticker } from './timing';
import { upperBound } from '../util/search';
import { Icon } from './Icon';
import { phoneLayout, reducedMotion, sidewaysScreen } from './media';
import { clefAt, clefWords, fifthsOf, keyNameAt, pageTurns, shortKeyName, signatureWords, keyLabel } from '../score/info';
import { forward, measureUnder, xAt, type Pt } from './lineMap';
import { clearOfInk, drawTurns, LaneTools, lineShape, lineStopped, lookedMeasure, toolsShown, TURN_H, type LineNav } from './LaneTools';
import { ClefGlyph, SignatureGlyph } from './Glyph';
import { now } from './now';
import { NS } from '../site';
import { lang, tt } from '../i18n';
import { syllablesSung, type Slot } from './syllables';

export const LANE_SCALES = [38, 46, 56];
const PLAYHEAD = 0.3; // share of the width left of the playhead
const MANUAL_MS = 3500; // after the user moved the line, following waits this long
const TAP_MS = 170; // touch: shorter than this without moving = a tap, longer = a hold
const RESIZE_MS = 200; // the line is rendered again this long after the last change of its size (taps ~200 ms apart)
const STEP_MS = 300; // « Mesure suivante », a page, « Aller à »: the line slides there this fast (a screen at most)
const TOOLS_PX = 76; // the height the rehearsal tools take at the bottom of the line (styles.css › .lane-tools)
const WHEEL_END_MS = 350; // a wheel or a trackpad moving the line: stopped this long, it is let go of
const DRAG_PX = 8; // a finger moved further along the line moved it on purpose (less: a slip)
let filtered: { w: LoadedPack; key: string; mei: string } | null = null; // the last filtered MEI (one voice)

// Wide screens: the pages take the height that the line leaves them. Before its first drawing the
// line takes the height it had the last time it was this one (same movement, voice, size): the
// pages do not open larger and shrink a moment later.
const HEIGHT_KEY = `${NS}-line-height`;
function lastHeight(key: string): number {
  try {
    const [k, h] = JSON.parse(localStorage.getItem(HEIGHT_KEY) ?? '[]');
    return k === key && h > 0 ? h : 0;
  } catch {
    return 0;
  }
}
function keepHeight(key: string, h: number) {
  try {
    localStorage.setItem(HEIGHT_KEY, JSON.stringify([key, h]));
  } catch {
    /* private mode */
  }
}
interface Index {
  pts: Pt[];
  els: Map<string, Element>;
  mEls: Map<string, Element>; // the line's measures, by id
  mine: PackNote[];
  byEl: Map<string, PackNote>;
  xs: Map<string, number>; // centre of each note's head, px from the left of the line
  on: Map<Element, Element | null>; // the notes (and syllables) lit now, each with its coloured copy (see light())
  hi: Element | null; // where the coloured copies go (null: the notes themselves are coloured)
  mv: Movement; // the movement it was built for
  syl: Map<PackNote, Element[]>; // the syllables sung while each of my notes sounds (ui/syllables.ts)
}

/** What a page-turn mark must not cover on the line: the notes and all that goes with them. */
const INK = '.notehead, .stem, .flag, .beam, .accid, .dots, .ledgerLines, .rest, .mRest, .tie, .slur, .artic, .fermata, .tuplet, .tupletNum, .dynam, .hairpin, .dir, .tempo, .mNum, .syl';
let measurer: CanvasRenderingContext2D | null = null;
/** The width of a page-turn mark (styles.css › .lt-mark: bold 12 px, 5 px of padding each side). */
function markWidth(text: string): number {
  measurer ??= document.createElement('canvas').getContext('2d');
  const font = getComputedStyle(document.documentElement).getPropertyValue('--font').trim() || 'sans-serif';
  if (!measurer) return text.length * 7.5 + 10;
  measurer.font = `700 12px ${font}`;
  return Math.ceil(measurer.measureText(text).width) + 10;
}

export function Lane() {
  const w = work.value;
  const mv = movement.value;
  const me = myPart.value;
  const half = myHalf.value; // where the work divides my section: the half I sing
  const size = Math.max(0, Math.min(2, prefs.value.laneSize));
  const verses = lyricVerses.value;
  const scroller = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready'>('loading');
  const index = useRef<Index | null>(null);
  const userScrollAt = useRef(0);
  const pendingBuild = useRef(false);
  const pendingGuides = useRef(false); // the guide notes changed while the line was not displayed
  const laneWidth = useRef(0); // the line's visible width, kept by the ResizeObserver (never read from the layout while playing)
  const entryRef = useRef<HTMLButtonElement>(null);
  const entryAt = useRef(-1); // where a touch on the entry text takes the music: a measure before my entry
  const section = useRef<HTMLElement>(null);
  const drawnBottom = useRef(0); // the bottom of the drawing (lyrics included), px from the top of the line's place
  // the rehearsal tools take some 70 px at the bottom of the line: where the drawing leaves less,
  // the scrollbar, which would lie over the music at the playhead, steps aside (styles.css)
  const fitTools = () => {
    const sc = scroller.current;
    if (sc && sc.clientHeight > 0) section.current?.classList.toggle('tools-tight', sc.clientHeight - drawnBottom.current < TOOLS_PX);
  };

  // measure as soon as the line becomes visible again (phones: the track list may hide it)
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      laneWidth.current = el.clientWidth;
      fitTools();
      if (pendingBuild.current && el.clientWidth > 0 && host.current?.firstElementChild) {
        pendingBuild.current = false;
        build();
      } else if (pendingGuides.current && el.clientWidth > 0) showGuides(true);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // the breath before the next movement (« Enchaîner »): the Verovio worker, stopped while idle,
  // starts now, so the next line is not kept waiting for it
  const breath = between.value && prefs.value.endMode === 'next';
  useEffect(() => {
    if (breath && !document.hidden) renderer().warm();
  }, [breath]);

  // render the followed staff as one line
  const renderedSize = useRef(size);
  useEffect(() => {
    if (!w || !mv) return;
    let ok = true;
    setStatus('loading');
    index.current = null;
    pendingBuild.current = false;
    const render = async () => {
      const staves = mv.parts.find((p) => p.id === me)?.staves ?? [];
      // the filtered MEI (DOMParser + serialisation of a 2 MB document, on the main thread) is
      // kept: changing only the size of the line renders it again without filtering again
      const key = `${w.pack.id}|${mv.id}|${staves.join('.')}|${verses?.join(',') ?? ''}`;
      const wide = !phoneLayout();
      if (wide && host.current && !host.current.firstElementChild) host.current.style.minHeight = `${lastHeight(`${key}|${size}`)}px`;
      if (filtered?.w !== w || filtered.key !== key) filtered = { w, key, mei: airySyllables(filterMei(await w.getFile(mv.mei), staves, verses)) };
      const svg = await renderer().line(filtered.mei, lineOptions(LANE_SCALES[size], staves.length, phoneLayout()));
      if (!ok || !host.current) return;
      host.current.innerHTML = svg;
      host.current.style.minHeight = '';
      if (wide) keepHeight(`${key}|${size}`, host.current.offsetHeight);
      if (scroller.current && scroller.current.clientWidth > 0) build();
      else pendingBuild.current = true;
      setStatus('ready');
    };
    // a page in the background (a phone locked in a pocket, « Enchaîner » going on to the next
    // movement): the line is drawn when the page is seen again. Nothing to see meanwhile, and the
    // drawing (the MEI filtered on the main thread, the Verovio worker started again: ≈ 40 MB)
    // is the heaviest work of a change of movement, at the moment when the music must go on
    const shown = () => {
      if (document.hidden) return;
      document.removeEventListener('visibilitychange', shown);
      void render().catch((e) => console.warn('lane', e));
    };
    const run = () => {
      if (!ok) return;
      if (document.hidden) document.addEventListener('visibilitychange', shown);
      else shown();
    };
    // a new size: wait for the last of a few quick taps on « A A A » (a render takes 0.2-0.7 s
    // in the worker and cannot be cancelled there)
    const resized = renderedSize.current !== size;
    renderedSize.current = size;
    let timer = 0;
    if (resized) timer = window.setTimeout(run, RESIZE_MS);
    else run();
    return () => {
      ok = false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [w, mv?.id, me, size, verses?.join(',')]);

  // the other half of my section chosen: the same drawing, other notes mine
  const builtHalf = useRef(half);
  useEffect(() => {
    if (builtHalf.current === half) return;
    builtHalf.current = half;
    if (!index.current || index.current.mv !== movement.value) return; // being drawn: build() will
    if (scroller.current && scroller.current.clientWidth > 0) build();
    else pendingBuild.current = true;
  }, [half]);

  function build() {
    const h = host.current!;
    const m = movement.value!;
    // what the last build lit goes out (without an overlay, the line's own elements were coloured)
    for (const [el, copy] of index.current?.on ?? []) {
      if (copy) copy.remove();
      else el.classList.remove('on');
    }
    const base = h.getBoundingClientRect();
    // where a note "starts" on the line: the left edge of its symbol (accidental included), and
    // that of its head alone
    const leftOf = (el: Element) => {
      let x = Infinity;
      let head = Infinity;
      el.querySelectorAll('.notehead, .accid').forEach((g) => {
        const r = g.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return; // implied accidentals render empty
        x = Math.min(x, r.left);
        if (g.classList.contains('notehead')) head = Math.min(head, r.left);
      });
      if (x === Infinity) x = el.getBoundingClientRect().left;
      if (head === Infinity) head = x;
      return { x: x - base.left, head: head - base.left };
    };
    const els = new Map<string, Element>();
    h.querySelectorAll('g.note').forEach((g) => els.set(g.id, g));
    // where my section divides, my notes are my half's: lit, pressed, my entries; the other
    // half's stay drawn, faded (styles.css › .not-mine), and still mark the time on the line.
    // A staff sung by two parts (the people's sopranos and altos, Berlioz): the other part's
    // notes are drawn on it too, as printed, faded the same way.
    const part = m.notes.filter((n) => n.part === myPart.value).sort((a, b) => a.t - b.t);
    const half = myHalf.value;
    const mine = half ? part.filter((n) => !n.div || n.div === half) : part;
    const mineIds = new Set(mine.flatMap((n) => n.ids ?? [n.id]));
    const others = new Set<Element>();
    for (const n of m.notes) {
      for (const id of n.ids ?? [n.id]) {
        const g = mineIds.has(id) ? undefined : els.get(id);
        if (g) others.add(g);
      }
    }
    fadeNotMine(h, [...others]);
    const byEl = new Map<string, PackNote>();
    for (const n of mine) for (const id of n.ids ?? [n.id]) byEl.set(id, n);
    const pts: Pt[] = [];
    // the first beat of each measure sits on its barline (as on the printed page)
    const mEls = new Map<string, Element>();
    h.querySelectorAll('g.measure').forEach((g) => mEls.set(g.id, g));
    const starts = new Set<number>();
    m.measures.forEach((ms, i) => {
      const el = mEls.get(ms.id);
      if (!el) return;
      const staff = el.querySelector('g.staff') ?? el;
      let x = staff.getBoundingClientRect().left - base.left;
      // a measure opening with clef / key / time signature: start after them. Only those standing
      // before its first note or rest: a clef changing within the measure (a pianist's hand) or at
      // its end put the first beat after itself, and the line stood still until the next barline
      let first = Infinity;
      el.querySelectorAll('.notehead, .rest, .mRest').forEach((g) => {
        const r = g.getBoundingClientRect();
        if (r.width > 0) first = Math.min(first, r.left - base.left);
      });
      let after = -Infinity;
      el.querySelectorAll('.clef, .keySig, .meterSig, .mensur').forEach((g) => {
        const r = g.getBoundingClientRect();
        if (r.left - base.left < first) after = Math.max(after, r.right - base.left);
      });
      if (after > x) x = after + 4;
      else if (i > 0) x += 1;
      pts.push({ t: ms.t, x });
      starts.add(ms.t);
    });
    const xs = new Map<string, number>();
    const chords = new Map<number, { x: number; head: number }>();
    for (const n of part) {
      const el = els.get(n.id);
      if (!el) continue;
      const r = (el.querySelector('.notehead') ?? el).getBoundingClientRect();
      xs.set(n.id, r.left + r.width / 2 - base.left);
      if (starts.has(n.t)) continue; // beat 1: the barline
      if (n.moved) continue; // not played where it is drawn: its head says nothing of the time
      // the notes starting together (a chord, both hands, two voices on a staff): one point, the
      // leftmost, as the playing line already had it (follow() keeps the first); xAt, where the
      // line stands while stopped, took the rightmost (up to 30 px further)
      const { x, head } = leftOf(el);
      const c = chords.get(n.t);
      chords.set(n.t, c ? { x: Math.min(c.x, x), head: Math.min(c.head, head) } : { x, head });
    }
    for (const [t, c] of chords) pts.push({ t, ...c });
    pts.sort((a, b) => a.t - b.t || a.x - b.x);
    forward(pts);
    // the end of the music: the final barline (the line stops there, not further on)
    const lastEl = mEls.get(m.measures[m.measures.length - 1]?.id ?? '');
    const lastX = pts[pts.length - 1]?.x ?? 0;
    const endX = lastEl ? (lastEl.querySelector('g.staff') ?? lastEl).getBoundingClientRect().right - base.left : lastX + 200;
    pts.push({ t: m.durationMs, x: Math.max(lastX, endX) });
    // where the pages turn: « p. 42 » left of the barline of the first measure of each page after
    // the first, at the height of the measure numbers, or higher where a note, a stem or a slur
    // would be under it (shown in the view of the line alone)
    const marks: { x: number; right: number; y: number; page: number }[] = [];
    const ceiling = (section.current?.getBoundingClientRect().top ?? base.top) + 2 - base.top;
    for (const turn of pageTurns(work.value?.pack.pages ?? [], m).slice(1)) {
      const el = mEls.get(m.measures[turn.i]?.id ?? '');
      if (!el) continue;
      const staff = (el.querySelector('g.staff') ?? el).getBoundingClientRect();
      const num = el.querySelector('.mNum')?.getBoundingClientRect();
      const x = staff.left - base.left;
      const y0 = (num && num.height > 0 ? num.top : staff.top - 20) - base.top;
      // its right edge 5 px left of the barline, and of its own measure's number (which may begin
      // a little before the barline)
      const right = Math.min(x - 5, num && num.width > 0 ? num.left - base.left - 3 : Infinity);
      // what is drawn under it: the measures it may reach (that number aside)
      const w = markWidth(`p. ${turn.page}`);
      const inks: { left: number; right: number; top: number; bottom: number }[] = [];
      for (let k = Math.max(0, turn.i - 3); k <= turn.i; k++) {
        mEls.get(m.measures[k]?.id ?? '')?.querySelectorAll(INK).forEach((g) => {
          if (k === turn.i && g.classList.contains('mNum')) return;
          const r = g.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) inks.push({ left: r.left - base.left, right: r.right - base.left, top: r.top - base.top, bottom: r.bottom - base.top });
        });
      }
      marks.push({ x, right, y: clearOfInk(right - w, right, y0, TURN_H, inks, ceiling), page: turn.page });
    }
    drawTurns(h, marks);
    lineShape.value = { mv: m, len: Math.max(lastX, endX), turns: marks.map((k) => k.x) };
    let bottom = 0;
    mEls.forEach((el) => (bottom = Math.max(bottom, el.getBoundingClientRect().bottom)));
    drawnBottom.current = bottom - (scroller.current?.getBoundingClientRect().top ?? base.top);
    fitTools();
    index.current = { pts, els, mEls, mine, byEl, xs, on: new Map(), hi: overlay(h), mv: m, syl: sungSyllables(mine, els) };
    showGuides(true);
  }

  // « Repères d'entrée »: the guide notes drawn over the line, once it is built and whenever the
  // list changes (the setting turned on or off, in Réglages); nothing while the setting is off.
  // `seen`: the line is known to be displayed. On a phone the settings stand in its place: it is
  // drawn when the line comes back (it cannot be measured meanwhile).
  const guideList = guides.value;
  function showGuides(seen = false) {
    const idx = index.current;
    const h = host.current;
    pendingGuides.current = false;
    if (!idx || !h || idx.mv !== movement.value) return; // not built yet: build() draws them
    if (!seen && laneWidth.current === 0) {
      pendingGuides.current = true;
      return;
    }
    try {
      drawGuides(h, idx.mv, guides.peek(), idx.els, idx.mEls, (t) => xAt(idx.pts, t));
    } catch (e) {
      console.warn('guides', e); // never at the cost of the line
    }
  }
  useEffect(() => showGuides(), [guideList]);

  // follow the music. The line glides on the compositor (a Web Animation of its transform built
  // from the time -> x map): no layout, paint or scroll on the main thread at each frame, so it
  // stays fluid on a phone. Each frame only checks the drift against the audio clock (rarely
  // corrected), which notes sound, and the entry text; the DOM is touched only when they change.
  useEffect(() => {
    let lastSt = -1;
    let lastIdx: Index | null = null;
    let anim: Animation | null = null;
    let width = 0;
    let drift = 0;
    let wasManual = false;
    let wasPlaying = false;
    let frozenAt = 0; // score time shown while the user looks around
    let unseen = false; // the line is not displayed
    let entryKey = ''; // the entry text, worked out once per measure (it reads the header's layout)
    let entryTxt = '';
    const tick = (): number => {
      const idx = index.current;
      const sc = scroller.current;
      const h = host.current;
      if (!idx || !sc || !h) return 100;
      const st = position();
      const isPlaying = playing.value;
      let moved = st !== lastSt;
      // the width comes from the ResizeObserver: reading it from the layout here made the browser
      // bring the running animations up to date on the main thread at every look (a main frame each)
      const cw = laneWidth.current;
      // not displayed (the track list in its place, or the page alone): shown again, its texts
      // are worked out anew, for its real width
      if (cw === 0) unseen = true;
      else if (unseen) {
        unseen = false;
        lastSt = -1;
        moved = true;
      }
      if (idx !== lastIdx || (cw > 0 && cw !== width)) {
        lastIdx = idx;
        width = cw;
        anim?.cancel();
        anim = follow(h, idx.pts, cw * PLAYHEAD, movement.value?.durationMs ?? 1);
        anim.currentTime = st;
        lastSt = -1;
        moved = true; // a new line (another movement or part): its entry text is computed at once
      }
      if (!anim) return 100;
      const from = glide.current;
      if (from !== null) {
        // a place asked for while the music is stopped (« Mesure suivante », a page, « Aller
        // à »): the line slides there from the place seen under the playhead, a screen at most
        // (further, it is there at once)
        glide.current = null;
        wasManual = false;
        frozen.current = null;
        anim.currentTime = st;
        const d = xAt(idx.pts, st) - from;
        const el = pan.current;
        if (el && Math.abs(d) <= cw * 1.5 && !reducedMotion()) {
          panTo(d, false);
          void getComputedStyle(el).transform; // the slide starts from the place seen
          panTo(0, true, STEP_MS);
        } else panTo(0, false);
        moved = true;
      }
      const manualLeft = MANUAL_MS - (Date.now() - userScrollAt.current);
      const manual = manualLeft > 0;
      if (manual) {
        if (!wasManual) {
          wasManual = true;
          frozenAt = Number(anim.currentTime ?? st);
          frozen.current = frozenAt;
          anim.pause();
        }
      } else if (wasManual && (isPlaying || moved)) {
        // back to following: glide from where the user left the line
        wasManual = false;
        frozen.current = null;
        panTo(offset.current + xAt(idx.pts, st) - xAt(idx.pts, frozenAt), false);
        panTo(0, true);
        anim.currentTime = st;
      }
      if (!wasManual) {
        if (isPlaying) {
          const rate = prefs.value.rate || 1;
          if (anim.playbackRate !== rate) anim.playbackRate = rate;
          if (anim.playState === 'running') {
            const off = Number(anim.currentTime) - st;
            if (Math.abs(off) > 250) {
              // a jump in the music: wait there until it is heard again
              anim.pause();
              anim.currentTime = st;
            } else if (moved) {
              // the audio clock moves in steps: smooth the difference, correct only a real drift
              drift = drift * 0.9 + off * 0.1;
              if (Math.abs(drift) > 30) {
                anim.currentTime = st;
                drift = 0;
              }
            }
          } else if (moved && wasPlaying) {
            // start with the music, once it is really heard
            anim.currentTime = st;
            anim.play();
            drift = 0;
          } else if (moved) anim.currentTime = st;
        } else {
          if (anim.playState === 'running') anim.pause();
          if (moved) anim.currentTime = st;
        }
      }
      wasPlaying = isPlaying;
      lastSt = st;
      if (moved && !isPlaying) look(); // the rehearsal tools: the measure under the playhead
      // sounding notes (also when paused: the note under the playhead); `upper` = first note
      // starting after st, found by binary search: a few steps per frame whatever the length
      const mine = idx.mine;
      const upper = upperBound(mine, st, byT);
      let singing = false;
      let changed = false;
      const now = new Set<Element>();
      for (let i = upper - 1, k = 0; i >= 0 && k < 8; i--, k++) {
        const n = mine[i];
        if (n.t + n.d > st) {
          singing = true;
          if (isPlaying) {
            for (const id of n.ids ?? [n.id]) {
              const el = idx.els.get(id);
              if (el) {
                now.add(el);
                if (!idx.on.has(el)) changed = true;
              }
            }
            // its syllable, lit for as long as it is sung (the same element from note to note
            // of a melisma: its copy stays, nothing flickers)
            for (const v of idx.syl.get(n) ?? []) {
              now.add(v);
              if (!idx.on.has(v)) changed = true;
            }
          }
        }
      }
      if (changed || now.size !== idx.on.size) {
        for (const [el, copy] of idx.on) {
          if (now.has(el)) continue;
          if (copy) copy.remove();
          else el.classList.remove('on');
          idx.on.delete(el);
        }
        for (const el of now) if (!idx.on.has(el)) idx.on.set(el, light(idx.hi, el, idx.syl.size > 0));
      }
      // during a real rest (at least a measure long): when do I come in? (text updated on change only)
      // the index's own movement: just after a change of movement the line of the new one is not
      // built yet, its notes and measures must not be mixed with the old ones (an error in Safari)
      const m = idx.mv;
      if (entryRef.current && m === movement.value && (moved || isPlaying)) {
        let txt = '';
        if (!singing) {
          const next = mine[upper];
          if (next) {
            const cur = measureIndexAt(m, st);
            const len = (m.measures[cur + 1]?.t ?? m.durationMs) - m.measures[cur].t;
            const k = next.m - cur;
            const nn = m.measures[next.m].n;
            if (next.t - st >= len * 0.95) {
              // the line's own width: a phone lying down gives it the screen or half of it
              const key = `${nn}:${k}:${cw}:${lang.value}`;
              if (key !== entryKey && cw > 0) {
                entryKey = key;
                entryTxt = entryText(entryRef.current, nn, k);
              }
              txt = entryTxt;
              entryAt.current = m.measures[Math.max(0, next.m - 1)].t;
            }
          } else if (mine.length) txt = tt('Fin de la partie');
        }
        if (entryRef.current.textContent !== txt) {
          entryRef.current.textContent = txt;
          const go = txt !== '' && txt !== tt('Fin de la partie'); // an entry to come: the label goes there
          entryRef.current.disabled = !go;
          entryRef.current.title = go ? tt('Aller une mesure avant mon entrée') : '';
        }
      }
      // next look: at the next change (a note starts or ends, a new measure), or soon to check
      // the drift; quickly while the music is about to start
      if (!isPlaying) return 100;
      if (anim.playState !== 'running' && !wasManual) return 16;
      let next = mine[upper]?.t ?? Infinity;
      for (let i = upper - 1, k = 0; i >= 0 && k < 8; i--, k++) {
        const e = mine[i].t + mine[i].d;
        if (e > st && e < next) next = e;
      }
      if (m) {
        const nm = m.measures[measureIndexAt(m, st) + 1];
        if (nm && nm.t > st && nm.t < next) next = nm.t;
      }
      let delay = (next - st) / (prefs.value.rate || 1) + 2;
      if (manual) delay = Math.min(delay, manualLeft + 5);
      return delay;
    };
    const stop = ticker(tick);
    tickNow.current = stop.now;
    return () => {
      stop();
      tickNow.current = () => {};
      anim?.cancel();
    };
  }, []);

  // looking around: the line is moved by hand on top of the following (an offset in px)
  const pan = useRef<HTMLDivElement>(null);
  const offset = useRef(0);
  const panTo = (x: number, glide: boolean, ms = 500) => {
    offset.current = x;
    const el = pan.current;
    if (!el) return;
    el.style.transition = glide && !reducedMotion() ? `transform ${ms}ms ease-out` : 'none';
    el.style.transform = x ? `translateX(${x}px)` : '';
  };
  const panBy = (dx: number) => {
    const idx = index.current;
    const h = host.current;
    const sc = scroller.current;
    if (!idx || !h || !sc) return;
    userScrollAt.current = Date.now();
    // the line sliding onto a barline (a settle, « Mesure suivante »: 0.3 s) is taken where it is
    // seen, not where it goes: several swipes in a row do not make it jump
    if (toolsShown.peek()) catchUp();
    // keep some of the line under the playhead
    const r = h.getBoundingClientRect();
    const s = sc.getBoundingClientRect();
    const head = s.left + sc.clientWidth * PLAYHEAD;
    const min = head - r.right; // the end of the line at the playhead
    const max = head - r.left; // its start at the playhead
    const d = Math.max(min, Math.min(max, dx));
    panTo(offset.current + d, false);
    look();
  };

  /** A slide of the line under way (a CSS transition of its offset) stopped where it is seen. */
  function catchUp() {
    const el = pan.current;
    if (!el || !el.style.transition || el.style.transition === 'none') return;
    const m = /^matrix\(([^)]*)\)$/.exec(getComputedStyle(el).transform);
    const x = m ? Number(m[1].split(',')[4]) : 0;
    if (Number.isFinite(x)) panTo(x, false);
  }

  // ----- the rehearsal tools (LaneTools: a screen lying down, the line alone, the music stopped) -----
  const frozen = useRef<number | null>(null); // the score time the line was left at, moved by hand
  const glide = useRef<number | null>(null); // a place asked for: the line's x seen under the playhead before
  const tickNow = useRef<() => void>(() => {});
  const thumb = useRef<HTMLDivElement>(null);
  /** The line's x under the playhead: where the music is, or where the line was moved by hand. */
  const lookedX = (idx: Index) => xAt(idx.pts, frozen.current ?? position()) - offset.current;
  /** The measure under the playhead (a barline a few px ahead of it counts as under it: lineMap ›
   *  measureUnder). */
  const lookedIndex = (idx: Index) => (offset.current ? measureUnder(idx.pts, idx.mv, lookedX(idx)) : measureIndexAt(idx.mv, frozen.current ?? position()));
  /** The tools shown say where the line is: the measure under the playhead, the scrollbar's thumb
   *  (the part of the line in sight). Nothing is read from the layout but the bar's width. */
  function look() {
    const idx = index.current;
    if (!idx || idx.mv !== movement.value || playing.value) return;
    lookedMeasure.value = lookedIndex(idx);
    const th = thumb.current;
    const len = lineShape.value?.mv === idx.mv ? lineShape.value.len : 0;
    const bar = th?.parentElement?.clientWidth ?? 0;
    if (!th || len <= 0 || bar <= 0) return;
    const cw = laneWidth.current;
    const x = lookedX(idx);
    const a = Math.max(0, x - cw * PLAYHEAD);
    const b = Math.min(len, x + cw * (1 - PLAYHEAD));
    const w = Math.min(bar, Math.max(24, ((b - a) / len) * bar));
    th.style.width = `${w.toFixed(1)}px`;
    th.style.left = `${Math.max(0, Math.min(bar - w, (a / len) * bar)).toFixed(1)}px`;
  }
  // while the music plays, the tools are not there: the measure they show when it stops is the
  // music's, kept at each barline (ui/now.ts), so they never show another one first
  useEffect(
    () =>
      effect(() => {
        const n = now.value;
        if (musicOn.value && n.mv === movement.peek()) lookedMeasure.value = n.i;
      }),
    [],
  );
  /** The line was moved by hand and not let go of where the music is (the next look puts it back). */
  const displaced = () => frozen.current !== null || offset.current !== 0;
  const nav = useRef<LineNav>(null as unknown as LineNav);
  nav.current = {
    shown() {
      const idx = index.current;
      const mv = movement.value;
      const drawn = !!idx && idx.mv === mv;
      // a finger still on the line: its release decides (letGo)
      if (drawn && (!displaced() || drag.current)) return look();
      // moved by hand while the tools were not in sight (the music playing, another view, the
      // track list), or this movement's line not drawn yet: the navigator shows the music at once,
      // and the line slides back to it (« Lecture » starts there); the tick then puts the thumb
      if (mv) lookedMeasure.value = measureIndexAt(mv, position());
      if (!drawn) return;
      glide.current = lookedX(idx);
      userScrollAt.current = 0;
      tickNow.current();
    },
    look,
    go(t: number) {
      const idx = index.current;
      glide.current = idx && idx.mv === movement.value ? lookedX(idx) : null;
      userScrollAt.current = 0; // the line follows the music there at once
      seekParked(t);
      tickNow.current();
    },
    take() {
      // a hand takes the line (or the bar): a move of the wheel not yet let go of is, first
      if (!wheelEnd.current) return;
      window.clearTimeout(wheelEnd.current);
      wheelEnd.current = 0;
      letGo();
    },
    settle() {
      // the tools in sight, the music stopped: what the navigator shows is where it starts
      const idx = index.current;
      if (!idx || idx.mv !== movement.value || !toolsShown.peek() || !lineStopped.peek() || drag.current) return;
      nav.current.go(idx.mv.measures[lookedIndex(idx)].t);
    },
    next() {
      const idx = index.current;
      if (!idx || idx.mv !== movement.value) return;
      const m = idx.mv.measures[lookedIndex(idx) + 1];
      if (m) nav.current.go(m.t);
    },
    panBy,
    lookAt(frac: number) {
      const idx = index.current;
      const len = lineShape.value?.len ?? 0;
      if (idx && len > 0) panBy(lookedX(idx) - frac * len);
    },
  };

  // ----- touching the line -----
  // the notes pressed: the note touched, or every note of mine that starts with it (a chord, two
  // voices on my staff), low to high: heard one after the other, named together
  const pressed = useRef<Element[] | null>(null);
  const pending = useRef<{ timer: number; el: Element; n: PackNote; x: number; y: number } | null>(null);
  const drag = useRef<{ x: number; x0: number } | null>(null);
  const panned = useRef(false); // this touch moved the line DRAG_PX or more
  const twoFingers = useRef(false); // another finger came down during this touch: nothing meant
  const wheelEnd = useRef(0); // a wheel or a trackpad: the line is let go of when they stop
  useEffect(() => () => window.clearTimeout(wheelEnd.current), []);
  /** The hand lets go of the line. With the tools in sight (the music stopped): moved on purpose,
   *  the music goes to the measure then under the playhead; moved a little by mistake, or with two
   *  fingers (a pinch tried on the line), the line goes back to the music. Elsewhere nothing: the
   *  line was only looked at. */
  const letGo = () => {
    const meant = panned.current && !twoFingers.current;
    panned.current = false;
    if (!toolsShown.peek() || !lineStopped.peek()) return;
    if (meant) nav.current.settle();
    else if (displaced()) nav.current.shown();
  };

  const chordOf = (el: Element, n: PackNote): { el: Element; n: PackNote }[] => {
    const idx = index.current;
    const others = idx ? idx.mine.filter((o) => o !== n && Math.abs(o.t - n.t) < 1 && idx.els.has(o.id)) : [];
    if (!others.length) return [{ el, n }];
    // a chord tied on: each other note drawn where the one touched is (the same part of its tie)
    const x = el.getBoundingClientRect().left;
    const near = (o: PackNote) => {
      let best = idx!.els.get(o.id)!;
      let bd = Infinity;
      for (const id of o.ids ?? [o.id]) {
        const g = idx!.els.get(id);
        const d = g ? Math.abs(g.getBoundingClientRect().left - x) : Infinity;
        if (d < bd) [best, bd] = [g!, d];
      }
      return best;
    };
    return [{ el, n }, ...others.map((o) => ({ el: near(o), n: o }))].sort((a, b) => a.n.midi - b.n.midi);
  };
  /** How long a tap lets its notes sound: one note 650 ms, a chord its arpeggio and then 650 ms. */
  const tapMs = (count: number) => 650 + Math.max(0, count - 1) * ARPEGGIO_S * 1000;

  const pressedWords = useRef<Element[]>([]); // the syllables of the notes pressed
  const startHold = (el: Element, n: PackNote): number => {
    const group = chordOf(el, n);
    pressed.current?.forEach((e) => e.classList.remove('held'));
    pressedWords.current.forEach((e) => e.classList.remove('held'));
    pressed.current = group.map((g) => g.el);
    group.forEach((g) => g.el.classList.add('held'));
    // with them, the syllable they are sung on (also a note in the middle of a melisma)
    const syl = index.current?.syl;
    pressedWords.current = [...new Set(group.flatMap((g) => syl?.get(g.n) ?? []))];
    pressedWords.current.forEach((e) => e.classList.add('held'));
    void holdNotes(group.map((g) => ({ id: g.n.id, midi: g.n.midi, sp: g.n.sp })));
    return group.length;
  };
  const endHold = () => {
    if (!pressed.current) return;
    pressed.current.forEach((e) => e.classList.remove('held'));
    pressedWords.current.forEach((e) => e.classList.remove('held'));
    pressedWords.current = [];
    pressed.current = null;
    releaseNote();
  };

  const onDown = (e: PointerEvent) => {
    const idx = index.current;
    nav.current.take();
    twoFingers.current = !!drag.current; // (a touch already on the line)
    panned.current = false;
    if (!idx) return;
    // a note that is drawn but not sung (the printed note kept in grey beside the one that
    // corrects it, a grace note) is not mine: the press goes to the nearest note that is. Below
    // the drawing (a screen lying down: the line's place is taller), no note: the line is moved.
    const hit = (e.target as Element).closest('g.note');
    const mineHit = hit && idx.byEl.has(hit.id) ? hit : null;
    const g = mineHit ?? (belowDrawing(e) ? null : nearestNote(idx, e));
    const n = g ? idx.byEl.get(g.id) : null;
    if (e.pointerType === 'mouse') {
      if (g && n) {
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        startHold(g, n);
      } else {
        drag.current = { x: e.clientX, x0: e.clientX };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }
      return;
    }
    // touch / pen: wait a little to tell a tap or a hold from a drag along the line
    drag.current = { x: e.clientX, x0: e.clientX };
    if (!g || !n) return;
    const el = g;
    pending.current = {
      el,
      n,
      x: e.clientX,
      y: e.clientY,
      timer: window.setTimeout(() => {
        if (pending.current?.el === el) {
          pending.current = null;
          startHold(el, n);
        }
      }, TAP_MS),
    };
  };
  const onMove = (e: PointerEvent) => {
    const p = pending.current;
    if (p) {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) <= 10) return;
      clearTimeout(p.timer); // it is a drag
      pending.current = null;
    }
    if (!drag.current || pressed.current) return;
    if (Math.abs(e.clientX - drag.current.x0) >= DRAG_PX) panned.current = true;
    panBy(e.clientX - drag.current.x);
    drag.current.x = e.clientX;
  };
  const onUp = () => {
    drag.current = null;
    const p = pending.current;
    if (p) {
      // a tap: hear the note (the chord) briefly
      clearTimeout(p.timer);
      pending.current = null;
      const count = startHold(p.el, p.n);
      window.setTimeout(endHold, tapMs(count));
      return;
    }
    endHold();
    letGo();
  };
  /** The touch is over, nothing done with it. */
  const drop = () => {
    drag.current = null;
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = null;
    endHold();
  };
  const onCancel = () => {
    drop();
    letGo();
  };
  // leaving the screen while a note is pressed: nothing stays held or planned (the music is not
  // moved either)
  useEffect(() => drop, []);

  /** A screen lying down: the line's place goes down to the bottom bar, and a touch below the
   *  drawing is no note (it moves the line). Elsewhere the place is the drawing's. */
  function belowDrawing(e: PointerEvent): boolean {
    if (!sidewaysScreen()) return false;
    const svg = host.current?.querySelector(':scope > svg');
    return !!svg && e.clientY > svg.getBoundingClientRect().bottom;
  }

  function nearestNote(idx: Index, e: PointerEvent): Element | null {
    // the heads' positions were measured once (build): only the line's current offset is read
    const h = host.current;
    if (!h) return null;
    const x = e.clientX - h.getBoundingClientRect().left;
    let best: Element | null = null;
    let bd = 34;
    for (const n of idx.mine) {
      const cx = idx.xs.get(n.id);
      if (cx === undefined) continue;
      const d = Math.abs(cx - x);
      if (d < bd) {
        bd = d;
        best = idx.els.get(n.id) ?? null;
      }
    }
    return best;
  }

  // bubble with the held note's name (a chord: every name, the highest on top, above its highest note)
  const held = heldNote.value;
  const [bubble, setBubble] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    if (!held || !pressed.current?.length || !scroller.current) return setBubble(null);
    const rs = pressed.current.map((e) => (e.querySelector('.notehead') ?? e).getBoundingClientRect());
    const b = scroller.current.getBoundingClientRect();
    const left = Math.min(...rs.map((r) => r.left));
    const right = Math.max(...rs.map((r) => r.right));
    setBubble({ x: (left + right) / 2 - b.left, y: Math.min(...rs.map((r) => r.top)) - b.top });
  }, [held?.ids.join()]);

  const myP = mv?.parts.find((p) => p.id === me);
  const partName = myP ? voiceName(myP, half) : me;
  return (
    <section class="lane" ref={section} aria-label={tt('Voix suivie : {name}', { name: partName })}>
      <div
        class="lane-scroll"
        ref={scroller}
        onPointerDown={onDown}
        onPointerUp={onUp}
        onPointerMove={onMove}
        onPointerCancel={onCancel}
        onWheel={(e) => {
          const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
          if (!d) return;
          e.preventDefault();
          panBy(-d);
          window.clearTimeout(wheelEnd.current);
          panned.current = true;
          twoFingers.current = false;
          wheelEnd.current = window.setTimeout(() => {
            wheelEnd.current = 0;
            letGo();
          }, WHEEL_END_MS);
        }}
      >
        <div class="lane-pan" ref={pan}>
          <div class="lane-svg" ref={host} />
        </div>
      </div>
      <div class="playhead" style={{ left: `${PLAYHEAD * 100}%` }} />
      <div class="lane-head">
        <VoicePicker name={partName} />
        {myP && <LaneInfo staves={myP.staves} />}
        {/* when I come in (or that my part is over): at the right end of the header row */}
        <button class="lane-entry" ref={entryRef} aria-live="polite" disabled onClick={() => entryAt.current >= 0 && startFrom(entryAt.current)} />
      </div>
      <LaneTools nav={nav.current} thumb={thumb} lane={section} />
      {bubble && held && (
        <div class={held.midis.length > 1 ? 'bubble chord' : 'bubble'} style={{ left: `${bubble.x}px`, top: `${bubble.y}px` }}>
          {[...held.midis].reverse().map((m, i) => (
            <span key={i}>{noteName(m)}</span>
          ))}
        </div>
      )}
      {status === 'loading' && <div class="lane-status" role="status">{tt('Préparation de la ligne…')}</div>}
    </section>
  );
}

/** The line's movement as one compositor animation: at score time t, the point x(t) of the line
 *  sits under the playhead (`head` px from the left). Linear between the points, like xAt. */
function follow(el: HTMLElement, pts: Pt[], head: number, dur: number): Animation {
  const frames: Keyframe[] = [];
  let lastT = -1;
  for (const p of pts) {
    const t = Math.max(0, Math.min(dur, p.t));
    if (t === lastT) continue; // same instant: keep the first point (no jump)
    lastT = t;
    frames.push({ offset: t / dur, transform: `translateX(${(head - p.x).toFixed(1)}px)` });
  }
  if (!frames.length || frames[0].offset !== 0) frames.unshift({ offset: 0, transform: `translateX(${head.toFixed(1)}px)` });
  const last = frames[frames.length - 1];
  if (last.offset !== 1) frames.push({ offset: 1, transform: last.transform });
  const a = el.animate(frames, { duration: dur, fill: 'both', easing: 'linear' });
  a.pause();
  return a;
}

const byT = (p: { t: number }) => p.t;

/** An empty drawing laid over the line, in the same coordinates (Verovio's nested <svg> and its
 *  page margin, copied without their content): the notes being sung are drawn there in colour.
 *  Colouring the notes of the line itself made the browser go through the whole line again at
 *  every note (thousands of elements for a voice, 40 000 for the piano of a long movement: half
 *  of the main thread in a fast passage); the line is now painted once and kept (styles.css gives
 *  it its own cached layer). Returns the group to draw in; null if the drawing is not built as
 *  expected (the notes themselves are then coloured, as before). */
function overlay(host: HTMLElement): Element | null {
  host.querySelector(':scope > .lane-hi')?.remove();
  const root = host.querySelector(':scope > svg');
  const inner = root?.querySelector(':scope > svg');
  const margin = inner?.querySelector(':scope > g');
  if (!root || !inner || !margin) return null;
  const top = root.cloneNode(false) as Element;
  top.removeAttribute('id');
  const g = margin.cloneNode(false) as Element;
  top.appendChild(inner.cloneNode(false)).appendChild(g);
  const box = document.createElement('div');
  box.className = 'lane-hi';
  box.setAttribute('aria-hidden', 'true');
  // exactly over the line, whatever padding the host has (both boxes move together: only their
  // difference is read)
  const r = root.getBoundingClientRect();
  const h = host.getBoundingClientRect();
  box.style.cssText = `left:${r.left - h.left}px;top:${r.top - h.top}px`;
  box.appendChild(top);
  host.appendChild(box);
  return g;
}

/** Lights a note: its coloured copy in the overlay (without the ids, which stay the line's own);
 *  without an overlay, the note itself. Returns the copy (null: the note itself was coloured). */
function light(hi: Element | null, el: Element, words = false): Element | null {
  if (!hi) {
    el.classList.add('on');
    return null;
  }
  const copy = el.cloneNode(true) as Element;
  copy.removeAttribute('id');
  // a note's words are lit on their own, for as long as they are sung (`words`: Index.syl)
  if (words && el.classList.contains('note')) copy.querySelectorAll('.verse').forEach((v) => v.remove());
  copy.removeAttribute('class'); // not a « g.note »: it is never touched, found or measured
  for (const d of copy.querySelectorAll('[id]')) d.removeAttribute('id');
  hi.appendChild(copy);
  return copy;
}

/** The voice of its staff a note is written in: the place of its layer among the staff's (0: the
 *  first; -1: not found). */
function voiceOf(g: Element | undefined): number {
  const layer = g?.closest('g.layer');
  const staff = layer?.parentElement;
  return layer && staff ? Array.prototype.filter.call(staff.children, (c: Element) => c.classList.contains('layer')).indexOf(layer) : -1;
}

/** The syllables sung while each of my notes sounds, one per lyric row: written under the note
 *  (or under its chord), or carried on from the note before (ui/syllables.ts). */
function sungSyllables(mine: PackNote[], els: Map<string, Element>): Map<PackNote, Element[]> {
  const out = new Map<PackNote, Element[]>();
  try {
    const slots: Slot<Element>[] = [];
    const notes: PackNote[][] = [];
    for (const n of mine) {
      let s = slots[slots.length - 1];
      if (!s || Math.abs(n.t - s.t) >= 1) {
        s = { t: n.t, end: n.t + n.d, voice: voiceOf(els.get(n.ids?.[0] ?? n.id)), verses: [] };
        slots.push(s);
        notes.push([]);
      }
      s.end = Math.max(s.end, n.t + n.d);
      notes[notes.length - 1].push(n);
      for (const id of n.ids ?? [n.id]) {
        const g = els.get(id);
        if (!g) continue;
        let vs = g.querySelectorAll(':scope > g.verse');
        if (!vs.length) vs = g.closest('g.chord')?.querySelectorAll(':scope > g.verse') ?? vs;
        // the row: the height of its words (one per lyric line, the same all along the line)
        for (const v of vs) if (!s.verses.some((x) => x.v === v)) s.verses.push({ row: v.querySelector('text')?.getAttribute('y') ?? '', v });
      }
    }
    syllablesSung(slots).forEach((vs, k) => {
      if (vs.length) for (const n of notes[k]) out.set(n, vs);
    });
  } catch (e) {
    console.warn('syllables', e); // never at the cost of the line: the notes are lit as before
  }
  return out;
}

/** The notes drawn on my line that I do not sing, faded (styles.css › .not-mine): the other
 *  half's where my section divides, the other part's on a staff sung by two (Berlioz: sopranos
 *  and altos of the people). With what is drawn for them alone: the bars of a beam that joins
 *  only them, a ledger line that only their heads stand on. Their words stay as they are (the
 *  second voice often has none of its own in the line: the words written under the first serve
 *  both). Nothing faded: `notes` empty. */
function fadeNotMine(h: Element, notes: Element[]) {
  h.querySelectorAll('.not-mine, .not-mine-beam, .not-mine-ledger').forEach((g) => g.classList.remove('not-mine', 'not-mine-beam', 'not-mine-ledger'));
  if (!notes.length) return;
  for (const g of notes) g.classList.add('not-mine');
  const other = (g: Element) => g.classList.contains('not-mine');
  const beams = new Set(notes.map((g) => g.closest('g.beam')).filter((b): b is Element => !!b));
  for (const b of beams) if ([...b.querySelectorAll('g.note')].every(other)) b.classList.add('not-mine-beam');
  const measures = new Set(notes.map((g) => g.closest('g.measure')).filter((m): m is Element => !!m));
  for (const m of measures) {
    const heads = [...m.querySelectorAll('g.note')].map((g) => ({ g, r: (g.querySelector('.notehead') ?? g).getBoundingClientRect() }));
    m.querySelectorAll('g.ledgerLines > path').forEach((line) => {
      const l = line.getBoundingClientRect();
      const above = line.parentElement!.classList.contains('above');
      const y = l.top + l.height / 2;
      // the heads on this line or beyond it (further from the staff), across it
      const on = heads.filter(({ r }) => r.left < l.right && l.left < r.right && (above ? r.top + r.height / 2 <= y + 2 : r.top + r.height / 2 >= y - 2));
      if (on.length && on.every(({ g }) => other(g))) line.classList.add('not-mine-ledger');
    });
  }
}

/** The followed part's name, top left of the line: touch it to follow another part (the same as
 *  the eye in the track list). */
function VoicePicker({ name }: { name: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(open, box, () => setOpen(false));
  const mv = movement.value;
  const me = myPart.value;
  const myH = myHalf.value;
  // a section the work divides is offered as its two halves (« Soprano 1 », « Soprano 2 »)
  const split = dividedParts.value;
  const parts = (mv?.parts ?? []).flatMap((p): { p: Part; h: Half | null }[] => (split.has(p.id) ? [{ p, h: 1 }, { p, h: 2 }] : [{ p, h: null }]));
  return (
    <div class="voice-pick" ref={box}>
      <button
        class="lane-voice"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={tt('Voix suivie : {name}. Choisir une autre voix', { name })}
        title={tt('Choisir la voix suivie')}
        disabled={parts.length < 2}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="eye" size={15} />
        {name}
        {parts.length > 1 && <Icon name="chevron" size={13} />}
      </button>
      {open && (
        <div class="voice-menu" role="radiogroup" aria-label={tt('Voix suivie')}>
          {parts.map(({ p, h }) => {
            const on = p.id === me && h === myH;
            return (
              <button
                role="radio"
                aria-checked={on}
                class={on ? 'on' : ''}
                onClick={() => {
                  if (!on) followPart(p.id, h ?? undefined);
                  setOpen(false);
                }}
              >
                {voiceName(p, h)}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** « Entrée mesure 17 (dans 7 mesures) », or a shorter form, the longest one that fits in the
 *  header row beside the voice and the score's information (the key's name stays visible). */
function entryText(el: HTMLElement, nn: number | string, k: number): string {
  const forms = [
    k >= 2 ? tt('Entrée mesure {n} (dans {k} mesures)', { n: nn, k }) : tt('Entrée mesure {n}', { n: nn }),
    k >= 2 ? tt('Entrée mes. {n} (dans {k})', { n: nn, k }) : tt('Entrée mes. {n}', { n: nn }),
    tt('Entrée mes. {n}', { n: nn }),
    tt('→ mes. {n}', { n: nn }),
  ];
  const head = el.parentElement;
  if (!head) return forms[1];
  // the room left in the row (read only when the text is to change: once a measure at most)
  let used = 0;
  for (const c of head.children) if (c !== el) used += (c as HTMLElement).offsetWidth + 10;
  const room = head.clientWidth - used - 14; // the label's own padding
  return forms.find((f) => f.length * 7.3 <= room) ?? forms[forms.length - 1];
}

/** What the score says where the music is, for the followed part: its clef(s), the key signature,
 *  the time signature and the key's name when known; under the key's name, small, the pitch the
 *  app's sounds are tuned to (it takes no room in the row). Re-rendered alone at each new measure. */
function LaneInfo({ staves }: { staves: number[] }) {
  const mv = movement.value;
  const n = now.value;
  const i = n.mv === mv ? n.i : 0;
  const m = mv?.measures[i];
  if (!mv || !m) return null;
  const clefs = staves.map((st) => clefAt(mv, st, i)).filter((c) => c !== null);
  const fifths = fifthsOf(m);
  const key = keyNameAt(mv, i);
  const name = key && keyLabel(key); // in the language shown
  const [num, den] = m.ts;
  const said = [...clefs.map(clefWords), tt('armure : {sig}', { sig: signatureWords(fifths) }), tt('mesure à {num}/{den}', { num, den }), name ? tt('ton : {name}', { name }) : '', tt('diapason : la {hz} Hz', { hz: LA_HZ })]
    .filter(Boolean)
    .join(', ');
  return (
    <span class="lane-info" role="note" aria-label={said}>
      {clefs.length > 0 && (
        <span class={`li-clefs ${clefs.length > 1 ? 'two' : ''}`}>
          {clefs.map((c) => (
            <ClefGlyph clef={c} px={clefs.length > 1 ? 11 : 14} />
          ))}
        </span>
      )}
      <SignatureGlyph fifths={fifths} px={24} />
      <span class="li-ts" aria-hidden="true">
        <b>{num}</b>
        <b>{den}</b>
      </span>
      <span class="li-tone" aria-hidden="true">
        {name && (
          <span class="li-key">
            <span class="long">{name}</span>
            <span class="short">{shortKeyName(name)}</span>
          </span>
        )}
        <span class="li-pitch" title={tt('Diapason : le la3 sonne à {hz} Hz', { hz: LA_HZ })}>
          {tt('la {hz} Hz', { hz: LA_HZ })}
        </span>
      </span>
    </span>
  );
}
