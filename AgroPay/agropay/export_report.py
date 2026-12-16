"""Read-only, role-specific report tables for downloading an advance snapshot."""

import csv
import io
import re
from collections import defaultdict
from datetime import datetime
from decimal import Decimal
from xml.etree.ElementTree import Element, SubElement, tostring
from zipfile import ZIP_DEFLATED, ZipFile

from .domain import MSK, categories, local, require
from .reports import signals

UNITS = {"t": "т", "kg": "кг", "l": "л", "pcs": "шт.", "ha": "га", "m3": "м³", "service": "усл."}
STATES = {
    "DRAFT": "До выдачи",
    "ISSUED": "Выдан",
    "ACTIVE": "Активен",
    "FROZEN": "Заморожен",
    "EXPIRED": "Срок истёк",
    "RETURNED": "Остаток возвращён",
    "CLOSED": "Закрыт",
}


def _rub(cents):
    return Decimal(cents).scaleb(-2)


def report_sections(s, role):
    """Return (section, headings, rows) with exact rubles and quantities.

    Only explicitly selected fields are public. Payments and refunds come from
    posted events, so a failed or replayed request never duplicates a line.
    """
    require(role in ("bank", "farmer"), "Нет доступа")
    audit, policy = s["audit"], s["policy"]
    cats = categories(policy)
    tables = []

    def add(title, heading, rows):
        tables.append((title, tuple(heading.split("|")), list(rows)))

    def product(line):
        return (
            s["catalog"][line["item"]]["name"],
            Decimal(line["qty"]),
            UNITS.get(line["unit"], line["unit"]),
            _rub(line["amount"]),
        )

    add(
        "Сверка",
        "Выдано, ₽|Поставщикам, ₽|Возвраты, ₽|Чистый расход, ₽|Банку, ₽|Кошелёк, ₽|Расхождение, ₽",
        [
            tuple(
                _rub(audit[k])
                for k in ("issued", "gross", "refunds", "net", "returned", "balance", "delta")
            )
        ],
    )
    gross = defaultdict(int)
    for payment in s["paid"].values():
        gross[payment["cat"]] += payment["amount"]
    add(
        "Смета",
        "Статья|Доля, %|План, ₽|Лимит, ₽|Оплаты, ₽|Возвраты, ₽|Расход, ₽|Остаток, ₽|Доступно, ₽",
        [
            (
                title,
                Decimal(policy["shares"][k]).scaleb(-2),
                _rub(s["plans"][k]),
                _rub(policy["limits"][k]),
                _rub(gross[k]),
                _rub(gross[k] - s["spent"][k]),
                _rub(s["spent"][k]),
                _rub(policy["limits"][k] - s["spent"][k]),
                _rub(s["available"][k]),
            )
            for k, title in cats.items()
        ],
    )
    docs, corrections = defaultdict(list), {}
    for d in s["docs"].values():
        docs[d["payment"], d["item"]].append(d["id"])
        if d.get("used"):
            corrections[d["used"]] = d["id"]
    add(
        "Оплаты",
        "Платёж|Дата|Продавец|Счёт|Статья|Товар|Кол-во|Ед.|Сумма, ₽|УПД|Проводка",
        [
            (
                e["id"],
                local(e["time"]),
                s["sellers"][e["seller"]]["name"],
                e["invoice"],
                cats[e["cat"]],
                *product(line),
                ", ".join(docs[e["id"], line["item"]]) or "Ожидается",
                ", ".join(e["postings"]),
            )
            for e in s["events"]
            if e["kind"] == "PAY" and e["postings"]
            for line in e["document"]["lines"]
        ],
    )
    add(
        "Поставки",
        "УПД|Партия|Платёж|Дата|Товар|Кол-во|Ед.|Сумма, ₽|Тип",
        [
            (
                d["id"],
                d["batch"],
                d["payment"],
                local(d["time"]),
                *product(d),
                "Корректировка" if d["kind"] == "DELIVERY_CORRECTION" else "Приёмка",
            )
            for d in s["docs"].values()
        ],
    )
    add(
        "Принято",
        "Товар|Кол-во|Ед.",
        [
            (item["name"], Decimal(qty), UNITS.get(item["unit"], item["unit"]))
            for k, qty in audit["quantities"].items()
            for item in [s["catalog"][k]]
        ],
    )
    add(
        "Возвраты",
        "Возврат|Дата|Платёж|Счёт|Товар|Кол-во|Ед.|Сумма, ₽|Корректировка|Проводка",
        [
            (
                e["id"],
                local(e["time"]),
                e["ref"],
                e["invoice"],
                *product(e),
                corrections.get(e["id"], ""),
                ", ".join(e["postings"]),
            )
            for e in s["events"]
            if e["kind"] == "REFUND" and e["postings"]
        ],
    )
    add(
        "Обращения",
        "Счёт|Причина|Ответственный|Срок|Статус",
        [
            (
                t["invoice"],
                t["reason"],
                t["owner"],
                local(t["due"]),
                "Закрыто" if t["resolved"] else "Открыто",
            )
            for t in s["tasks"].values()
        ],
    )
    add(
        "История условий",
        "Версия|Лимит платежа, ₽|Статья|Доля, %|Лимит статьи, ₽",
        [
            (
                h["version"],
                _rub(h["cap"]),
                cats[k],
                Decimal(h["shares"][k]).scaleb(-2),
                _rub(limit),
            )
            for h in s["history"]
            for k, limit in h["limits"].items()
        ],
    )
    add(
        "Срезы",
        "№|Дата|Статус|Возвраты, ₽|Банку, ₽|Кошелёк, ₽",
        [
            (
                h["n"],
                local(h["time"]),
                STATES[h["status"]],
                *(_rub(h["amounts"][k]) for k in ("refunds", "returned", "balance")),
            )
            for h in s["reports"]
        ],
    )
    if role == "bank":
        add("Сигналы", "Счета|Товар|Сигнал", [tuple(line) for line in signals(s)])
        add(
            "Проводки",
            "Проводка|№|Операция|Отправитель|Получатель|Сумма, ₽",
            [
                (r["id"], r["n"], r["kind"], r["sender"], r["recipient"], _rub(r["amount"]))
                for r in s["ledger"]
            ],
        )
    add(
        "Решения",
        "№|Дата|ID|Операция|Сумма, ₽|После, ₽|Код|Решение",
        [
            (
                e["n"],
                local(e["time"]),
                e["id"],
                e["kind"],
                _rub(e["amount"]),
                _rub(e["after"]),
                e["code"],
                e["text"],
            )
            for e in s["events"]
        ],
    )
    return tables


def _tables(s, role):
    """Put the report context and the primary figures on the first sheet."""
    totals, *rest = report_sections(s, role)
    audit, p = s["audit"], s["policy"]
    name = "Отчёт банка" if role == "bank" else "Отчёт хозяйства"
    overview = [
        ("AgroPay", name),
        ("Хозяйство", s["farm"]),
        ("Аванс", s["advance"]),
        ("Запуск", s["id"]),
        ("Режим", s["mode"]),
        ("Состояние", STATES[s["status"]]),
        ("Отчёт на дату, МСК", local(s["time"])),
        ("Начало закупок, МСК", local(p["start"])),
        ("Конец закупок, МСК (не включая)", local(p["end"])),
        ("Версия сметы", p["version"]),
        ("Результат сверки", "Требуется сверка" if audit["errors"] else "Сверка пройдена"),
        *(("Расхождение", error) for error in audit["errors"]),
        *zip(totals[1], totals[2][0]),
        ("Оплаты", audit["ACCEPTED"]),
        ("Отказы", audit["REJECTED"]),
        ("Повторы", audit["REPLAY"]),
        ("Приёмки", audit["deliveries"]),
        ("Учебный симулятор", "Возврат остатка не подтверждает погашение кредита."),
    ]
    return [("Сверка", ("Показатель", "Значение"), overview), *rest]


def report_csv(s, role):
    """One rectangular sectioned CSV, using Russian Excel separators."""
    tables = _tables(s, role)
    width = max(len(cols) for _, cols, _ in tables) + 1
    output = io.StringIO(newline="")
    writer = csv.writer(output, delimiter=";")

    def value(v):
        if isinstance(v, Decimal):
            return format(v, "f").replace(".", ",")
        # Protect formula-capable importers, including leading invisible characters.
        if isinstance(v, str) and re.match(r"^[\s\x00-\x1f\ufeff\u200b]*[=+@\-]", v):
            return "'" + v
        return v

    for name, cols, rows in tables:
        for row in (cols, *rows):
            writer.writerow([name, *map(value, row)] + [""] * (width - len(row) - 1))
    return output.getvalue().encode("utf-8-sig")


# Small, offline OOXML writer. All text (including invoice IDs) is explicitly
# inlineStr, never a formula. Financial figures are emitted as decimal numbers.
_SPREADSHEET = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
_PACKAGE = "http://schemas.openxmlformats.org/package/2006/"
_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml."
_STYLES = f"""<styleSheet xmlns="{_SPREADSHEET}">
<numFmts count="2">
  <numFmt numFmtId="164" formatCode="dd.mm.yyyy hh:mm:ss"/>
  <numFmt numFmtId="165" formatCode="#,##0.0#####"/>
</numFmts>
<fonts count="3">
  <font><sz val="10"/><color rgb="FF112E3B"/><name val="Helvetica Neue"/></font>
  <font><b/><sz val="14"/><color rgb="FF0F7464"/><name val="Helvetica Neue"/></font>
  <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Helvetica Neue"/></font>
</fonts>
<fills count="3">
  <fill><patternFill patternType="none"/></fill>
  <fill><patternFill patternType="gray125"/></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FF0F7464"/></patternFill></fill>
</fills>
<borders count="2">
  <border/>
  <border><bottom style="thin"><color rgb="FFD6E3E8"/></bottom></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="8">
  <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
  <xf fontId="1" applyFont="1" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf>
  <xf fontId="2" fillId="2" applyFont="1" applyFill="1" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf>
  {"".join(f'<xf numFmtId="{fmt}" applyNumberFormat="1" borderId="1" applyBorder="1" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>' for fmt in (0, 4, 10, 164, 165))}
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>"""


def _cell(row, ref, value, heading="", style=3):
    if heading in ("Дата", "Срок") or heading.endswith((", МСК", ", МСК (не включая)")):
        # Excel date cells contain local calendar days without a timezone.
        stamp = datetime.strptime(value, "%d.%m.%Y %H:%M:%S").replace(tzinfo=MSK)
        dt = stamp - datetime(1899, 12, 30, tzinfo=MSK)
        value = (Decimal(dt.days) + Decimal(dt.seconds) / 86400).quantize(Decimal("1e-11"))
        style = 6
    elif isinstance(value, Decimal):
        if heading == "Доля, %":
            value, style = value / 100, 5
        elif heading == "Кол-во":
            style = 3 if value == int(value) else 7
        else:
            style = 4
    if isinstance(value, (int, Decimal)):
        cell = SubElement(row, "c", r=ref, s=str(style), t="n")
        SubElement(cell, "v").text = (
            format(value, "f") if isinstance(value, Decimal) else str(value)
        )
    else:
        cell = SubElement(row, "c", r=ref, s=str(style), t="inlineStr")
        t = SubElement(SubElement(cell, "is"), "t", {"xml:space": "preserve"})
        # User-entered notes may contain characters not permitted in XML 1.0.
        t.text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]", "�", value)


def _sheet(name, columns, rows):
    summary = name == "Сверка"
    sheet = Element("worksheet", xmlns=_SPREADSHEET)
    last = chr(64 + len(columns))
    SubElement(SubElement(sheet, "sheetPr"), "pageSetUpPr", fitToPage="1")
    SubElement(sheet, "dimension", ref=f"A1:{last}{2 + len(rows)}")
    view = SubElement(
        SubElement(sheet, "sheetViews"), "sheetView", workbookViewId="0", showGridLines="0"
    )
    SubElement(view, "pane", ySplit="2", state="frozen", activePane="bottomLeft", topLeftCell="A3")
    widths = []
    for i, col in enumerate(columns):
        content = max((len(str(row[i])) for row in rows), default=0)
        minimum = 20 if col.endswith("₽") else 10
        widths.append(min(58, max(minimum, len(col) + 6, content + 4)))
    if summary:
        widths = [38, 58]
    cols = SubElement(sheet, "cols")
    for i, width in enumerate(widths, 1):
        SubElement(cols, "col", min=str(i), max=str(i), width=str(width), customWidth="1")
    data = SubElement(sheet, "sheetData")
    title = SubElement(data, "row", r="1", ht="32", customHeight="1")
    _cell(title, "A1", "AgroPay   /   " + (rows[0][1] if summary else name), style=1)
    for n, values in enumerate((columns, *rows), start=2):
        lines = max(
            sum(1 + len(line) // (width - 3) for line in str(v).split("\n"))
            for width, v in zip(widths, values)
        )
        height = 26 if n == 2 else min(408, 10 + 15 * lines)
        row = SubElement(data, "row", r=str(n), ht=str(height), customHeight="1")
        for i, (col, value) in enumerate(zip(columns, values)):
            ref = f"{chr(65 + i)}{n}"
            if n == 2:
                _cell(row, ref, value, style=2)
            else:
                _cell(row, ref, value, values[0] if summary and i == 1 else col)
    if rows and not summary:
        SubElement(sheet, "autoFilter", ref=f"A2:{last}{2 + len(rows)}")
    SubElement(SubElement(sheet, "mergeCells", count="1"), "mergeCell", ref=f"A1:{last}1")
    SubElement(
        sheet, "pageSetup", paperSize="9", orientation="landscape", fitToWidth="1", fitToHeight="0"
    )
    return sheet


def report_xlsx(s, role):
    tables = _tables(s, role)
    book = Element("workbook", {"xmlns": _SPREADSHEET, "xmlns:r": _REL})
    sheets = SubElement(book, "sheets")
    rels = Element("Relationships", xmlns=_PACKAGE + "relationships")
    root = Element("Relationships", xmlns=_PACKAGE + "relationships")
    types = Element("Types", xmlns=_PACKAGE + "content-types")
    SubElement(
        types,
        "Default",
        Extension="rels",
        ContentType="application/vnd.openxmlformats-package.relationships+xml",
    )
    SubElement(types, "Override", PartName="/xl/workbook.xml", ContentType=_MIME + "sheet.main+xml")
    SubElement(types, "Override", PartName="/xl/styles.xml", ContentType=_MIME + "styles+xml")
    SubElement(
        root, "Relationship", Id="rId1", Type=_REL + "/officeDocument", Target="xl/workbook.xml"
    )
    SubElement(rels, "Relationship", Id="styles", Type=_REL + "/styles", Target="styles.xml")

    stream = io.BytesIO()
    with ZipFile(stream, "w", ZIP_DEFLATED) as archive:

        def write(path, node):
            archive.writestr(path, tostring(node, encoding="utf-8", xml_declaration=True))

        for i, (name, columns, rows) in enumerate(tables, start=1):
            path = f"worksheets/sheet{i}.xml"
            rid = f"rId{i}"
            SubElement(sheets, "sheet", {"name": name, "sheetId": str(i), "r:id": rid})
            SubElement(rels, "Relationship", Id=rid, Type=_REL + "/worksheet", Target=path)
            SubElement(
                types, "Override", PartName="/xl/" + path, ContentType=_MIME + "worksheet+xml"
            )
            write("xl/" + path, _sheet(name, columns, rows))
        archive.writestr("xl/styles.xml", _STYLES)
        write("xl/workbook.xml", book)
        write("xl/_rels/workbook.xml.rels", rels)
        write("_rels/.rels", root)
        write("[Content_Types].xml", types)
    return stream.getvalue()
