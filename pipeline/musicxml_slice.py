"""A range of measures of a MusicXML score, as a score of its own.

A movement shown in the app in two parts (work.yaml `intro:`, see build_pack.py) stays one
MusicXML file: the score has one movement there, and everything said about it (the audits, the
measure table, the page boxes) counts its measures from 1. It is cut in two here, just before
each part is built.

What was in force where the range starts is written at its start, the way the score wrote it:
the divisions, the key and time signatures, the number of staves, each staff's clef, and the
tempo (the direction that last set it). Nothing may straddle the cut: a tie, a slur, a hairpin,
a pedal, an octave line, a tuplet, a repeat or an ending open at that barline is an error, said
with its measure, never a silent change of the music.
"""
from __future__ import annotations

import copy
import xml.etree.ElementTree as ET

# <attributes> children in the order MusicXML wants them; those that exist once per staff are
# told apart by their `number`
ORDER = ["footnote", "level", "divisions", "key", "time", "staves", "part-symbol", "instruments",
         "clef", "staff-details", "transpose", "for-part", "directive", "measure-style"]
CARRIED = {"divisions", "key", "time", "staves", "part-symbol", "instruments", "clef", "staff-details", "transpose"}
# what opens and closes by `type` and may not be cut (number: several can run at once)
SPANS = {"slur", "wedge", "pedal", "octave-shift", "glissando", "slide", "bracket", "dashes", "tuplet", "ending"}
OPENING = {"start", "crescendo", "diminuendo", "up", "down", "let-ring", "sostenuto"}
CLOSING = {"stop", "discontinue"}


class CutError(ValueError):
    """The score cannot be cut at this barline."""


def _key_of(el) -> tuple[str, str]:
    return el.tag, el.get("number", "")


def _pitch(note) -> str:
    """What a tie joins: the pitch alone (a tied note may go on in another voice or staff)."""
    p = note.find("pitch")
    return "?" if p is None else "".join((p.findtext(t) or "") for t in ("step", "alter", "octave"))


def _open_at_end(measures) -> list[str]:
    """What is still open after the last of `measures` (it would be cut by a barline there)."""
    spans: dict[tuple, str] = {}
    ties: dict[str, list[str]] = {}       # pitch -> the measures of its ties still open
    repeats = 0
    for m in measures:
        n = m.get("number", "?")
        for note in m.iter("note"):
            types = [t.get("type") for t in note.findall("tie")]
            if "stop" in types and ties.get(_pitch(note)):
                ties[_pitch(note)].pop(0)
            if "start" in types:
                ties.setdefault(_pitch(note), []).append(n)
        for el in m.iter():
            if el.tag in SPANS and el.get("type"):
                k = (el.tag, el.get("number", "1"))
                if el.get("type") in OPENING:
                    spans[k] = n
                elif el.get("type") in CLOSING:
                    spans.pop(k, None)
            elif el.tag == "repeat":
                repeats += 1 if el.get("direction") == "forward" else -1 if repeats > 0 else 0
    out = [f"a tie from measure {n}" for ns in ties.values() for n in ns]
    out += [f"a {tag} begun in measure {n}" for (tag, _), n in spans.items()]
    if repeats > 0:
        out.append("a repeat")
    return out


def _state(measures) -> tuple[dict, ET.Element | None]:
    """(the attributes in force after `measures`, the direction or sound that last set the tempo)."""
    attrs: dict[tuple[str, str], ET.Element] = {}
    tempo = None
    for m in measures:
        for el in m:
            if el.tag == "attributes":
                for c in el:
                    if c.tag in CARRIED:
                        attrs[_key_of(c)] = c
                        if c.tag == "staves":       # fewer staves: the clefs of those gone go with them
                            keep = int(c.text or 1)
                            attrs = {k: v for k, v in attrs.items() if not (k[1].isdigit() and int(k[1]) > keep)}
            elif el.tag == "direction" and el.find("sound[@tempo]") is not None:
                tempo = el
            elif el.tag == "sound" and el.get("tempo"):
                tempo = el
    return attrs, tempo


def _states_tempo_first(measure) -> bool:
    """The measure sets a tempo before its first note."""
    for el in measure:
        if el.tag == "note":
            return False
        if (el.tag == "direction" and el.find("sound[@tempo]") is not None) or (el.tag == "sound" and el.get("tempo")):
            return True
    return False


def _slice(root: ET.Element, a_of, b_of) -> ET.Element:
    """A copy of the score `root` keeping, in each part, the measures a..b (positions, both
    included) that `a_of(numbers)` and `b_of(numbers)` give for its list of measure numbers."""
    root = copy.deepcopy(root)
    for part in root.findall("part"):
        measures = part.findall("measure")
        numbers = [m.get("number") for m in measures]
        a, b = a_of(numbers), b_of(numbers)
        if not 0 <= a <= b < len(measures):
            raise CutError(f"part {part.get('id')}: no measure left in the range asked")
        for label, upto in (("before", a), ("after", b + 1)):
            if 0 < upto < len(measures):
                cut = _open_at_end(measures[:upto])
                if cut:
                    raise CutError(f"cannot cut {label} measure {numbers[upto] if label == 'before' else numbers[upto - 1]} "
                                   f"(part {part.get('id')}): it would cut {', '.join(cut)}")
        head = measures[a]
        if a > 0:
            attrs, tempo = _state(measures[:a])
            own = head[0] if len(head) and head[0].tag == "attributes" else None
            if own is not None:
                for c in own:                       # what the measure says itself wins
                    attrs[_key_of(c)] = c
                head.remove(own)
            new = ET.Element("attributes")
            new.text, new.tail = "\n        ", "\n      "
            for c in sorted(attrs.values(), key=lambda c: (ORDER.index(c.tag) if c.tag in ORDER else len(ORDER), c.get("number", ""))):
                new.append(copy.deepcopy(c))
            head.insert(0, new)
            if tempo is not None and not _states_tempo_first(head):
                head.insert(1, copy.deepcopy(tempo))
        for i, m in enumerate(measures):
            if not a <= i <= b:
                part.remove(m)
    return root


def _text(root: ET.Element) -> str:
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(root, encoding="unicode")


def _parse(xml: str) -> ET.Element:
    root = ET.fromstring(xml.encode("utf-8"))
    if root.tag != "score-partwise":
        raise CutError(f"only a partwise MusicXML score can be cut (this one is <{root.tag}>)")
    return root


def _last_numbered(numbers: list, n) -> int:
    """Position of the last measure numbered `n`."""
    if str(n) not in numbers:
        raise CutError(f"no measure {n} in the score")
    return len(numbers) - 1 - numbers[::-1].index(str(n))


def cut_musicxml(xml: str, last: int | str) -> tuple[str, str, str]:
    """The partwise MusicXML `xml` in two scores: up to the measure numbered `last` (printed
    number, included), and from the next one on. -> (the first, the second, the printed number of
    the second's first measure)."""
    root = _parse(xml)
    numbers = [m.get("number") for m in root.find("part").findall("measure")]
    k = _last_numbered(numbers, last)
    if k + 1 >= len(numbers):
        raise CutError(f"measure {last} is the last one: nothing would follow the cut")
    head = _slice(root, lambda ns: 0, lambda ns: _last_numbered(ns, last))
    tail = _slice(root, lambda ns: _last_numbered(ns, last) + 1, lambda ns: len(ns) - 1)
    return _text(head), _text(tail), numbers[k + 1]
