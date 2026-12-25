"""The pages of movements sung in another order than printed (work.yaml `order`, pipeline/order.py).

pages/pages.json holds each printed page once, its measure boxes in source numbers. The pack shows
the pages in the order sung: for a movement with an `order`, a page is given once per pass that
sings on it, its boxes renumbered (performed numbers) and limited to that pass. Its image is then
marked, in violet (the colour of what the app adds to the print):

- the systems of the page that the pass does not sing are veiled (light white wash);
- with several passes, a label in the top margin, centred: the pass (« Chœur, 2e fois ») and, on
  the last page of the pass, what comes next (« › 2e reprise, p. 265 », or « Fine »): signs and
  the score's own word, the labels being in the language of whoever wrote them.

The music itself is never touched. Movements without `order`: their pages are as before, so the
packs of the other works do not change.
"""
from __future__ import annotations

from pathlib import Path

from order import Pass, performed

VIOLET = (122, 63, 208)            # #7A3FD0
VIOLET_BG = (241, 235, 251)
FONT = Path(__file__).resolve().parent / "fonts" / "AtkinsonHyperlegible-Bold-latin.ttf"


def pages_in_order(pages: list[dict], orders: dict[int, list[Pass]]) -> list[dict]:
    """pages.json entries (boxes: `mv` = movement number in work.yaml, `n` = source number) ->
    the pages to show, in order. An entry made for a pass carries `_mark`: what to draw on its
    image ({"veil": [system indices], "label": str | None, "pass": k}); the caller removes it."""
    expanded: dict[int, list[dict]] = {}
    for num, order in orders.items():
        where = {(b["n"]): (pi, b) for pi, pg in enumerate(pages) for b in pg["measures"] if b["mv"] == num}
        entries: list[dict] = []
        for k, s, n in performed(order):
            if s not in where:
                continue                       # a measure without a box: played, not shown
            pi, b = where[s]
            if not entries or entries[-1]["_src"] != pi or entries[-1]["_pass"] != k:
                entries.append({**{x: v for x, v in pages[pi].items() if x != "measures"},
                                "measures": [], "_src": pi, "_pass": k})
            entries[-1]["measures"].append({**b, "n": n})
        for i, e in enumerate(entries):
            k = e["_pass"]
            label = None
            if len(order) > 1:
                label = order[k].label
                last_of_pass = i + 1 == len(entries) or entries[i + 1]["_pass"] != k
                if last_of_pass:
                    nxt = next((x for x in entries[i + 1:] if x["_pass"] != k), None)
                    label += f" › {order[nxt['_pass']].label}, p. {nxt['page']}" if nxt else " · Fine"
            sung = {b["sys"] for b in e["measures"]}
            e["_mark"] = {"veil": [si for si in range(len(e["systems"])) if si not in sung],
                          "label": label, "pass": k}
        expanded[num] = entries
    out: list[dict] = []
    for pi, pg in enumerate(pages):
        rest = [b for b in pg["measures"] if b["mv"] not in expanded]
        if rest or not any(b["mv"] in expanded for b in pg["measures"]):
            out.append({**pg, "measures": rest})
        for entries in expanded.values():
            if entries and min(e["_src"] for e in entries) == pi:
                out += [{x: v for x, v in e.items() if x != "_src"} for e in entries]
    for e in out:
        e.pop("_pass", None)
    return out


def marked_name(img: str, k: int) -> str:
    stem, dot, ext = img.rpartition(".")
    return f"{stem}-{k + 1}.{ext}" if dot else f"{img}-{k + 1}"


def draw_marks(src: Path, dst: Path, systems: list[dict], veil: list[int], label: str | None) -> int:
    """The page image with its unsung systems veiled and the pass written above it, in a white band
    added on top (the page is framed close to its print: tools/omr/frame.py; its own margin could
    not hold the label without covering the page number or a staff). Returns the band's height:
    every coordinate of the page moves down by it (moved_down)."""
    from PIL import Image, ImageDraw, ImageFont
    im = Image.open(src).convert("RGBA")
    w, h = im.size
    if veil:
        wash = Image.new("RGBA", im.size, (0, 0, 0, 0))
        d = ImageDraw.Draw(wash)
        for si in veil:
            s = systems[si]
            d.rectangle([0, max(0, s["top"] - 4), w, min(h, s["bottom"] + 4)], fill=(255, 255, 255, 165))
        im = Image.alpha_composite(im, wash)
    im = im.convert("RGB")
    band = 0
    if label:
        size = round(w * 0.032)                            # 42 px on a 1300 px page
        font = ImageFont.truetype(str(FONT), size)
        while font.getlength(label) > w * 0.8 and size > 16:
            size -= 2
            font = ImageFont.truetype(str(FONT), size)
        tw = font.getlength(label)
        pad = round(size * 0.45)
        band = round(size + pad * 1.6 + 2 * pad)
        page = Image.new("RGB", (w, h + band), (255, 255, 255))
        page.paste(im, (0, band))
        im = page
        d = ImageDraw.Draw(im)
        cy = band / 2
        box = [w / 2 - tw / 2 - pad, cy - size / 2 - pad * 0.8, w / 2 + tw / 2 + pad, cy + size / 2 + pad * 0.8]
        d.rounded_rectangle(box, radius=pad, fill=VIOLET_BG, outline=VIOLET, width=max(2, size // 16))
        d.text((w / 2, cy), label, font=font, fill=VIOLET, anchor="mm")
    im.save(dst, "WEBP", quality=85)
    return band


def moved_down(entry: dict, dy: int) -> dict:
    """A copy of a pages.json entry for its image with dy px added on top (the entries of one page
    share their systems: each copy is its own)."""
    out = {**entry, "h": entry["h"] + dy}
    out["systems"] = [{**s, "top": s["top"] + dy, "bottom": s["bottom"] + dy,
                       **{k: [{**t, "top": t["top"] + dy, "bottom": t["bottom"] + dy} for t in s[k]]
                          for k in ("staves", "printed") if k in s}} for s in entry["systems"]]
    out["measures"] = [{**m, "y0": m["y0"] + dy, "y1": m["y1"] + dy} for m in entry["measures"]]
    return out
