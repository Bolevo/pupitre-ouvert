"""Works of other shapes than four voices and a piano, made from two chorales (pipeline/tests/deux-chorals):
one voice alone, two, three, a voice and a keyboard, instruments only, no printed pages. And one
written here, whose sopranos divide (`divided`).
The builder and the app must take them all (pipeline/tests/test_layouts.py, app/e2e).

    python pipeline/tests/layouts.py OUT_DIR      # writes OUT_DIR/<name>.zip for each layout
"""
from __future__ import annotations

import shutil
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "pipeline"))
from build_pack import build  # noqa: E402

EXAMPLE = Path(__file__).resolve().parent / "deux-chorals"

# name -> (parts kept: {name in the example: name in the variant}, pages kept)
LAYOUTS: dict[str, tuple[dict[str, str], bool]] = {
    "solo": ({"Tenor": "Tenor"}, False),
    "duo": ({"Soprano": "Soprano", "Alto": "Alto"}, False),
    "trio": ({"Soprano": "Soprano", "Alto": "Alto", "Bass": "Baritone"}, False),
    "voice-keyboard": ({"Soprano": "Soprano", "Bass": "Organ"}, False),
    "instruments": ({"Soprano": "Violin", "Bass": "Cello"}, False),
    "no-pages": ({"Soprano": "Soprano", "Alto": "Alto", "Tenor": "Tenor", "Bass": "Bass"}, False),
    "all": ({"Soprano": "Soprano", "Alto": "Alto", "Tenor": "Tenor", "Bass": "Bass"}, True),
}


def keep_parts(xml: str, keep: dict[str, str]) -> str:
    """The MusicXML with only the parts named in `keep`, renamed."""
    root = ET.fromstring(xml.encode("utf-8"))
    plist = root.find("part-list")
    gone = set()
    for el in list(plist):
        if el.tag == "part-group":
            plist.remove(el)
        elif el.tag == "score-part":
            name = el.findtext("part-name").strip()
            if name not in keep:
                gone.add(el.get("id"))
                plist.remove(el)
            else:
                el.find("part-name").text = keep[name]
                for extra in el.findall("part-abbreviation"):
                    el.remove(extra)
    for part in root.findall("part"):
        if part.get("id") in gone:
            root.remove(part)
    return ET.tostring(root, encoding="unicode")


def make(name: str, dest: Path) -> Path:
    """A work folder `dest/<name>` with that layout; returns it."""
    keep, pages = LAYOUTS[name]
    work = dest / name
    work.mkdir(parents=True)
    cfg = (EXAMPLE / "work.yaml").read_text(encoding="utf-8")
    cfg = cfg.replace("id: bach-deux-chorals", f"id: layout-{name}").replace('title: "Deux chorals"', f'title: "Deux chorals ({name})"')
    (work / "work.yaml").write_text(cfg, encoding="utf-8")
    for f in ("choral1.musicxml", "choral2.musicxml"):
        (work / f).write_text(keep_parts((EXAMPLE / f).read_text(encoding="utf-8"), keep), encoding="utf-8")
    if pages:
        shutil.copytree(EXAMPLE / "pages", work / "pages")
    return work


def make_zip(name: str, dest: Path) -> Path:
    pack = build(make(name, dest / "work"))
    out = dest / f"{name}.zip"
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(pack.rglob("*")):
            if f.is_file():
                z.write(f, f.relative_to(pack).as_posix())
    return out


def _note(step: str, octave: int, dur: int, kind: str, voice: int = 1, chord: bool = False) -> str:
    return (f"<note>{'<chord/>' if chord else ''}<pitch><step>{step}</step><octave>{octave}</octave></pitch>"
            f"<duration>{dur}</duration><voice>{voice}</voice><type>{kind}</type></note>")


def divided(dest: Path) -> Path:
    """dest/divided.zip: sixteen measures at 60 to the quarter. The sopranos divide, in a chord then
    in two voices; the altos rest three measures out of four and come in on a note the sopranos have."""
    start = ("<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time>"
             '<clef><sign>G</sign><line>2</line></clef></attributes><direction><sound tempo="60"/></direction>')
    rest = '<note><rest measure="yes"/><duration>4</duration></note>'
    chord = _note("E", 5, 2, "half") + _note("C", 5, 2, "half", chord=True) + _note("G", 4, 2, "half")
    voices = _note("E", 5, 4, "whole") + "<backup><duration>4</duration></backup>" + _note("A", 4, 4, "whole", voice=2)
    parts = {"Soprano": [chord, voices] * 8, "Alto": [rest, rest, rest, _note("A", 4, 4, "whole")] * 4}
    xml = '<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0"><part-list>'
    xml += "".join(f'<score-part id="{n}"><part-name>{n}</part-name></score-part>' for n in parts) + "</part-list>"
    for name, ms in parts.items():
        xml += f'<part id="{name}">' + "".join(f'<measure number="{i + 1}">{start if i == 0 else ""}{m}</measure>' for i, m in enumerate(ms)) + "</part>"
    work = dest / "work" / "divided"
    work.mkdir(parents=True)
    (work / "mvt1.musicxml").write_text(xml + "</score-partwise>", encoding="utf-8")
    (work / "work.yaml").write_text('id: layout-divided\ntitle: "Pupitre divisé"\nmovements:\n  - {file: mvt1.musicxml, id: m1, title: "1. Essai"}\n', encoding="utf-8")
    pack = build(work)
    out = dest / "divided.zip"
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(pack.rglob("*")):
            if f.is_file():
                z.write(f, f.relative_to(pack).as_posix())
    return out


if __name__ == "__main__":
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    for layout in LAYOUTS:
        print(make_zip(layout, out))
    print(divided(out))
    shutil.rmtree(out / "work")
