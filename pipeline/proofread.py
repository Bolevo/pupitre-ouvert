"""Where a transcription stands against its pages: what was checked, what is left to read again.

    python pipeline/proofread.py scores/<work>          # every page
    python pipeline/proofread.py scores/<work> --pages 8-9

`OK` from pipeline/publish.py says that the app can open the archive; it says nothing of the notes.
This table does what can be done about them by counting, one line per page:

  errors     what pipeline/cht/check.py finds wrong (durations, ties, syllables)
  heads      measures where a note written has no head at its height on the page (pipeline/cht/heads.py)
  compared   whether pipeline/cht/render.py --compare was run on the page as it is written now
             (whether its pictures were looked at, only the reader knows)
  doubts     the places marked `# ?`

It ends with the pages to go back to. pipeline/publish.py prints the same list with its verdict; of an
archive opened again (pipeline/reopen.py), only for the pages written since.
"""
from __future__ import annotations

import argparse
import json
import sys
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


@dataclass
class PageState:
    file: str                  # 008, 009b
    page: int
    errors: int = 0
    heads: int = 0
    compared: bool = False
    doubts: int = 0
    kept: bool = False         # a page of an archive opened again, not written since
    settled: int = 0           # measures listed by heads.py, looked at on the page and marked `# checked`

    @property
    def again(self) -> list[str]:
        """Why the page is to be gone back to (empty: nothing left that can be counted)."""
        out: list[str] = []
        if self.errors:
            out.append(f"{self.errors} error(s) of check.py")
        if self.heads:
            out.append(f"{self.heads} measure(s) listed by heads.py")
        if not self.compared:
            out.append("never compared with the page as it is written now (render.py --compare)")
        return out


def pages_of(text: str) -> set[int]:
    out: set[int] = set()
    for part in text.split(","):
        lo, _, hi = part.partition("-")
        out.update(range(int(lo), int(hi or lo) + 1))
    return out


def states(work: Path) -> list[PageState]:
    """The state of every page of <work>/src. Pages without their picture (work/img, made by
    tools/omr/pages.py or pipeline/reopen.py) cannot be set against anything: left out."""
    from pipeline.cht import check, heads, workdir
    from pipeline.cht.measures import load_measures
    from pipeline.cht.parse import ChtError, parse_file
    tables = work / "work"
    parsed, broken, cells = [], [], []
    for cht in sorted((work / "src").glob("*.cht")):
        try:
            page = parse_file(cht)
        except ChtError:
            broken.append(cht)
            continue
        if page.page is None or not (tables / "img" / f"p{page.page:03d}.png").exists():
            continue
        parsed.append((cht, page))
        cells += heads.cells_of(tables, cht)
    out = {str(cht.resolve()): PageState(cht.stem, page.page) for cht, page in parsed}
    issues = check.check_pages([p for _, p in parsed], load_measures(tables / "measures.tsv"), None, workdir.work_staves(tables))
    for i in issues:
        st = out.get(str(Path(i.path).resolve()))
        if st and i.level == "E":
            st.errors += 1
    for number, n, voice, items in heads.judge(cells)[0] if cells else []:
        for cht, page in parsed:
            m = next((m for m in page.measures if m.number == n), None) if page.page == number else None
            if items and m is not None and voice in m.voice_lines:
                line = cht.read_text(encoding="utf-8").splitlines()[m.voice_lines[voice] - 1]
                st = out[str(cht.resolve())]
                if "# checked" in line:
                    st.settled += 1
                else:
                    st.heads += 1
                break
    for cht, _page in parsed:
        st = out[str(cht.resolve())]
        st.doubts = cht.read_text(encoding="utf-8").count("# ?")
        shots = list((tables / "render").glob(f"{cht.stem}_cmp_s*.png"))
        st.compared = bool(shots) and max(s.stat().st_mtime for s in shots) >= cht.stat().st_mtime
        layout = tables / "img" / f"p{st.page:03d}.json"
        if layout.exists() and cht.stat().st_mtime <= layout.stat().st_mtime:
            st.kept = bool(json.loads(layout.read_text(encoding="utf-8")).get("reopened"))
    for cht in broken:                                  # not even read: an error of its own
        out[str(cht)] = PageState(cht.stem, int("".join(c for c in cht.stem if c.isdigit()) or 0), errors=1)
    return sorted(out.values(), key=lambda s: s.file)


def left(work: Path) -> list[str]:
    """One line per page to go back to, for pipeline/publish.py; [] when there is none, or nothing
    to compare with (no page pictures here)."""
    return [f"page {s.file}: {'; '.join(s.again)}" for s in states(work) if s.again and not s.kept]


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("work", type=Path, help="score folder (scores/<work>)")
    ap.add_argument("--pages", help="only these printed pages, e.g. 8-9")
    a = ap.parse_args(argv)
    rows = states(a.work)
    if a.pages:
        keep = pages_of(a.pages)
        rows = [r for r in rows if r.page in keep]
    if not rows:
        print(f"nothing to compare: no page of {a.work / 'src'} has its picture in {a.work / 'work' / 'img'} (tools/omr/pages.py)")
        return 0
    print("page   errors  heads  compared  doubts")
    for r in rows:
        print(f"{r.file:<6} {r.errors:>6} {r.heads:>6}  {'yes' if r.compared else 'NO':>8} {r.doubts:>7}"
              + (f"   ({r.settled} listed by heads.py, marked checked)" if r.settled else ""))
    again = [r for r in rows if r.again]
    if again:
        print(f"To go back to: {len(again)} page(s) of {len(rows)}")
        for r in again:
            print(f"  page {r.file}: {'; '.join(r.again)}")
    else:
        print(f"Nothing left that can be counted on {len(rows)} page(s). What only the eye finds (a rhythm, an accidental, a word) "
              f"is on the comparison pictures: work/render/")
    return 0


if __name__ == "__main__":
    sys.exit(main())
