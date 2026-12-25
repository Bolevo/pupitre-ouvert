"""A movement sung in another order than printed (work.yaml `order`, pipeline/order.py): only part of
it, or with its repeats written out. The compiled MusicXML and the pack never go back: the passes
follow one another, the measures numbered again; the pages of a pass sung again are shown again,
marked (pipeline/pass_pages.py)."""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "pipeline"))

from order import Pass, load_order, performed  # noqa: E402
from pass_pages import pages_in_order  # noqa: E402
from pipeline.cht import compile as comp  # noqa: E402
from pipeline.cht.parse import parse_text  # noqa: E402

FORM = [{"measures": "17-32", "label": "Chœur, 1re fois"}, {"measures": "33-48", "label": "1re reprise"},
        {"measures": "17-32", "label": "Chœur, 2e fois"}]


def test_the_passes_are_read_and_numbered_in_the_order_sung():
    order = load_order({"id": "m", "order": FORM})
    assert order[1] == Pass(33, 48, "1re reprise")
    sung = performed(order)
    assert len(sung) == 48 and sung[0] == (0, 17, 1) and sung[16] == (1, 33, 17) and sung[-1] == (2, 32, 48)
    # a source pickup (measure 0) keeps its number 0
    assert performed(load_order({"order": [{"measures": "0-3"}]}))[0] == (0, 0, 0)
    assert load_order({"id": "m"}) is None


@pytest.mark.parametrize("bad", [[], [{"measures": "32-17"}], [{"measures": "x"}],
                                 [{"measures": "1-4", "label": "A"}, {"measures": "5-8"}]])
def test_a_wrong_order_says_what_is_wrong(bad):
    with pytest.raises(ValueError, match="order"):
        load_order({"id": "m", "order": bad})


def _pages():
    """Three printed pages: a duo (m1-2), the chorus (m3-4, key change at m3), a reprise (m5-6)."""
    p1 = ("page 10\nmovement 1\nlyrics fr\nmeta key=0 time=2/4 tempo=80\n"
          "m 1\nT | c4:2\nT.fr| duo\nm 2\nT | d4:2\nT.fr| et\n")
    p2 = ("page 11\nmovement 1\nlyrics fr\nmeta key=0 time=2/4 tempo=80\n"
          "m 3\nmeta key=-1\nT | f4:4 g4:4\nT.fr| Fo- rêts\nm 4\nT | a4:2~\nT.fr| pai-\n")
    p3 = ("page 12\nmovement 1\nlyrics fr\nmeta key=-1 time=2/4 tempo=80\n"
          "m 5\nT | a4:4 bb4:4\nT.fr| sibles Dans\nm 6\nT | c5:2\nT.fr| nos\n")
    return [parse_text(t) for t in (p1, p2, p3)]


def test_the_score_is_unrolled_and_never_goes_back():
    order = load_order({"order": [{"measures": "3-4", "label": "C"}, {"measures": "1-2", "label": "D"},
                                  {"measures": "3-4", "label": "C2"}]})
    pages = comp.unroll(_pages(), order)
    # (the duo goes on into the chorus as printed, 2 -> 3: that boundary is not cut)
    assert [(p.page, [m.number for m in p.measures], p.pass_start) for p in pages] == [
        (11, [1, 2], True), (10, [3, 4], True), (11, [5, 6], False)]
    # each pass starts with the key in force before its first measure in the print: the chorus
    # with none (its own measure 3 brings the flat), the duo with the key of its page (none)
    assert pages[0].meta.key == 0 and pages[0].measures[0].meta.key == -1 and pages[1].meta.key == 0
    # a pass starting after the change, in the middle of the page: the flat is in force
    assert comp.unroll(_pages(), load_order({"order": [{"measures": "4-6"}]}))[0].meta.key == -1
    # the tie out of the last measure of a pass is dropped (in the print, m4 goes on into m5)
    assert pages[0].measures[1].voices["T"][-1].ties == [False]
    xml = comp.to_musicxml(comp.build(pages, comp.Options(parts=("T",))))
    assert re.findall(r'<measure[^>]* number="(\d+)"', xml) == [str(i) for i in range(1, 7)]
    assert '<tie type="start"' not in xml
    # the source pages are left as they were
    assert _pages()[1].measures[1].voices["T"][-1].ties == [True]


def test_a_pass_from_the_measure_printed_after_the_last_is_not_cut():
    # chorus (3-4) then the reprise (5-6) as printed, then the chorus again: the tie of m4 into m5
    # and the words go on across the first boundary, not the second
    order = load_order({"order": [{"measures": "3-4", "label": "C"}, {"measures": "5-6", "label": "R"},
                                  {"measures": "3-4", "label": "C2"}]})
    pages = comp.unroll(_pages(), order)
    assert [(p.page, [m.number for m in p.measures], p.pass_start) for p in pages] == [
        (11, [1, 2], True), (12, [3, 4], False), (11, [5, 6], True)]
    assert pages[0].measures[1].voices["T"][-1].ties == [True]   # m4 -> m5, sung on
    assert pages[2].measures[1].voices["T"][-1].ties == [False]  # the end: nothing follows it
    # a pass starting inside that tie is fine when it goes on from the pass before
    pages[1].measures[0].voices["T"][0].pitches = pages[0].measures[1].voices["T"][-1].pitches
    xml = comp.to_musicxml(comp.build(pages, comp.Options(parts=("T",))))
    assert xml.count('<tie type="start"') == 1


def test_a_pass_cannot_start_inside_a_tied_note():
    order = load_order({"order": [{"measures": "3-3"}]})
    pages = _pages()
    pages[0].measures[1].voices["T"][0].ties = [True]                        # m2: d4~
    pages[1].measures[0].voices["T"][0].pitches = pages[0].measures[1].voices["T"][0].pitches  # m3 goes on with it
    with pytest.raises(ValueError, match="tied"):
        comp.unroll(pages, order)


def _box(mv, n, sys, x0):
    return {"mv": mv, "n": n, "sys": sys, "x0": x0, "x1": x0 + 100, "y0": 0, "y1": 50}


def test_the_pages_are_given_again_for_each_pass_and_marked():
    listed = [
        {"page": 9, "img": "p009.webp", "systems": [{}], "measures": [_box(1, 1, 0, 0)]},          # another movement
        {"page": 10, "img": "p010.webp", "systems": [{}, {}], "measures": [_box(2, 1, 0, 0), _box(2, 2, 1, 0)]},
        {"page": 11, "img": "p011.webp", "systems": [{}, {}], "measures": [_box(2, 3, 0, 0), _box(2, 4, 1, 0)]},
        {"page": 12, "img": "p012.webp", "systems": [{}], "measures": [_box(2, 5, 0, 0), _box(2, 6, 0, 100)]},
    ]
    order = load_order({"order": [{"measures": "2-4", "label": "Chœur"}, {"measures": "5-6", "label": "Reprise"},
                                  {"measures": "3-4", "label": "Chœur, 2e fois"}]})
    out = pages_in_order(listed, {2: order})
    assert [(p["page"], [b["n"] for b in p["measures"]]) for p in out] == [
        (9, [1]), (10, [1]), (11, [2, 3]), (12, [4, 5]), (11, [6, 7])]
    assert [b["mv"] for p in out for b in p["measures"]] == [1] + [2] * 7
    marks = [p.get("_mark") for p in out]
    assert marks[0] is None
    assert marks[1] == {"veil": [0], "label": "Chœur", "pass": 0}           # its first system is not sung
    assert marks[2]["label"] == "Chœur › Reprise, p. 12"
    assert marks[3]["label"] == "Reprise › Chœur, 2e fois, p. 11"
    assert marks[4]["label"] == "Chœur, 2e fois · Fine" and marks[4]["pass"] == 2
    assert listed[1]["measures"][1]["n"] == 2                               # pages.json is left as it was


def test_one_pass_only_leaves_out_what_is_not_sung_without_labels():
    listed = [{"page": 1, "img": "p001.webp", "systems": [{}, {}], "measures": [_box(1, 1, 0, 0), _box(1, 2, 1, 0)]},
              {"page": 2, "img": "p002.webp", "systems": [{}], "measures": [_box(1, 3, 0, 0)]}]
    out = pages_in_order(listed, {1: load_order({"order": [{"measures": "2-3"}]})})
    assert [(p["page"], [b["n"] for b in p["measures"]], p["_mark"]) for p in out] == [
        (1, [1], {"veil": [0], "label": None, "pass": 0}), (2, [2], {"veil": [], "label": None, "pass": 0})]


def test_the_pack_shows_each_pass_on_its_own_marked_page(tmp_path):
    from PIL import Image
    from build_pack import build
    pages = _pages()
    order_cfg = [{"measures": "3-4", "label": "Chœur"}, {"measures": "1-2", "label": "Duo"},
                 {"measures": "3-4", "label": "Chœur, 2e fois"}]
    xml = comp.to_musicxml(comp.build(comp.unroll(pages, load_order({"order": order_cfg})), comp.Options(parts=("T",))))
    (tmp_path / "mvt1.musicxml").write_text(xml, encoding="utf-8")
    import yaml
    (tmp_path / "work.yaml").write_text(yaml.safe_dump({"id": "t", "title": "T", "movements": [
        {"file": "mvt1.musicxml", "id": "m1", "title": "M", "order": order_cfg}]}, allow_unicode=True), encoding="utf-8")
    (tmp_path / "pages").mkdir()
    listed = []
    for k, pg in enumerate((10, 11, 12)):
        Image.new("RGB", (1300, 1800), "white").save(tmp_path / "pages" / f"p{pg:03d}.webp", "WEBP")
        listed.append({"page": pg, "img": f"p{pg:03d}.webp", "w": 1300, "h": 1800,
                       "systems": [{"top": 150, "bottom": 800}, {"top": 900, "bottom": 1600}],
                       "measures": [{"mv": 1, "n": 2 * k + 1, "sys": 0, "x0": 100, "x1": 600, "y0": 150, "y1": 800},
                                    {"mv": 1, "n": 2 * k + 2, "sys": 1, "x0": 100, "x1": 600, "y0": 900, "y1": 1600}]})
    (tmp_path / "pages" / "pages.json").write_text(json.dumps(listed), encoding="utf-8")
    pack = json.loads((build(tmp_path) / "pack.json").read_text(encoding="utf-8"))
    assert [(p["page"], p["img"], [b["n"] for b in p["measures"]]) for p in pack["pages"]] == [
        (11, "pages/p011-1.webp", [1, 2]), (10, "pages/p010-2.webp", [3, 4]), (11, "pages/p011-3.webp", [5, 6])]
    assert [m["n"] for m in pack["movements"][0]["measures"]] == ["1", "2", "3", "4", "5", "6"]
    img = Image.open(tmp_path / "pack" / "pages" / "p011-3.webp").convert("RGB")
    top = img.crop((300, 0, 1000, 150))
    violet = sum(1 for x in range(top.width) for y in range(top.height)
                 if (px := top.getpixel((x, y)))[2] > 150 and px[1] < 120)
    assert violet > 200                                    # the label is above the page
    assert img.getpixel((650, 1200)) == (255, 255, 255)   # nothing drawn over the music
    # in a band added on top of the page (cropped close to its print: no margin to write in), the
    # boxes moved down with the page, each marked page once
    band = img.height - 1800
    assert 40 < band < 120
    for p in pack["pages"]:
        assert p["h"] == 1800 + band
        assert [s["top"] for s in p["systems"]] == [150 + band, 900 + band]
        assert [(b["y0"], b["y1"]) for b in p["measures"]] == [(150 + band, 800 + band), (900 + band, 1600 + band)]
    assert json.loads((tmp_path / "pages" / "pages.json").read_text(encoding="utf-8")) == listed


def test_an_archive_with_an_order_opens_again_with_its_printed_pages(tmp_path):
    """What publish.py makes of a movement with repeats (a first and a second ending), then reopen.py:
    the archive is sound, and the folder made of it has the pages as printed, not the marked ones."""
    import shutil

    import check_pack
    import reopen
    from publish import write_archive
    wd = tmp_path / "locus"
    shutil.copytree(ROOT / "scores" / "locus-iste", wd, ignore=shutil.ignore_patterns("pack", "img", "render", "source*"))
    cfg = (wd / "work.yaml").read_text(encoding="utf-8")
    passes = ", ".join(f'{{measures: {m}, label: "{t}"}}' for m, t in (("1-12", "A"), ("1-11", "A, 2e fois"), ("13-20", "B")))
    cfg = cfg.replace("id: mvt1,", f"id: mvt1, order: [{passes}],")
    assert "order" in cfg
    (wd / "work.yaml").write_text(cfg, encoding="utf-8")
    comp.compile_movement(wd, 1)
    pack, _ = write_archive(wd, tmp_path / "a.zip")
    files = check_pack.read_archive(tmp_path / "a.zip")
    assert check_pack.check(files)[0] == []
    assert [m["n"] for m in pack["movements"][0]["measures"]] == [str(i) for i in range(1, 32)]
    assert [p["page"] for p in pack["pages"]] == [8, 8, 8, 9]
    assert reopen.main([str(tmp_path / "a.zip"), "--scores", str(tmp_path / "again")]) == 0
    again = next((tmp_path / "again").iterdir())
    for img in ("p008.webp", "p009.webp", "p010.webp"):
        assert (again / "pages" / img).read_bytes() == (wd / "pages" / img).read_bytes()
    assert not list((again / "pages").glob("p*-*.webp"))
    write_archive(again, tmp_path / "b.zip")
    assert (tmp_path / "a.zip").read_bytes() == (tmp_path / "b.zip").read_bytes()
