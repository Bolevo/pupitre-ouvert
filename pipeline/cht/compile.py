"""Compile .cht pages into MusicXML 4 (music21).

    python pipeline/cht/compile.py scores/<work>             # every movement -> scores/<work>/mvtN.musicxml
    python pipeline/cht/compile.py scores/<work> 1           # movement 1 only
    python pipeline/cht/compile.py scores/<work> 1 -o out.musicxml

Parts: "Soprano", "Alto", "Tenor" (treble-8 clef, sounding pitches), "Bass",
"Piano" (one part, two staves); a 'part S <name>' header renames a vocal part
(soloists). A movement only gets the vocal parts that sing in it, and the piano
only if it plays in it (none: a cappella).
Scores that do not print the four voices (arrange(), applied when a movement is
compiled, not when a page is rendered for proof-reading): 'unison B=T' gives B
the line of T in the measures where B is not written (a solo sung by all the
men); 'divisi A=S' gives A the lower notes of S's staff and leaves S the top
ones (women's staff in two parts) — unless work.yaml says the staff is shared
(a movement's `divisi: {A: S}`, 17/12/2026): then S's staff is written as
printed, chords and all, A gets no staff, and pipeline/build_pack.py tells
which of its notes A sings (shown on the printed staff in the app's line). Second voices (T2: a second tenor staff,
another choir) share the staff of the first; in a measure where only one of the
two sings, it is written alone; where both sing a syllable at once, that of the first is written.
Lyrics: one verse per line of the 'lyrics' header, in order, named by its
code ('lyrics la': verse 1 name="la"; 'lyrics ru tr': verse 1 name="ru",
verse 2 name="translit"). Stressed syllables ('*') are prefixed with
U+02C8.
"""
from __future__ import annotations

import argparse
import re
import sys
import dataclasses
from dataclasses import dataclass
from fractions import Fraction
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from music21 import (bar, clef, duration, dynamics, expressions, instrument,  # noqa: E402
                     key, layout, meter, note, chord, stream, tempo, tie)

from pipeline.cht.parse import (CHOIR, Context, Event, Measure, Meta, Page,  # noqa: E402
                                movement_files, parse_file)
from pipeline.order import Pass, load_order, performed  # noqa: E402

STRESS = "ˈ"
EXTEND = "⁣"          # private marker -> <extend/> after export
PART_NAMES = {"S": "Soprano", "A": "Alto", "T": "Tenor", "B": "Bass"}
CLEF_OF = {"S": clef.TrebleClef, "A": clef.TrebleClef, "T": clef.Treble8vbClef,
           "B": clef.BassClef, "PR": clef.TrebleClef, "PL": clef.BassClef}
CLEF_NAMES = {"treble": clef.TrebleClef, "bass": clef.BassClef, "treble8vb": clef.Treble8vbClef}
# a vocal staff renamed by 'part' takes the clef of its name: `part S "Ténor I"` (men's choir
# written in the S A T B lines) is a tenor's staff, `part T "Baryton"` a bass staff
_CLEF_BY_NAME = [("sopr", clef.TrebleClef), ("alt", clef.TrebleClef), ("mezz", clef.TrebleClef),
                 ("ten", clef.Treble8vbClef), ("tén", clef.Treble8vbClef),
                 ("bas", clef.BassClef), ("bar", clef.BassClef)]


def clef_of(voice: str, names: dict[str, str] | None):
    name = ((names or {}).get(voice) or "").lower()
    return next((c for k, c in _CLEF_BY_NAME if name.startswith(k)), CLEF_OF[voice])
TYPE_OF = {1: "whole", 2: "half", 4: "quarter", 8: "eighth", 16: "16th", 32: "32nd", 64: "64th"}
DYN_TEXT = {"cresc": "cresc.", "dim": "dim."}


@dataclass
class Options:
    parts: tuple[str, ...] = ("S", "A", "T", "B", "PR", "PL")   # staves to include
    system_breaks: bool = False
    measures: tuple[int, int] | None = None                    # inclusive range filter
    title: str | None = None
    part_names: dict[str, str] | None = None                   # 'part' headers: S -> "Soprano I"
    # proof-reading: second voices listed in `parts` ("T2") get a staff of their own, as printed;
    # `own`: the second voices that have their own staff in the print (never written on the staff
    # of the first voice, even when they are not among `parts`)
    own: tuple[str, ...] = ()
    # staves sung by two parts, written as printed (work.yaml `divisi: {A: S}`): their second
    # voice (Teresa on the sopranos' staff) must stay a voice of its own, never merged into the
    # first one (build_pack takes the first voice for the two parts' line)
    shared: tuple[str, ...] = ()


def _pitch(p) -> str:
    acc = {0: "", 1: "#", 2: "##", -1: "-", -2: "--"}[p.alter]
    return f"{p.step.upper()}{acc}{p.octave}"


def _duration(ev: Event) -> duration.Duration:
    d = duration.Duration(type=TYPE_OF[ev.base], dots=ev.dots)
    if ev.tuplet:
        t = duration.Tuplet(ev.tuplet[0], ev.tuplet[1], durationActualType=TYPE_OF[ev.base])
        if ev.tuplet_pos:
            t.type = ev.tuplet_pos
        d.appendTuplet(t)
    return d


_REST_VALUES = [(Fraction(v), b, d) for v, b, d in
                 ((4, 1, 0), (3, 2, 1), (2, 2, 0), (Fraction(3, 2), 4, 1), (1, 4, 0), (Fraction(3, 4), 8, 1),
                  (Fraction(1, 2), 8, 0), (Fraction(3, 8), 16, 1), (Fraction(1, 4), 16, 0), (Fraction(1, 8), 32, 0))]


def _rests(gap: Fraction) -> list[Event]:
    """Rests filling `gap` quarter notes, largest values first."""
    out = []
    for value, base, dots in _REST_VALUES:
        while gap >= value:
            out.append(Event("rest", dur=value, base=base, dots=dots))
            gap -= value
    return out


class TieTracker:
    """Pending ties per voice: pitches (midi) tied from the previous event."""

    def __init__(self):
        self.open: dict[str, set[int]] = {}

    def apply(self, voice: str, ev: Event, n) -> None:
        prev = self.open.get(voice, set())
        notes = [n] if isinstance(n, note.Note) else list(n.notes)
        nxt = set()
        for p, tied, nn in zip(ev.pitches, ev.ties, notes):
            stop = p.midi in prev
            if stop and tied:
                nn.tie = tie.Tie("continue")
            elif stop:
                nn.tie = tie.Tie("stop")
            elif tied:
                nn.tie = tie.Tie("start")
            if tied:
                nxt.add(p.midi)
        self.open[voice] = nxt

    def rest(self, voice: str) -> None:
        self.open[voice] = set()


VERSE_NAMES = {"tr": "translit"}


def _lyric_queues(m: Measure, voice: str, langs) -> list[tuple[int, str, list]]:
    """[(verse number, verse name, syllables)] in the order of the 'lyrics' header."""
    return [(i + 1, VERSE_NAMES.get(lang, lang), list(m.lyrics.get((voice, lang), [])))
            for i, lang in enumerate(langs)]


class LyricState:
    """Running syllabic state per (voice, verse) across measures."""

    def __init__(self):
        self.in_word: dict[tuple[str, int], bool] = {}
        self.last: dict[tuple[str, int], note.Lyric] = {}

    def attach(self, voice: str, n, syl, number: int, name: str, stress_mark: bool) -> None:
        k = (voice, number)
        if syl.melisma:
            last = self.last.get(k)
            if last is not None and not last.text.endswith(EXTEND):
                last.text += EXTEND
            return
        text = syl.text
        if stress_mark and syl.stressed:
            text = STRESS + text
        cont = self.in_word.get(k, False)
        if cont and syl.hyphen:
            syllabic = "middle"
        elif cont:
            syllabic = "end"
        elif syl.hyphen:
            syllabic = "begin"
        else:
            syllabic = "single"
        ly = note.Lyric(text=text, number=number, syllabic=syllabic, identifier=name)
        if getattr(syl, "printed", None) is not None:
            ly.style.color = CORRECTED
        n.lyrics.append(ly)
        self.in_word[k] = syl.hyphen
        self.last[k] = ly


CORRECTED = "#7A3FD0"     # a note or syllable sung otherwise than printed (docs/CHT_FORMAT.md, « Corrections de l'imprimé »)
PRINTED = "#B4B4B4"       # the printed note kept beside it, small and grey, never played


def _make_event(ev: Event, mdur: Fraction):
    if ev.kind == "note":
        if ev.printed is not None and ev.printed.pitches != ev.pitches:
            # the note sung (violet) and, in the same chord, the note printed (small, grey: <cue/>)
            n = chord.Chord([_pitch(ev.pitches[0]), _pitch(ev.printed.pitches[0])])
            n.notes[0].style.color = CORRECTED
            n.notes[1].style.color = PRINTED
            n.notes[1].style.noteSize = "cue"
        elif len(ev.pitches) == 1:
            n = note.Note(_pitch(ev.pitches[0]))
            if ev.printed is not None:      # the same pitch, another value: violet only
                n.style.color = CORRECTED
        else:
            n = chord.Chord([_pitch(p) for p in ev.pitches])
        n.duration = _duration(ev)
    elif ev.kind == "mrest":
        n = note.Rest(quarterLength=float(mdur))
        n.fullMeasure = True
    else:
        n = note.Rest()
        n.duration = _duration(ev)
        if ev.kind == "space":
            n.style.hideObjectOnPrint = True
    if ev.fermata:
        n.expressions.append(expressions.Fermata())
    return n


class Builder:
    def __init__(self, opts: Options):
        self.o = opts
        self.ties = TieTracker()
        self.lyr = LyricState()
        self.staves: dict[str, stream.Part] = {}
        for v in opts.parts:
            p = stream.PartStaff() if v in ("PR", "PL") else stream.Part()
            if v in PART_NAMES:
                p.partName = (opts.part_names or {}).get(v) or PART_NAMES[v]
                p.insert(0, instrument.Choir())
            elif v[:-1] in PART_NAMES:      # a second voice on its own staff (proof-reading)
                p.partName = PART_NAMES[v[:-1]] + " 2"
                p.insert(0, instrument.Choir())
            self.staves[v] = p
        if "PR" in self.staves:
            self.staves["PR"].partName = "Piano"
            self.staves["PR"].insert(0, instrument.Piano())
        self.ctx = Context()
        self.langs: tuple[str, ...] = ()
        self.first = True
        self.skipped = False
        self.top = opts.parts[0]

    # -- one measure of one staff
    def _voice_into(self, container, voice: str, evs: list[Event], mdur: Fraction, m: Measure,
                    vocal: bool, meas=None, taken: set | None = None) -> set:
        """`meas`: the measure, when `container` is one of its voices: a change of clef belongs
        to the staff, not to a voice (written inside a voice it is lost at the start of a measure).
        `taken`: the places (time, lyric line) where the first voice of the staff has a syllable:
        this one leaves its own out there (they would be written on top of each other).
        -> the places where syllables were written."""
        t, written = Fraction(0), set()
        queues = _lyric_queues(m, voice, self.langs)
        prev_tied = self.ties.open.get(voice, set())
        for ev in evs:
            if ev.kind == "clef":
                if meas is None:
                    container.append(CLEF_NAMES[ev.clef]())
                else:
                    meas.insert(container.highestTime, CLEF_NAMES[ev.clef]())
                continue
            n = _make_event(ev, mdur)
            for d in ev.dynamics:
                if d in DYN_TEXT:
                    te = expressions.TextExpression(DYN_TEXT[d])
                    te.style.fontStyle = "italic"
                    container.insert(_offset(container), te)
                else:
                    container.insert(_offset(container), dynamics.Dynamic(d))
            if ev.kind == "note":
                attack = not all(p.midi in prev_tied for p in ev.pitches)
                self.ties.apply(voice, ev, n)
                prev_tied = self.ties.open.get(voice, set())
                if vocal and attack:
                    for number, name, q in queues:
                        if q:
                            syl = q.pop(0)
                            free = (t, number) not in (taken or ())
                            # (left out: put on no note, the word it belongs to is still followed)
                            self.lyr.attach(voice, n if free else note.Note(), syl, number, name, True)
                            if free and not syl.melisma:
                                written.add((t, number))
            else:
                self.ties.rest(voice)
                prev_tied = set()
            container.append(n)
            t += mdur if ev.kind == "mrest" else ev.dur
        # melisma syllables after the last attack would be extra: ignored (check.py reports)
        return written

    def add_measure(self, page: Page, m: Measure, new_page: bool) -> None:
        before = (self.ctx.key, self.ctx.time)
        self.langs = page.lyric_langs
        if new_page:
            self.ctx.apply(page.meta)      # page context (not printed)
        self.ctx.apply(m.meta)             # change printed at this measure
        mdur = self.ctx.measure_dur(m)
        if self.o.measures and not (self.o.measures[0] <= m.number <= self.o.measures[1]):
            self._skip(m)
            return
        key_changed = self.first or before[0] != self.ctx.key
        time_changed = self.first or before[1] != self.ctx.time
        shown = m.meta if (m.meta and (m.meta.tempo is not None or m.meta.text)) else None
        if self.first and not self.skipped and page.meta is not None:
            # opening tempo, only at the real start. The first measure may print the tempo word on
            # its own `meta text=` line while the value is on the page's `meta` line (Taneyev II:
            # "Andante sostenuto", ♩ = 72): the value must not be lost (it played at Verovio's 120).
            if shown is None:
                shown = page.meta
            elif shown.tempo is None and page.meta.tempo is not None:
                shown = dataclasses.replace(shown, tempo=page.meta.tempo, beat=shown.beat or page.meta.beat)
        # an incomplete measure ('dur=': pickup, last measure): the exporter must know where it
        # is short, or it writes the two piano staves a whole bar apart (and the pickup then
        # lasts a full measure when played)
        short = Fraction(4 * self.ctx.time[0], self.ctx.time[1]) - mdur
        for v, part in self.staves.items():
            meas = stream.Measure(number=m.number)
            if short > 0 and self.first:
                meas.paddingLeft = float(short)
            elif short > 0:
                meas.paddingRight = float(short)
            if self.first:
                meas.append((clef_of(v, self.o.part_names) if v in CLEF_OF else CLEF_OF[v[:-1]])())
            if key_changed:
                meas.append(key.KeySignature(self.ctx.key))
            if time_changed:
                meas.append(meter.TimeSignature(f"{self.ctx.time[0]}/{self.ctx.time[1]}"))
            if self.o.system_breaks and m.system is not None and not self.first:
                meas.insert(0, layout.SystemLayout(isNew=True))
            if shown is not None and v in (self.top, "PR"):
                self._tempo(meas, shown)
            if v == self.top and m.mark:
                meas.insert(0, expressions.RehearsalMark(m.mark))
            self._fill(meas, v, m, mdur)
            part.append(meas)
        self.first = False

    def _fill(self, meas, v: str, m: Measure, mdur: Fraction) -> None:
        own = v.endswith("2") and v[:-1] in CHOIR       # a second voice on its own staff
        vocal = v in CHOIR or own
        v1 = m.voices.get(v) or [Event("mrest")]
        v2 = None if own or (v + "2") in self.staves or (v + "2") in self.o.own else m.voices.get(v + "2")
        piano = v in ("PR", "PL")
        base = 4 if v == "PL" else 0
        if vocal and v2:
            # two choirs sharing a staff: in a measure where only one sings, it is written alone
            sings = lambda evs: any(e.kind == "note" for e in evs)  # noqa: E731
            if not sings(v2) and (v + "2") in m.sung and (v + "2") not in m.unsung:
                # a half of the section resting here ('sung S2 | R' where nothing is printed for
                # it): both voices written. A printed line that nobody sings ('sung T2 | R' over
                # the people's tenors, Berlioz) is left out below, as a line that only rests.
                pass
            elif not sings(v2):
                self.ties.rest(v + "2")
                v2 = None
            elif v in self.o.shared:
                pass  # both voices written, the second as voice 2 (see Options.shared)
            elif not sings(v1):
                self.ties.rest(v)
                self._voice_into(meas, v + "2", v2, mdur, m, vocal)
                return
            else:
                plan = self._taking_turns(v, v1, v2, mdur)
                if plan is not None:
                    # the two choirs answer each other inside the measure: one line, both texts
                    self._turns_into(meas, plan, m)
                    return
        if v2 or piano:
            # explicit voices; piano staff 2 uses voices 5/6 (unique within the part)
            taken: set = set()
            for vid, evs, name in ((base + 1, v1, v), (base + 2, v2, v + "2")):
                if evs is None:
                    continue
                vo = stream.Voice(id=str(vid))
                # two sung voices on one staff share its lyric line: where both have a syllable at
                # once, that of the first is written (a second line would be taken for a verse)
                taken = self._voice_into(vo, name, evs, mdur, m, vocal, meas, taken)
                meas.insert(0, vo)
        else:
            self._voice_into(meas, v, v1, mdur, m, vocal)
        if piano:
            try:
                meas.makeBeams(inPlace=True)
            except Exception:   # noqa: BLE001 - beaming is cosmetic
                pass

    def _taking_turns(self, v: str, v1: list[Event], v2: list[Event], mdur: Fraction):
        """Two sung voices of one staff that never sound together in this measure -> one line
        [(voice name, event)] with rests filling the gaps; None when they overlap or when ties,
        tuplets or clefs make a merge unsafe."""
        notes = []
        for name, evs in ((v, v1), (v + "2", v2)):
            if self.ties.open.get(name):
                return None
            t = Fraction(0)
            for ev in evs:
                if ev.kind == "clef" or ev.tuplet or any(ev.ties):
                    return None
                if ev.kind == "note":
                    notes.append((t, name, ev))
                t += ev.dur if ev.kind != "mrest" else mdur
        notes.sort(key=lambda x: x[0])
        plan, t = [], Fraction(0)
        for start, name, ev in notes:
            if start < t:
                return None                      # they sound together
            plan += [(None, r) for r in _rests(start - t)]
            plan.append((name, ev))
            t = start + ev.dur
        if t > mdur:
            return None
        plan += [(None, r) for r in _rests(mdur - t)]
        return plan

    def _turns_into(self, container, plan, m: Measure) -> None:
        queues = {}
        for name, ev in plan:
            n = _make_event(ev, Fraction(0))
            if name is None:
                container.append(n)
                continue
            for d in ev.dynamics:
                if d in DYN_TEXT:
                    te = expressions.TextExpression(DYN_TEXT[d])
                    te.style.fontStyle = "italic"
                    container.insert(_offset(container), te)
                else:
                    container.insert(_offset(container), dynamics.Dynamic(d))
            self.ties.apply(name, ev, n)
            if name not in queues:
                queues[name] = _lyric_queues(m, name, self.langs)
            for number, vname, q in queues[name]:
                if q:
                    self.lyr.attach(name, n, q.pop(0), number, vname, True)
            container.append(n)

    def restart(self) -> None:
        """A pass of the movement's `order` starts: nothing is tied into it, no word runs on."""
        self.ties.open.clear()
        self.lyr.in_word.clear()
        self.lyr.last.clear()

    def _skip(self, m: Measure) -> None:
        """Measure outside the requested range: keep tie state in sync only."""
        self.skipped = True
        for v in self.o.parts:
            for vv in (v, v + "2"):
                for ev in m.voices.get(vv, []):
                    if ev.kind == "note":
                        n = note.Note() if len(ev.pitches) == 1 else chord.Chord([_pitch(p) for p in ev.pitches])
                        self.ties.apply(vv, ev, n)
                    elif ev.kind != "clef":
                        self.ties.rest(vv)

    def _tempo(self, meas, meta) -> None:
        """Tempo is stored in quarter notes per minute; `beat` only changes the
        printed referent (beat=2, tempo=288 prints 'half = 144')."""
        if meta.tempo is not None:
            beat = meta.beat or "4"
            ref = duration.Duration(type=TYPE_OF[int(beat.rstrip("."))], dots=beat.count("."))
            shown = meta.tempo / ref.quarterLength
            mm = tempo.MetronomeMark(text=meta.text, number=round(shown, 1) if shown % 1 else int(shown),
                                     referent=ref)
            mm.placement = "above"
            meas.insert(0, mm)
        elif meta.text:
            te = expressions.TextExpression(meta.text)
            te.style.fontWeight = "bold"
            te.placement = "above"
            meas.insert(0, te)

    def score(self) -> stream.Score:
        sc = stream.Score()
        for v in self.o.parts:
            sc.insert(0, self.staves[v])
        if "PR" in self.staves and "PL" in self.staves:
            sc.insert(0, layout.StaffGroup([self.staves["PR"], self.staves["PL"]],
                                           name="Piano", symbol="brace", barTogether=True))
        # the vocal staves in score order (proof-reading may list them as printed: T B S T2 B2)
        choir = [self.staves[v] for v in self.o.parts if v not in ("PR", "PL")]
        if len(choir) > 1:
            sc.insert(0, layout.StaffGroup(choir, symbol="bracket", barTogether=False))
        if self.o.title:
            from music21 import metadata
            sc.metadata = metadata.Metadata(title=self.o.title)
        return sc


def _offset(container) -> float:
    return float(container.highestTime)


def part_names(pages: list[Page]) -> dict[str, str]:
    names: dict[str, str] = {}
    for pg in pages:
        for v, nm in pg.parts.items():
            names.setdefault(v, nm)
    return names


def sung_voices(pages: list[Page]) -> tuple[str, ...]:
    """Staves of a movement: the vocal parts with at least one note, then the piano (both
    staves) if it has one (none: a cappella)."""
    used = {v.rstrip("2") for pg in pages for m in pg.measures for v, evs in m.voices.items()
            if any(e.kind == "note" for e in evs)}
    piano = ("PR", "PL") if used & {"PR", "PL"} else ()
    return tuple(v for v in CHOIR if v in used) + piano


def _lower(ev: Event) -> Event:
    """The event without its top note (a single note is kept: the two parts are in unison)."""
    if ev.kind != "note" or len(ev.pitches) < 2:
        return dataclasses.replace(ev, pitches=list(ev.pitches), ties=list(ev.ties), dynamics=list(ev.dynamics))
    order = sorted(range(len(ev.pitches)), key=lambda i: ev.pitches[i].midi)[:-1]
    return dataclasses.replace(ev, pitches=[ev.pitches[i] for i in order], ties=[ev.ties[i] for i in order],
                               dynamics=list(ev.dynamics))


def _upper(ev: Event) -> Event:
    if ev.kind != "note" or len(ev.pitches) < 2:
        return ev
    i = max(range(len(ev.pitches)), key=lambda k: ev.pitches[k].midi)
    return dataclasses.replace(ev, pitches=[ev.pitches[i]], ties=[ev.ties[i]])


def _copy(ev: Event) -> Event:
    return dataclasses.replace(ev, pitches=list(ev.pitches), ties=list(ev.ties), dynamics=list(ev.dynamics))


def sung(m: Measure) -> Measure:
    """The measure as this choir sings it ('sung X | …' lines, Measure.sung): each such voice
    replaces the printed one, with its words; '=Y' takes printed line Y of the measure, with
    Y's words (Berlioz, the Bateleurs: the basses alone sing the bateleurs' two staves there,
    the tenors only the people's; 17/12/2026). A 'sung X.fr' line gives the words. Returns the
    measure itself when it has none."""
    if not m.sung and not m.sung_lyrics:
        return m
    voices, lyrics = dict(m.voices), dict(m.lyrics)
    for v, line in m.sung.items():
        src = line if isinstance(line, str) else None
        evs = (m.voices.get(src) or [Event("mrest")]) if src else line
        voices[v] = [_copy(e) for e in evs]
        for k in [k for k in lyrics if k[0] == v]:
            del lyrics[k]
        if src:
            for (lv, lang), syl in m.lyrics.items():
                if lv == src:
                    lyrics[(v, lang)] = list(syl)
    for k, syl in m.sung_lyrics.items():
        lyrics[k] = list(syl)
    notes = lambda evs: any(e.kind == "note" for e in evs or [])  # noqa: E731
    unsung = frozenset(v for v in m.sung if notes(m.voices.get(v)) and not notes(voices[v]))
    return dataclasses.replace(m, voices=voices, lyrics=lyrics, unsung=unsung)


def arrange(pages: list[Page], shared: dict[str, str] | None = None) -> list[Page]:
    """Voices that have no staff of their own in the print ('unison', 'divisi' headers):
    -> pages where every measure holds them. The pages given are not modified. `shared`
    (work.yaml `divisi: {A: S}`): those 'divisi' pairs are not split, the staff stays as printed.
    First, what the choir sings where it is not the print ('sung' lines, see sung())."""
    shared = shared or {}
    out = []
    for pg in pages:
        if any(m.sung or m.sung_lyrics for m in pg.measures):
            pg = dataclasses.replace(pg, measures=[sung(m) for m in pg.measures])
        if not pg.unison and not pg.divisi:
            out.append(pg)
            continue
        measures = []
        for m in pg.measures:
            voices, lyrics = dict(m.voices), dict(m.lyrics)
            for dst, src in pg.divisi.items():
                if dst in m.voices or src not in m.voices or shared.get(dst) == src:
                    continue
                voices[dst] = [_lower(e) for e in m.voices[src]]
                voices[src] = [_upper(e) for e in m.voices[src]]
                for (v, lang), syl in m.lyrics.items():
                    if v == src:
                        lyrics[(dst, lang)] = list(syl)
            for dst, src in pg.unison.items():
                if dst in m.voices or src not in voices:
                    continue
                voices[dst] = [dataclasses.replace(e, pitches=list(e.pitches), ties=list(e.ties),
                                                   dynamics=list(e.dynamics)) for e in voices[src]]
                for (v, lang), syl in m.lyrics.items():
                    if v == src:
                        lyrics[(dst, lang)] = list(syl)
            measures.append(dataclasses.replace(m, voices=voices, lyrics=lyrics))
        out.append(dataclasses.replace(pg, measures=measures))
    return out


def build(pages: list[Page], opts: Options | None = None) -> stream.Score:
    opts = opts or Options()
    if opts.part_names is None:
        opts.part_names = part_names(pages)
    b = Builder(opts)
    for pg in pages:
        if pg.pass_start:
            b.restart()
        for i, m in enumerate(pg.measures):
            b.add_measure(pg, m, new_page=(i == 0))
    return b.score()


def postprocess(xml: str) -> str:
    """music21 export fix-ups: lyric extend markers -> <extend/>; tempo words,
    metronome and rehearsal marks placed above the staff."""
    xml = re.sub(r"<text>([^<]*?)" + EXTEND + r"</text>", r"<text>\1</text>\n          <extend />", xml)
    xml = xml.replace(EXTEND, "")
    # the printed note kept beside a corrected one is a cue note: drawn small, never played
    xml = re.sub(r'(<note color="' + PRINTED + r'">)(\s*)<chord />', r"\1\2<cue />\2<chord />", xml)

    def place(m: re.Match) -> str:
        block = m.group(0)
        if re.search(r"<(words|metronome|rehearsal)\b", block) and "<dynamics" not in block:
            return block.replace("<direction>", '<direction placement="above">', 1)
        return block
    return re.sub(r"<direction>.*?</direction>", place, xml, flags=re.S)


def to_musicxml(sc: stream.Score) -> str:
    from music21.musicxml.m21ToXml import GeneralObjectExporter
    data = GeneralObjectExporter(sc).parse()
    return postprocess(data.decode("utf-8"))


def xml_is_source(work: Path, movement: int) -> bool:
    """work.yaml marks the movement `source: musicxml`: its MusicXML is maintained directly (corrected
    beyond what the CHT pages hold) and must not be overwritten by a compilation."""
    import yaml
    cfg = work / "work.yaml"
    if not cfg.exists():
        return False
    for mv in (yaml.safe_load(cfg.read_text(encoding="utf-8")) or {}).get("movements", []):
        if mv.get("file") == f"mvt{movement}.musicxml":
            return mv.get("source") == "musicxml"
    return False


def _merged(meta: Meta | None, change: Meta | None) -> Meta | None:
    if meta is None or change is None:
        return change if meta is None else meta
    return dataclasses.replace(meta, **{k: v for k, v in dataclasses.asdict(change).items()
                                        if v is not None and k != "line"})


def _untied(evs: list[Event]) -> list[Event]:
    """The voice without a tie out of its last note (a pass ends there: what follows is elsewhere)."""
    evs = list(evs)
    for i in range(len(evs) - 1, -1, -1):
        if evs[i].kind == "note":
            evs[i] = dataclasses.replace(evs[i], ties=[False] * len(evs[i].ties))
            break
        if evs[i].kind != "clef":
            break
    return evs


def _tied_into(before: list[Event], evs: list[Event]) -> bool:
    """The first note of `evs` continues a note tied from the end of `before`."""
    last = next((e for e in reversed(before) if e.kind != "clef"), None)
    first = next((e for e in evs if e.kind != "clef"), None)
    if not (last and first and last.kind == "note" and first.kind == "note"):
        return False
    held = {p.midi for p, t in zip(last.pitches, last.ties) if t}
    return any(p.midi in held for p in first.pitches)


def unroll(pages: list[Page], order: list[Pass]) -> list[Page]:
    """The pages of a movement in the order sung (work.yaml `order`, pipeline/order.py): its
    passes one after the other, the measures numbered again. A page holding measures of a pass is
    given again for each pass (copies: the pages given are not modified); a pass starts on a new
    page, with the key, time and tempo in force at its first measure in the print. A pass that
    goes on from the measure printed after the previous pass (17-32 then 33-48) is not cut: ties
    and words go on across, as printed."""
    src: dict[int, tuple[Page, Measure, Meta | None, Measure | None]] = {}
    prev = None
    for pg in pages:
        ctx = pg.meta
        for m in pg.measures:
            src[m.number] = (pg, m, ctx, prev)
            ctx = _merged(ctx, m.meta)
            prev = m
    out: list[Page] = []
    source_of: list[Page] = []
    for k, n_src, n in performed(order):
        if n_src not in src:
            raise ValueError(f"order: pass {k + 1} sings measure {n_src}, which no page of the movement holds")
        pg, m, ctx, before = src[n_src]
        p = order[k]
        goes_on = k > 0 and p.first == order[k - 1].last + 1  # from the measure printed after the last pass
        goes_on_to = k + 1 < len(order) and order[k + 1].first == p.last + 1
        cut = n_src == p.first and not goes_on
        if cut and before is not None and before.number == n_src - 1:
            tied = [v for v, evs in before.voices.items() if _tied_into(evs, m.voices.get(v, []))]
            if tied:
                raise ValueError(f"order: pass {k + 1} starts at measure {n_src} in the middle of a tied "
                                 f"note ({', '.join(tied)}): start it where the note starts")
        if cut or source_of[-1] is not pg:
            out.append(dataclasses.replace(pg, meta=ctx, measures=[], pass_start=cut))
            source_of.append(pg)
        mm = dataclasses.replace(m, number=n, voices=dict(m.voices))
        if n_src == p.last and not goes_on_to:
            mm.voices = {v: _untied(evs) for v, evs in mm.voices.items()}
        out[-1].measures.append(mm)
    return out


def movement_order(work: Path, movement: int) -> list[Pass] | None:
    import yaml
    cfg = work / "work.yaml"
    if not cfg.exists():
        return None
    for mv in (yaml.safe_load(cfg.read_text(encoding="utf-8")) or {}).get("movements", []):
        if mv.get("file") == f"mvt{movement}.musicxml":
            return load_order(mv)
    return None


def movement_divisi(work: Path, movement: int) -> dict[str, str]:
    """work.yaml, the movement's `divisi: {A: S}`: staves shared by two parts (see arrange())."""
    import yaml
    cfg = work / "work.yaml"
    if not cfg.exists():
        return {}
    for mv in (yaml.safe_load(cfg.read_text(encoding="utf-8")) or {}).get("movements", []):
        if mv.get("file") == f"mvt{movement}.musicxml":
            return dict(mv.get("divisi") or {})
    return {}


def compile_movement(work: Path, movement: int, out: Path | None = None, force: bool = False) -> Path:
    if out is None and xml_is_source(work, movement) and not force:
        raise SystemExit(f"mvt{movement}.musicxml is the maintained source (work.yaml: source: musicxml); "
                         "compile to another file with -o, or use --force to overwrite it")
    pages = movement_files(work / "src", movement)
    if not pages:
        raise SystemExit(f"no .cht page for movement {movement} in {work / 'src'}")
    shared = movement_divisi(work, movement)
    pages = arrange(pages, shared)
    order = movement_order(work, movement)
    if order:
        pages = unroll(pages, order)
    sc = build(pages, Options(parts=sung_voices(pages), title=f"Movement {movement}", shared=tuple(shared.values())))
    out = out or work / f"mvt{movement}.musicxml"
    out.write_text(to_musicxml(sc), encoding="utf-8")
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("work", type=Path, help="score folder (scores/<work>)")
    ap.add_argument("movement", type=int, nargs="?", help="default: every movement of src/")
    ap.add_argument("-o", "--out", type=Path)
    ap.add_argument("--force", action="store_true", help="overwrite a MusicXML marked `source: musicxml`")
    a = ap.parse_args(argv)
    movements = [a.movement] if a.movement is not None else sorted({p.movement for p in movement_files(a.work / "src") if p.movement})
    if not movements:
        raise SystemExit(f"no .cht page in {a.work / 'src'}")
    if a.out and len(movements) > 1:
        raise SystemExit("-o needs one movement")
    for mv in movements:
        print(f"wrote {compile_movement(a.work, mv, a.out, a.force)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
