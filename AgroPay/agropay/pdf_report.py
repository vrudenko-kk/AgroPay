"""Offline, searchable A4 reports. No system fonts or printer required."""

from decimal import Decimal
from functools import lru_cache
from pathlib import Path
from struct import iter_unpack, unpack_from
from zlib import compress

from .domain import local
from .export_report import STATES, report_sections

WIDTH, HEIGHT, LEFT = 842, 595, 30
RIGHT, BOTTOM = WIDTH - LEFT, HEIGHT - 41
INK, GREEN, MUTED = ".10 .14 .11", ".09 .31 .16", ".32 .38 .34"
LINE, TINT, ALERT = ".84 .88 .84", ".94 .96 .93", ".68 .19 .12"
# Column proportions in the same order as report_sections(). The amount
# columns are wide enough for the demo, longer entries wrap without clipping.
COLUMNS = {
    "Сверка": (1, 1, 1, 1, 1, 1, 1),
    "Смета": (172, 60, 81, 81, 81, 81, 81, 81, 81),
    "Оплаты": (48, 60, 68, 71, 73, 152, 40, 26, 68, 74, 58),
    "Поставки": (78, 96, 58, 64, 216, 52, 34, 76, 105),
    "Принято": (512, 115, 150),
    "Возвраты": (59, 60, 58, 74, 176, 52, 35, 74, 102, 72),
    "Обращения": (112, 325, 119, 124, 90),
    "История условий": (74, 160, 285, 118, 145),
    "Срезы": (64, 156, 173, 128, 125, 135),
    "Сигналы": (191, 247, 344),
    "Проводки": (90, 49, 142, 185, 185, 121),
    "Решения": (28, 60, 88, 112, 62, 62, 170, 200),
    "Расхождения": (1,),
}
TITLES = {"Принято": "Принято с учётом корректировок", "Срезы": "Срезы отчёта",
          "Сигналы": "Требует внимания", "Решения": "История решений"}


def _stream(payload, extra=""):
    data = compress(payload)
    return (f"<< /Length {len(data)} /Filter /FlateDecode {extra} >>\nstream\n".encode()
            + data + b"\nendstream")


@lru_cache(maxsize=2)
def _font(style):
    # Only the bundled faces from scripts/build_report_fonts.py. They have one
    # horizontal metric per glyph, 2048 units per em and a Unicode format 12 map.
    data = (Path(__file__).resolve().parents[1] / "static" / f"InterReport-{style}.ttf").read_bytes()
    count = unpack_from(">H", data, 4)[0]
    tables = {tag: data[start:start + size] for tag, start, size in
              iter_unpack(">4s4xII", data[12:12 + count * 16])}
    cmap = tables[b"cmap"]
    offset = next(off for platform, enc, off in
                  iter_unpack(">HHI", cmap[4:4 + 8 * unpack_from(">H", cmap, 2)[0]])
                  if (platform, enc) == (3, 10))
    glyph = {}
    size = unpack_from(">I", cmap, offset + 4)[0]
    for lo, hi, gid in iter_unpack(">III", cmap[offset + 16:offset + size]):
        for cp in range(lo, hi + 1):
            glyph[chr(cp)] = gid + cp - lo
    widths = [round(w * 1000 / 2048) for w, in iter_unpack(">Hxx", tables[b"hmtx"])]
    # The two-byte text codes are the actual glyph IDs. ToUnicode makes copying
    # and searching Cyrillic text independent of the viewer's installed fonts.
    pairs = [f"<{gid:04x}> <{ord(ch):04x}>" for ch, gid in glyph.items()]
    codes = ["/CIDInit /ProcSet findresource begin 12 dict begin begincmap",
             "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
             "/CMapName /AgroPayReport def /CMapType 2 def",
             "1 begincodespacerange <0000> <ffff> endcodespacerange"]
    for pos in range(0, len(pairs), 100):
        group = pairs[pos:pos + 100]
        codes.extend([f"{len(group)} beginbfchar", *group, "endbfchar"])
    codes.append("endcmap CMapName currentdict /CMap defineresource pop end end")
    return glyph, widths, _stream(data, f"/Length1 {len(data)}"), _stream("\n".join(codes).encode())


class _PDF:
    """Small PDF 1.4 writer. Only static metadata and hex-encoded text are emitted."""

    def __init__(self):
        self.objects = [b"<< /Type /Catalog /Pages 2 0 R /Lang (ru-RU) >>", None]
        self.pages = []
        self.fonts = []
        for style in ("Regular", "Semibold"):
            _, widths, face, unicode_map = _font(style)
            name = f"/AgroPayReport-{style}"
            desc = self.add(f"<< /Type /FontDescriptor /FontName {name} /Flags 32 "
                            f"/FontBBox [-196 -235 1085 998] /ItalicAngle 0 /Ascent 969 "
                            f"/Descent -241 /CapHeight 728 /StemV 90 /FontFile2 {self.add(face)} >>")
            cid = self.add(f"<< /Type /Font /Subtype /CIDFontType2 /BaseFont {name} "
                           f"/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> "
                           f"/FontDescriptor {desc} /CIDToGIDMap /Identity "
                           f"/W [0 [{' '.join(map(str, widths))}]] >>")
            self.fonts.append(self.add(f"<< /Type /Font /Subtype /Type0 /BaseFont {name} "
                                       f"/Encoding /Identity-H /DescendantFonts [{cid}] "
                                       f"/ToUnicode {self.add(unicode_map)} >>"))

    def add(self, obj):
        self.objects.append(obj.encode() if isinstance(obj, str) else obj)
        return f"{len(self.objects)} 0 R"

    def finish(self):
        pages = []
        for n, ops in enumerate(self.pages, 1):
            _text(ops, RIGHT, HEIGHT - 20, f"{n} / {len(self.pages)}", 9, True, GREEN, True)
            content = self.add(_stream("\n".join(ops).encode()))
            pages.append(self.add(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {WIDTH} {HEIGHT}] "
                                  f"/Resources << /Font << /F0 {self.fonts[0]} /F1 {self.fonts[1]} >> >> "
                                  f"/Contents {content} >>"))
        self.objects[1] = f"<< /Type /Pages /Kids [{' '.join(pages)}] /Count {len(pages)} >>".encode()
        pdf = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
        offsets = ["0000000000 65535 f "]
        for n, obj in enumerate(self.objects, 1):
            offsets.append(f"{len(pdf):010d} 00000 n ")
            pdf.extend(f"{n} 0 obj\n".encode() + obj + b"\nendobj\n")
        xref = len(pdf)
        pdf.extend((f"xref\n0 {len(offsets)}\n" + "\n".join(offsets) +
                    f"\ntrailer\n<< /Root 1 0 R /Size {len(offsets)} >>\nstartxref\n{xref}\n%%EOF\n").encode())
        return bytes(pdf)


def _text(ops, x, y, value, size, bold=False, color=INK, right=False):
    glyph, widths, *_ = _font("Semibold" if bold else "Regular")
    codes = [glyph.get(c, glyph["?"]) for c in value]
    if right:
        x -= sum(widths[code] for code in codes) * size / 1000
    encoded = "".join(f"{code:04x}" for code in codes)
    ops.append(f"BT /F{int(bold)} {size} Tf {color} rg {x:.2f} {HEIGHT-y:.2f} Td <{encoded}> Tj ET")


def _rule(ops, y, color=LINE, height=.55):
    ops.append(f"{color} rg {LEFT} {HEIGHT-y:.2f} {RIGHT-LEFT} {height} re f")


def _format(value):
    if isinstance(value, Decimal):
        return format(value, ",f").replace(",", " ").replace(".", ",").removesuffix(",00")
    return str(value) if value is not None else ""


def _wrap(value, width, size, bold):
    glyph, widths, *_ = _font("Semibold" if bold else "Regular")
    # Hard wrap unbroken identifiers too. Each iteration consumes a non-empty line.
    rest = " ".join(_format(value).split())
    result = []
    while rest:
        total = 0
        for i, c in enumerate(rest):
            total += widths[glyph.get(c, glyph["?"])]
            if total * size > width * 1000:
                end = rest.rfind(" ", 0, i + 1)
                end = end if end > 0 else max(1, i)
                result.append(rest[:end])
                rest = rest[end:].lstrip()
                break
        else:
            result.append(rest)
            break
    return result or [""]


def report_pdf(s, role):
    """Return the same role-filtered advance snapshot as the CSV/XLSX exports."""
    sections = report_sections(s, role)
    pdf = _PDF()
    title = "Отчёт банка" if role == "bank" else "Отчёт хозяйства"

    def new_page():
        ops = []
        pdf.pages.append(ops)
        _text(ops, LEFT, 31, "AgroPay", 14, True, GREEN)
        _text(ops, LEFT + 82, 30, f"{title}   /   {s['farm']}", 10, True)
        _text(ops, RIGHT, 30, f"{s['advance']}   /   {s['id']}   /   {s['mode']}", 9, False, MUTED, True)
        _rule(ops, 42, GREEN, 1)
        _rule(ops, HEIGHT - 33)
        _text(ops, LEFT, HEIGHT - 20,
              "Учебный симулятор. Время указано по Москве. Возврат остатка не подтверждает погашение кредита.",
              8, False, MUTED)
        return ops, 47

    page, y = new_page()
    audit, policy = s["audit"], s["policy"]
    _text(page, LEFT, 68, "Движение аванса", 17, True)
    _text(page, RIGHT, 67, f"{STATES[s['status']]}   /   {local(s['time'])}", 10, True, GREEN, True)
    _text(page, LEFT, 87, f"Период закупок с {local(policy['start'])} до {local(policy['end'])} "
          "(не включительно)", 9, False, MUTED)
    failed = audit["errors"] or audit["delta"]
    _text(page, RIGHT, 87, "Требуется сверка" if failed else "Сверка пройдена", 9, True,
          ALERT if failed else GREEN, True)
    _text(page, LEFT, 105, f"Версия сметы {policy['version']}     /     Оплаты {audit['ACCEPTED']}"
          f"     /     Отказы {audit['REJECTED']}     /     Повторы {audit['REPLAY']}"
          f"     /     Приёмки {audit['deliveries']}", 9, True)
    y = 114
    if audit["errors"]:
        sections.insert(1, ("Расхождения", ("Причина",), [(e,) for e in audit["errors"]]))

    for name, headings, rows in sections:
        if not rows:
            continue
        summary = name == "Сверка"
        label = TITLES.get(name, name)
        proportions = COLUMNS[name]
        widths = [(RIGHT - LEFT) * n / sum(proportions) for n in proportions]
        right = [isinstance(v, (int, Decimal)) and not summary for v in rows[0]]
        size = 11 if summary else 8.5
        step = size + 2

        def lines(row, size, bold):
            return [_wrap(val, w - 10, size, bold) for val, w in zip(row, widths, strict=True)]

        def draw(cells, y, height, size, bold, color, count):
            x = LEFT
            for w, align, parts in zip(widths, right, cells, strict=True):
                for j, part in enumerate(parts[:count]):
                    _text(page, x + (w - 5 if align else 5), y + 4 + size + (size + 2) * j,
                          part, size, bold, color, align)
                x += w
            _rule(page, y + height)
            return y + height

        head = lines(headings, 8, True)
        head_height = max(map(len, head)) * 10 + 7
        need_head = True
        for index, row in enumerate(rows):
            data = lines(row, size, summary)
            while any(data):
                count = max(map(len, data))
                # Keep rows intact when they fit on a clean page. A very long
                # row can span pages, with repeated section and column headers.
                space = BOTTOM - y - (head_height + 27 if need_head else 0)
                if count * step + 7 > space and y > 47:
                    page, y = new_page()
                    need_head = True
                if need_head:
                    if not summary:
                        _text(page, LEFT, y + 19, label + (" (продолжение)" if index else ""), 11, True, GREEN)
                        y += 27
                    _rule(page, y + head_height, TINT, head_height)
                    y = draw(head, y, head_height, 8, True, MUTED, max(map(len, head)))
                    need_head = False
                count = min(count, int((BOTTOM - y - 7) // step))
                y = draw(data, y, count * step + 7, size, summary, GREEN if summary else INK, count)
                data = [parts[count:] for parts in data]
        y += 4
    return pdf.finish()
