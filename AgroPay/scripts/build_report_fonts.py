"""Regenerate the embedded report fonts after changing the Inter WOFF2 files.

Development only: pip install fonttools brotli
                  python3 scripts/build_report_fonts.py
The application itself reads static TrueType metrics with the standard library.
"""

from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables._c_m_a_p import CmapSubtable
from fontTools.varLib.instancer import instantiateVariableFont

STATIC = Path(__file__).resolve().parents[1] / "static"


def build(weight, style):
    outlines, metrics, cmap = {}, {}, {}
    for source in ("latin", "cyrillic"):
        original = TTFont(STATIC / f"{source}.woff2")
        font = instantiateVariableFont(original, {"wght": weight})
        glyphs = font.getGlyphSet()
        assert font["head"].unitsPerEm == 2048
        for cp, glyph in {0: ".notdef", **font.getBestCmap()}.items():
            if cp in cmap:
                continue
            key = f"uni{cp:04X}" if cp else ".notdef"
            if cp:
                cmap[cp] = key
            pen = DecomposingRecordingPen(glyphs)
            glyphs[glyph].draw(pen)
            dest = TTGlyphPen(None)
            pen.replay(dest)
            outlines[key] = dest.glyph()
            metrics[key] = font["hmtx"][glyph]

    # The web subsets omit the ruble. Adapt the Cyrillic Р with a second bar.
    pen = TTGlyphPen(None)
    outlines[cmap[ord("Р")]].draw(pen, None)
    thick = 135 if weight == 400 else 183
    for y, end in ((530, 485), (202, 894)):
        pen.moveTo((44, y))
        pen.lineTo((44, y + thick))
        pen.lineTo((end, y + thick))
        pen.lineTo((end, y))
        pen.closePath()
    cmap[0x20BD] = "uni20BD"
    outlines["uni20BD"] = pen.glyph()
    metrics["uni20BD"] = (metrics[cmap[ord("Р")]][0], 44)

    fb = FontBuilder(2048, isTTF=True)
    fb.setupGlyphOrder(list(outlines))
    fb.setupCharacterMap(cmap)
    # Format 12 maps Unicode ranges to consecutive glyph IDs in the PDF reader.
    full = CmapSubtable.newSubtable(12)
    full.platformID, full.platEncID, full.language, full.cmap = 3, 10, 0, cmap.copy()
    fb.font["cmap"].tables.append(full)
    fb.setupGlyf(outlines)
    fb.setupHorizontalMetrics(metrics)
    fb.setupHorizontalHeader(ascent=1984, descent=-494)
    fb.setupNameTable({
        "familyName": "AgroPay Report", "styleName": style,
        "fullName": f"AgroPay Report {style}", "psName": f"AgroPayReport-{style}",
        "copyright": "Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter)",
        "licenseDescription": (STATIC / "Inter-LICENSE.txt").read_text(encoding="utf-8"),
        "licenseInfoURL": "https://openfontlicense.org/",
    })
    fb.setupOS2(sTypoAscender=1984, sTypoDescender=-494, usWinAscent=2269,
                usWinDescent=660, sCapHeight=1490, usWeightClass=weight)
    fb.setupPost(keepGlyphNames=False)
    fb.font.recalcTimestamp = False
    fb.font["head"].created = fb.font["head"].modified = 3800000000
    fb.save(STATIC / f"InterReport-{style}.ttf")


if __name__ == "__main__":
    build(400, "Regular")
    build(650, "Semibold")
