"""A movement whose beginning is a movement of its own in the app (work.yaml `intro:`): the score
stays one file and is cut in two just before it is built (pipeline/musicxml_slice.py,
build_pack.build_cut). Nothing of the music may change: the two parts are, measure for measure and
note for note, what the whole movement was. Checked on the Kyrie of the examples, cut before its middle part."""
from __future__ import annotations

import json
import shutil
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "pipeline"))

from build_pack import APP_CUT, build, keys_of_part  # noqa: E402
from musicxml_slice import CutError, cut_musicxml  # noqa: E402

KYRIE = ROOT / "scores" / "schubert-kyrie"


# ---------- the cut itself, on a score small enough to read ----------

def note(step="C", octave=4, dur=4, extra="", staff=None):
    return (f"<note><pitch><step>{step}</step><octave>{octave}</octave></pitch><duration>{dur}</duration><voice>1</voice>"
            f"<type>whole</type>{f'<staff>{staff}</staff>' if staff else ''}{extra}</note>")


TEMPO = ('<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>60</per-minute>'
         '</metronome></direction-type><sound tempo="60"/></direction>')
WORDS = '<direction placement="above"><direction-type><words>L\'istesso tempo</words></direction-type></direction>'


def score(voice: list[str], piano: list[str]) -> str:
    """Two parts of as many measures as given (numbered from 1): a voice, a piano on two staves."""
    parts = ""
    for pid, measures in (("P1", voice), ("P2", piano)):
        parts += f'<part id="{pid}">' + "".join(f'<measure number="{i + 1}">{m}</measure>' for i, m in enumerate(measures)) + "</part>"
    return ('<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0"><part-list>'
            '<score-part id="P1"><part-name>Tenor</part-name></score-part><score-part id="P2"><part-name>Piano</part-name></score-part>'
            f"</part-list>{parts}</score-partwise>")


VOICE_START = ('<attributes><divisions>1</divisions><key><fifths>3</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time>'
               '<clef><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef></attributes>')
PIANO_START = ('<attributes><divisions>1</divisions><key><fifths>3</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time>'
               '<staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>')
TREBLE_LEFT = '<attributes><clef number="2"><sign>G</sign><line>2</line></clef></attributes>'
REST = "<note><rest/><duration>4</duration><voice>1</voice></note>"


def plain() -> str:
    return score([VOICE_START + TEMPO + REST, REST, WORDS + note("A", 3), note("B", 3)],
                 [PIANO_START + TEMPO + note(staff=1), TREBLE_LEFT + note("D", staff=1), WORDS + note("E", staff=1), note("F", staff=1)])


def measures(xml: str, part=0):
    return ET.fromstring(xml.encode()).findall("part")[part].findall("measure")


def test_the_two_scores_share_out_the_measures_and_keep_their_numbers():
    head, tail, first = cut_musicxml(plain(), 2)
    assert first == "3"
    assert [m.get("number") for m in measures(head)] == ["1", "2"]
    assert [m.get("number") for m in measures(tail)] == ["3", "4"]
    assert [m.get("number") for m in measures(tail, 1)] == ["3", "4"]
    # the first score is the start of the whole one, untouched
    whole = measures(plain())
    assert [ET.tostring(m) for m in measures(head)] == [ET.tostring(m) for m in whole[:2]]


def test_what_was_in_force_at_the_cut_is_written_at_the_start_of_the_second():
    _, tail, _ = cut_musicxml(plain(), 2)
    v, p = measures(tail)[0], measures(tail, 1)[0]
    assert [c.tag for c in v[0]] == ["divisions", "key", "time", "clef"]
    assert v[0].findtext("key/fifths") == "3" and v[0].findtext("clef/clef-octave-change") == "-1"
    # the piano: two staves, and the left hand in the clef it had changed to
    assert [(c.tag, c.get("number")) for c in p[0]] == [("divisions", None), ("key", None), ("time", None), ("staves", None), ("clef", "1"), ("clef", "2")]
    assert [c.findtext("sign") for c in p[0].findall("clef")] == ["G", "G"]
    # the tempo is stated again, as the score stated it, before the measure's own words; once
    for m in (v, p):
        assert [c.tag for c in m[:3]] == ["attributes", "direction", "direction"]
        assert m[1].find("sound").get("tempo") == "60" and m[2].findtext("direction-type/words") == "L'istesso tempo"
    assert tail.count('tempo="60"') == 2
    # the rest of the measures is as it was
    assert ET.tostring(measures(tail)[1]) == ET.tostring(measures(plain())[3])


def test_a_measure_that_states_its_own_tempo_or_attributes_keeps_them():
    faster = '<direction><direction-type><words>Allegro</words></direction-type><sound tempo="120"/></direction>'
    four_flats = '<attributes><key><fifths>-4</fifths></key></attributes>'
    xml = score([VOICE_START + TEMPO + REST, REST, four_flats + faster + note("A", 3), REST],
                [PIANO_START + TEMPO + note(staff=1), note(staff=1), four_flats + faster + note(staff=1), note(staff=1)])
    _, tail, _ = cut_musicxml(xml, 2)
    v = measures(tail)[0]
    assert v[0].findtext("key/fifths") == "-4" and v[0].findtext("divisions") == "1"   # its own key, the rest carried
    assert [c.tag for c in v[:2]] == ["attributes", "direction"] and v[1].find("sound").get("tempo") == "120"
    assert 'tempo="60"' not in tail


@pytest.mark.parametrize("what, last_of_head, first_of_tail", [
    ("a tie from measure 2", note("A", 3, extra='<tie type="start"/>'), note("A", 3, extra='<tie type="stop"/>')),
    ("a slur begun in measure 2", note("A", 3, extra='<notations><slur type="start" number="1"/></notations>'),
     note("B", 3, extra='<notations><slur type="stop" number="1"/></notations>')),
    ("a wedge begun in measure 2", '<direction><direction-type><wedge type="crescendo"/></direction-type></direction>' + note("A", 3),
     '<direction><direction-type><wedge type="stop"/></direction-type></direction>' + note("B", 3)),
])
def test_what_would_be_cut_in_two_is_refused_and_named(what, last_of_head, first_of_tail):
    xml = score([VOICE_START + TEMPO + REST, last_of_head, first_of_tail, REST],
                [PIANO_START + TEMPO + note(staff=1), note(staff=1), note(staff=1), note(staff=1)])
    with pytest.raises(CutError, match=f"cannot cut after measure 2.*{what}"):
        cut_musicxml(xml, 2)
    cut_musicxml(xml, 1)       # where nothing straddles the barline, it is cut
    cut_musicxml(xml, 3)


def test_a_tie_that_goes_on_in_another_voice_and_ends_before_the_cut_is_no_obstacle():
    tied = note("A", 3, extra='<tie type="start"/>')
    ends = note("A", 3, extra='<tie type="stop"/>').replace("<voice>1</voice>", "<voice>2</voice>")
    xml = score([VOICE_START + TEMPO + tied, ends, REST, REST], [PIANO_START + TEMPO + note(staff=1)] + [note(staff=1)] * 3)
    assert cut_musicxml(xml, 2)[2] == "3"


def test_a_cut_that_leaves_nothing_on_one_side_or_names_no_measure_is_refused():
    with pytest.raises(CutError, match="measure 4 is the last one"):
        cut_musicxml(plain(), 4)
    with pytest.raises(CutError, match="no measure 9"):
        cut_musicxml(plain(), 9)
    with pytest.raises(CutError, match="partwise"):
        cut_musicxml("<score-timewise/>", 1)


def test_the_key_names_of_each_part():
    keys = [{"m": 1, "name": "fa♯ mineur"}, {"m": 60, "name": "La majeur"}, {"m": 31, "name": None}]
    assert keys_of_part(keys, None, 47) == [{"m": 1, "name": "fa♯ mineur"}, {"m": 31, "name": None}]
    # the key in force where the second part starts is named at its first measure
    assert keys_of_part(keys, 48, None) == [{"m": 48, "name": None}, {"m": 60, "name": "La majeur"}]
    assert keys_of_part([{"m": 1, "name": "fa♯ mineur"}], 48, None) == [{"m": 48, "name": "fa♯ mineur"}]
    assert keys_of_part(None, 48, None) == [] and keys_of_part([{"m": 60, "name": "La majeur"}], 48, None) == [{"m": 60, "name": "La majeur"}]


# ---------- the Kyrie: the two movements are the whole one ----------

YAML = """id: t-op1
title: T
composer: C
defaultPart: T
{default}movements:
  - file: mvt1.musicxml
    id: mvt1
    title: "Kyrie"
    keys: [{{m: 1, name: "sol majeur"}}, {{m: 30, name: "la mineur"}}]
{intro}lyrics:
  1: {{id: la, label: "Texte", lang: la}}
"""
INTRO = '    intro: {id: mvt1-intro, title: "Début", last: 29}\n'


@pytest.fixture(scope="module")
def both(tmp_path_factory):
    """The movement built whole, and built with its beginning apart."""
    packs = {}
    for name, intro, default in (("whole", "", ""), ("cut", INTRO, "defaultMovement: mvt1\n")):
        work = tmp_path_factory.mktemp(name)
        shutil.copy(KYRIE / "mvt1.musicxml", work / "mvt1.musicxml")
        (work / "work.yaml").write_text(YAML.format(intro=intro, default=default), encoding="utf-8")
        (work / "pages").mkdir()
        pages = json.loads((KYRIE / "pages" / "pages.json").read_text(encoding="utf-8"))
        (work / "pages" / "pages.json").write_text(json.dumps(pages), encoding="utf-8")
        for p in pages:
            shutil.copy(KYRIE / "pages" / p["img"], work / "pages" / p["img"])
        out = build(work, work / "pack")
        packs[name] = (out, json.loads((out / "pack.json").read_text(encoding="utf-8")))
    return packs


K = 29                    # the beginning: measures 1 to 29


def without(d: dict, *keys) -> dict:
    return {k: v for k, v in d.items() if k not in keys}


def cut_ms(whole) -> int:
    return whole["movements"][0]["measures"][K]["t"]


def near(a, b) -> bool:
    """Times counted from another start: the same to the millisecond they are rounded to."""
    return abs(a - b) <= 1


def test_the_work_shows_the_beginning_then_the_rest_and_opens_at_the_rest(both):
    whole, cut = both["whole"][1], both["cut"][1]
    assert [m["id"] for m in whole["movements"]] == ["mvt1"]
    assert [(m["id"], m["title"]) for m in cut["movements"]] == [("mvt1-intro", "Début"), ("mvt1", "Kyrie")]
    assert cut["defaultMovement"] == "mvt1" and cut["app"] == APP_CUT
    # a work that is not cut says nothing new: its pack is what it always was, byte for byte
    assert "defaultMovement" not in whole and "app" not in whole and all("head" not in m for m in whole["movements"])
    intro, rest = cut["movements"]
    assert "head" not in intro
    # how long the beginning is: where the rest started in the whole movement
    assert rest["head"]["id"] == "mvt1-intro" and near(rest["head"]["ms"], cut_ms(whole))


def test_every_measure_is_the_one_it_was_with_its_printed_number(both):
    old = both["whole"][1]["movements"][0]["measures"]
    intro, rest = both["cut"][1]["movements"]
    assert [m["n"] for m in intro["measures"]] == [str(n) for n in range(1, 30)]
    assert [m["n"] for m in rest["measures"]] == [str(n) for n in range(30, 100)]
    assert [without(m, "id") for m in intro["measures"]] == [without(m, "id") for m in old[:K]]
    for a, b in zip(rest["measures"], old[K:]):
        assert without(a, "id", "t", "q") == without(b, "id", "t", "q")
        assert near(a["t"], b["t"] - old[K]["t"]) and a["q"] == b["q"] - old[K]["q"]


def test_every_note_is_the_one_it_was(both):
    old = both["whole"][1]["movements"][0]
    intro, rest = both["cut"][1]["movements"]

    def sounds(notes, dm=0, dt=0):
        rows = [({**without(n, "id", "ids", "t", "d"), "m": n["m"] - dm, "drawn": len(n.get("ids", [1]))}, n["t"] - dt, n["d"]) for n in notes]
        return sorted(rows, key=lambda r: (r[0]["part"], r[0]["m"], r[0]["midi"], r[1], r[2]))

    def same(xs, ys):
        assert len(xs) == len(ys)
        for (a, t, d), (b, u, e) in zip(xs, ys):
            assert a == b and near(t, u) and near(d, e)

    assert len(intro["notes"]) + len(rest["notes"]) == len(old["notes"])
    same(sounds(intro["notes"]), sounds([n for n in old["notes"] if n["m"] < K]))
    same(sounds(rest["notes"]), sounds([n for n in old["notes"] if n["m"] >= K], K, cut_ms(both["whole"][1])))
    assert near(rest["durationMs"], old["durationMs"] - cut_ms(both["whole"][1]))
    assert rest["lyricLines"] == old["lyricLines"] == intro["lyricLines"]


def test_tempo_key_and_clefs_are_those_in_force(both):
    old = both["whole"][1]["movements"][0]
    intro, rest = both["cut"][1]["movements"]
    assert intro["tempos"] == rest["tempos"] == old["tempos"]
    assert intro["keys"] == [{"m": 0, "name": "sol majeur"}] and rest["keys"] == [{"m": 0, "name": "la mineur"}]
    assert intro["clefs"]["6"] == [c for c in old["clefs"]["6"] if c["m"] < K]
    assert [c["m"] + K for c in rest["clefs"]["6"][1:]] == [c["m"] for c in old["clefs"]["6"] if c["m"] >= K]


NS = "{http://www.music-encoding.org/ns/mei}"
XML_ID = "{http://www.w3.org/XML/1998/namespace}id"


def shape(el):
    """An element of the engraving without its ids and its references to ids."""
    attrs = tuple(sorted((k, v) for k, v in el.attrib.items() if k not in (XML_ID, "startid", "endid", "plist", "sameas", "corresp", "copyof")))
    return el.tag.replace(NS, ""), attrs, (el.text or "").strip(), tuple(shape(c) for c in el)


def test_the_engraving_of_each_measure_is_the_one_it_was(both):
    """What the line of a voice is drawn from. One difference: the first measure of the rest
    states the tempo again (the app takes every <tempo> out of the line before drawing it)."""
    def load(which, name):
        root = ET.parse(both[which][0] / name).getroot()
        return root, list(root.iter(NS + "measure"))

    (old_root, old), (_, intro), (rest_root, rest) = load("whole", "mvt1.mei"), load("cut", "mvt1-intro.mei"), load("cut", "mvt1.mei")
    assert [shape(m) for m in intro] == [shape(m) for m in old[:K]]
    assert [shape(m) for m in rest[1:]] == [shape(m) for m in old[K + 1:]]
    first = shape(rest[0])
    assert [c[0] for c in first[3] if c not in shape(old[K])[3]] == ["tempo", "tempo"]
    assert tuple(c for c in first[3] if c[0] != "tempo") == shape(old[K])[3]
    # the staves, their clefs, the key and the time signature at the start of the rest
    assert shape(rest_root.find(f".//{NS}scoreDef")) == shape(old_root.find(f".//{NS}scoreDef"))


def test_each_page_box_goes_to_the_movement_that_now_holds_its_measure(both):
    old, new = both["whole"][1]["pages"], both["cut"][1]["pages"]
    assert [without(p, "measures") for p in new] == [without(p, "measures") for p in old]
    for a, b in zip(old, new):
        assert [without(m, "mv") for m in b["measures"]] == [without(m, "mv") for m in a["measures"]]
        assert [m["mv"] for m in b["measures"]] == ["mvt1-intro" if m["n"] <= K else "mvt1" for m in a["measures"]]


def test_the_default_movement_must_be_one_of_the_work(tmp_path):
    shutil.copy(KYRIE / "mvt1.musicxml", tmp_path / "mvt1.musicxml")
    (tmp_path / "work.yaml").write_text(YAML.format(intro="", default="defaultMovement: nowhere\n"), encoding="utf-8")
    with pytest.raises(ValueError, match="defaultMovement 'nowhere'"):
        build(tmp_path, tmp_path / "pack")
