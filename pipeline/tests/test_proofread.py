"""pipeline/proofread.py: what is left to read again, page by page; publish.py says it too."""
from __future__ import annotations

import json
import os
import shutil
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
for p in (ROOT, ROOT / "pipeline"):
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))

import proofread  # noqa: E402
import reopen  # noqa: E402
from publish import write_archive  # noqa: E402

LOCUS = ROOT / "scores" / "locus-iste"


@pytest.fixture()
def opened(tmp_path):
    """The example's archive opened again: its transcription, and work/img/ to set it against."""
    wd = tmp_path / "locus-iste"
    shutil.copytree(LOCUS, wd, ignore=shutil.ignore_patterns("pack", "img", "render", "source*"))
    write_archive(wd, tmp_path / "a.zip")
    assert reopen.main([str(tmp_path / "a.zip"), "--scores", str(tmp_path / "again")]) == 0
    return next((tmp_path / "again").iterdir())


def touch_later(path: Path, by: float) -> None:
    t = path.stat().st_mtime + by
    os.utime(path, (t, t))


def test_a_right_transcription_leaves_nothing_to_go_back_to(opened, capsys):
    assert [s.page for s in proofread.states(opened)] == [json.loads((LOCUS / "pages" / "pages.json").read_text())[i]["page"] for i in range(3)]
    assert proofread.left(opened) == []
    # asked for by name, an archive opened again is no more trusted than another: nothing was compared
    assert proofread.main([str(opened)]) == 0
    assert "To go back to: 3 page(s) of 3" in capsys.readouterr().out


def test_a_page_written_again_is_to_be_compared_again(opened):
    first = sorted((opened / "src").glob("*.cht"))[0]
    touch_later(first, 3600)
    left = proofread.left(opened)
    assert len(left) == 1 and left[0].startswith(f"page {first.stem}: never compared")
    shot = opened / "work" / "render" / f"{first.stem}_cmp_s1.png"
    shot.parent.mkdir(parents=True, exist_ok=True)
    shot.write_bytes(b"")
    touch_later(shot, 7200)
    assert proofread.left(opened) == []


def test_a_wrong_note_and_a_wrong_length_are_said(opened):
    pages = sorted((opened / "src").glob("*.cht"))
    lines = pages[0].read_text(encoding="utf-8").splitlines()
    i = next(k for k, line in enumerate(lines) if line.startswith("S ") and "|" in line and " g4" in line)
    lines[i] = lines[i].replace(" g4", " a4", 1)
    pages[0].write_text("\n".join(lines) + "\n", encoding="utf-8")
    text = pages[1].read_text(encoding="utf-8")
    j = text.index("\nB ")
    pages[1].write_text(text[:j] + text[j:].replace("|", "| c3:4", 1), encoding="utf-8")
    left = "\n".join(proofread.left(opened))
    assert f"page {pages[0].stem}: 1 measure(s) listed by heads.py" in left
    assert any(line.startswith(f"page {pages[1].stem}: ") and "error(s) of check.py" in line for line in left.splitlines())


def test_a_measure_looked_at_and_right_is_set_aside(opened, capsys):
    """heads.py takes a sign for a head now and then: `# checked` on the voice's line settles it."""
    from pipeline.cht import heads
    listed = [r for r in heads.judge([c for f in sorted((opened / "src").glob("*.cht")) for c in heads.cells_of(opened / "work", f)])[0] if r[3]]
    assert listed                                           # (the pages of an archive are smaller than the scan)
    page, n, voice, _ = listed[0]
    f = next(p for p in (opened / "src").glob("*.cht") if int(p.stem) == page)
    from pipeline.cht.parse import parse_file
    k = next(m for m in parse_file(f).measures if m.number == n).voice_lines[voice] - 1
    before = next(s for s in proofread.states(opened) if s.page == page).heads
    lines = f.read_text(encoding="utf-8").splitlines()
    lines[k] += "   # checked"
    f.write_text("\n".join(lines) + "\n", encoding="utf-8")
    after = next(s for s in proofread.states(opened) if s.page == page)
    assert (after.heads, after.settled) == (before - 1, 1)


def test_without_the_pictures_of_the_pages_nothing_is_claimed(capsys):
    assert proofread.left(LOCUS) == [] or (LOCUS / "work" / "img").exists()


def test_a_misprint_corrected_is_set_against_what_the_page_prints(opened):
    """`a4:4[g4]`: a4 is sung, the page prints g4: heads.py looks for the head at g4."""
    from pipeline.cht import heads
    from pipeline.cht.parse import parse_file
    f = sorted((opened / "src").glob("*.cht"))[0]
    lines = f.read_text(encoding="utf-8").splitlines()
    i = next(k for k, line in enumerate(lines) if line.startswith("S ") and " g4:" in line)
    tok = next(t for t in lines[i].split() if t.startswith("g4:") and "~" not in t)
    wanted = [c[3] for c in heads.cells_of(opened / "work", f)]
    lines[i] = lines[i].replace(tok, tok.replace("g4", "a4", 1) + "[g4]", 1)
    f.write_text("\n".join(lines) + "\n", encoding="utf-8")
    assert any(e.printed for m in parse_file(f).measures for e in m.voices.get("S", []))
    assert [c[3] for c in heads.cells_of(opened / "work", f)] == wanted


def test_the_staves_of_a_work_are_read_without_pyyaml(opened, monkeypatch):
    """No network, nothing installed: the crops and the checks still work (docs/CREER.md)."""
    from pipeline.cht import workdir
    with_yaml = workdir.work_staves(opened / "work")
    monkeypatch.setitem(sys.modules, "yaml", None)
    assert workdir.work_staves(opened / "work") == with_yaml == ["S", "A", "T", "B"]
