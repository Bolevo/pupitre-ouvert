"""Musical cross-checks of .cht pages: hints for proof-reading, not errors.

    python pipeline/cht/audit.py scores/<work>                       # every movement
    python pipeline/cht/audit.py scores/<work> --movement 1 --pages 8-9
    python pipeline/cht/audit.py scores/<work> --same 1:1-16=17-32 --voices S,T

A piano reduction nearly always doubles the choir, and voices singing together
seldom attack a semitone apart: a transcription error usually breaks one of the
two. Reported (one line each, with the page to look at):

  piano   a sung note whose pitch class is not among the notes the piano sounds when it is attacked
  clash   two vocal staves attacking together a minor second / major seventh apart
  --same  M:A-B=C-D  the measures A..B and C..D of movement M hold the same music
          (a chorus repeating a duo): every difference between the two, voice by voice
  --against DIR      a second reading of the vocal lines, made without looking at the
          first (DIR/src/NNN.cht): every measure and voice where the two differ

Each line is a place to zoom on, in the voice or in the piano; many are the
composer's (a passing note, a pedal): the print decides.
"""
from __future__ import annotations

import argparse
import sys
from fractions import Fraction
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from pipeline.cht.parse import movement_files  # noqa: E402

VOCAL = ("S", "S2", "A", "A2", "T", "T2", "B", "B2")
PIANO = ("PR", "PR2", "PL", "PL2")
NAMES = ["c", "c#", "d", "eb", "e", "f", "f#", "g", "ab", "a", "bb", "b"]


def timeline(evs, pending: set[int]):
    """[(onset, end, [(pitch, attacked)])] of the notes of one voice line of a measure;
    returns it with the pitches tied into the next measure."""
    t = Fraction(0)
    out = []
    for e in evs:
        if e.kind == "clef":
            continue
        if e.kind == "note":
            out.append((t, t + e.dur, [(p, p.midi not in pending) for p in e.pitches]))
            pending = {p.midi for p, tied in zip(e.pitches, e.ties) if tied}
        else:
            pending = set()
        t += e.dur
    return out, pending


def measures_of(work: Path, movement: int):
    """[(page, measure, {voice: timeline})] of a movement, ties followed across measures."""
    pending: dict[str, set[int]] = {}
    out = []
    for pg in movement_files(work / "src", movement):
        for m in pg.measures:
            lines = {}
            for v, evs in m.voices.items():
                lines[v], pending[v] = timeline(evs, pending.get(v, set()))
            for v in list(pending):
                if v not in m.voices:
                    pending[v] = set()
            out.append((pg.page, m.number, lines))
    return out


def audit_movement(work: Path, movement: int, pages: range | None) -> list[str]:
    notes = []
    for page, num, lines in measures_of(work, movement):
        if pages is not None and page not in pages:
            continue
        piano = [(a, b, p.midi) for v in PIANO for a, b, ps in lines.get(v, []) for p, _ in ps]
        attacks: dict[Fraction, list[tuple[str, object]]] = {}
        for v in VOCAL:
            for a, _b, ps in lines.get(v, []):
                for p, attacked in ps:
                    if not attacked:
                        continue
                    attacks.setdefault(a, []).append((v, p))
                    sounding = sorted({m % 12 for x, y, m in piano if x <= a < y})
                    # a silent piano (chords between rests under the choir) says nothing
                    if sounding and p.midi % 12 not in sounding:
                        notes.append(f"p{page} m{num} piano  {v} {p} at {float(a):g}: piano has "
                                     f"{' '.join(NAMES[k] for k in sounding)}")
        for a, lst in sorted(attacks.items()):
            for i, (v1, p1) in enumerate(lst):
                for v2, p2 in lst[i + 1:]:
                    if v1 != v2 and (p1.midi - p2.midi) % 12 in (1, 11):
                        notes.append(f"p{page} m{num} clash  {v1} {p1} / {v2} {p2} at {float(a):g}")
    return notes


def against(work: Path, other: Path) -> list[str]:
    """Every difference between the vocal lines of `work` and those of a second, independent
    reading of the same pages in `other` (same layout: other/src/NNN.cht, notes only)."""
    def lines_of(folder: Path) -> dict:
        out = {}
        for mv in sorted({p.movement for p in movement_files(folder / "src")}):
            for page, num, lines in measures_of(folder, mv):
                out[(mv, num)] = (page, lines)
        return out
    def show(line) -> str:
        return " ".join(("+".join(str(p) + ("" if att else "(tied)") for p, att in ps)) + f":{float(b - a):g}"
                        + f"@{float(a):g}" for a, b, ps in line) or "rest"
    first, second = lines_of(work), lines_of(other)
    out = []
    for key in sorted(second):
        if key not in first:
            out.append(f"mvt {key[0]} m{key[1]}: not in {work.name}")
            continue
        page, a = first[key]
        _, b = second[key]
        for v in VOCAL:
            la = [(x, y, sorted((p.midi, att) for p, att in ps)) for x, y, ps in a.get(v, [])]
            lb = [(x, y, sorted((p.midi, att) for p, att in ps)) for x, y, ps in b.get(v, [])]
            if la != lb:
                out.append(f"p{page} mvt {key[0]} m{key[1]} {v}:\n      first   {show(a.get(v, []))}\n"
                           f"      second  {show(b.get(v, []))}")
    return out


def same(work: Path, spec: str, voices: list[str], octaves: bool = True) -> list[str]:
    mv, _, rest = spec.partition(":")
    first, _, second = rest.partition("=")
    a0, a1 = (int(x) for x in first.split("-"))
    b0, b1 = (int(x) for x in second.split("-"))
    by = {num: (page, lines) for page, num, lines in measures_of(work, int(mv))}
    out = []
    for k in range(a1 - a0 + 1):
        ma, mb = a0 + k, b0 + k
        if ma not in by or mb not in by:
            out.append(f"m{ma} / m{mb}: not transcribed yet")
            continue
        for v in voices:
            va, _, vb = v.partition(":")
            name = (lambda p: str(p)) if octaves else (lambda p: str(p).rstrip("0123456789"))
            la = [(float(a), float(b), [name(p) for p, _ in ps]) for a, b, ps in by[ma][1].get(va, [])]
            lb = [(float(a), float(b), [name(p) for p, _ in ps]) for a, b, ps in by[mb][1].get(vb or va, [])]
            if la != lb:
                show = lambda l: " ".join(f"{'+'.join(ps)}@{a:g}" for a, _b, ps in l) or "rest"  # noqa: E731
                out.append(f"p{by[ma][0]} m{ma} {va} != p{by[mb][0]} m{mb} {vb or va}:  {show(la)}  |  {show(lb)}")
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("work", type=Path, help="score folder, scores/<work>")
    ap.add_argument("--movement", type=int)
    ap.add_argument("--pages", help="printed pages, e.g. 8-9")
    ap.add_argument("--same", action="append", default=[], help="M:A-B=C-D (see above)")
    ap.add_argument("--voices", default="S,A,T,B", help="voices compared by --same; 'S:T' compares S of the "
                    "first span with T of the second")
    ap.add_argument("--pc", action="store_true", help="--same: compare note names, whatever the octave")
    ap.add_argument("--against", type=Path, help="folder of a second, independent reading (src/NNN.cht, notes "
                    "only): lists every vocal line that differs, measure by measure")
    a = ap.parse_args(argv)
    if a.against:
        lines = against(a.work, a.against)
        print("\n".join(lines))
        print(f"{len(lines)} vocal line(s) differ")
        return 0
    if a.same:
        for spec in a.same:
            lines = same(a.work, spec, a.voices.split(","), not a.pc)
            print(f"--same {spec}: {len(lines)} difference(s)")
            print("\n".join(lines))
        return 0
    pages = None
    if a.pages:
        lo, _, hi = a.pages.partition("-")
        pages = range(int(lo), int(hi or lo) + 1)
    movements = [a.movement] if a.movement else sorted({p.movement for p in movement_files(a.work / "src")})
    total = 0
    for mv in movements:
        lines = audit_movement(a.work, mv, pages)
        total += len(lines)
        if lines:
            print("\n".join(lines))
    print(f"{total} place(s) to look at")
    return 0


if __name__ == "__main__":
    sys.exit(main())
