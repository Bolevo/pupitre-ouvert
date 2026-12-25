"""What is sung, in order: a movement's `order` in work.yaml (docs/CHT_FORMAT.md, « Ordre chanté »).

The sources follow the print: src/*.cht, work/measures.tsv and pages/pages.json number the measures
as they are printed, once each ("source numbers"). A movement may be sung otherwise: only part of
it (a soloist's air left out), or with its repeats (« On reprend le chœur page 262 »). Its `order`
lists the passes, each a range of source measures:

    order:
      - {measures: 17-32, label: "Chœur"}
      - {measures: 33-48, label: "1re reprise"}
      - {measures: 17-32, label: "Chœur, 2e fois"}

The app never goes back: the compiled MusicXML and the pack are linear, the passes written out one
after the other, the measures numbered again in the order sung ("performed numbers": from 1, or
from 0 when the first source measure is a pickup, numbered 0). The pages of a pass sung again are
shown again (pipeline/build_pack.py). Pure Python: build_pack runs without music21.
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Pass:
    first: int                 # source numbers, inclusive
    last: int
    label: str | None = None


def load_order(mv: dict) -> list[Pass] | None:
    """The passes of a work.yaml movement, or None when it is sung as printed."""
    raw = mv.get("order")
    if raw is None:
        return None
    name = mv.get("id", mv.get("file", "?"))
    if not isinstance(raw, list) or not raw:
        raise ValueError(f"work.yaml: `order` of {name} lists passes: [{{measures: 17-32, label: …}}, …]")
    out = []
    for p in raw:
        span = str((p or {}).get("measures", "")).replace("–", "-")
        a, sep, b = span.partition("-")
        if not (a.strip().isdigit() and (not sep or b.strip().isdigit())):
            raise ValueError(f"work.yaml: `order` of {name}: measures {span!r} is not 'first-last'")
        first, last = int(a), int(b) if sep else int(a)
        if last < first:
            raise ValueError(f"work.yaml: `order` of {name}: measures {span!r} go backwards")
        out.append(Pass(first, last, p.get("label")))
    if len(out) > 1 and not all(p.label for p in out):
        raise ValueError(f"work.yaml: `order` of {name}: with several passes, each has a `label` "
                         "(it is written on its pages)")
    return out


def performed(order: list[Pass]) -> list[tuple[int, int, int]]:
    """[(pass index, source number, performed number)] in the order sung."""
    n = 0 if order[0].first == 0 else 1
    out = []
    for k, p in enumerate(order):
        for s in range(p.first, p.last + 1):
            out.append((k, s, n))
            n += 1
    return out

