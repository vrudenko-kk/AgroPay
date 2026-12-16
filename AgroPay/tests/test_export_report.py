"""Offline checks against the actual bytes served by the CSV and XLSX writers."""

import csv
import io
import tempfile
import unittest
from decimal import Decimal
from pathlib import Path
from xml.etree.ElementTree import fromstring
from zipfile import ZipFile

from agropay.engine import Engine
from agropay.export_report import report_csv, report_sections, report_xlsx
from agropay.import_csv import Fixture
from agropay.reports import html
from agropay.storage import Store


def workbook(data):
    """Read the cell values from the OOXML package without requiring Office."""
    sheets = {}
    with ZipFile(io.BytesIO(data)) as archive:
        parts = {k: fromstring(archive.read(k)) for k in archive.namelist()}
        book = parts["xl/workbook.xml"]
        targets = {
            node.get("Id"): node.get("Target") for node in parts["xl/_rels/workbook.xml.rels"]
        }
        for ref in book.findall(".//{*}sheet"):
            rel = next(v for k, v in ref.attrib.items() if k.endswith("}id"))
            xml = parts["xl/" + targets[rel]]
            if xml.find(".//{*}f") is not None:
                raise AssertionError("Unexpected formula in snapshot")
            sheets[ref.get("name")] = [
                [
                    Decimal(cell.findtext("{*}v"))
                    if cell.get("t") == "n"
                    else cell.findtext("{*}is/{*}t")
                    for cell in row
                ]
                for row in xml.findall("{*}sheetData/{*}row")[2:]
            ]
    return sheets


class ExportReportTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.engine = Engine(Store(Path(tmp.name) / "db.sqlite"), Fixture())

    def closed(self, number):
        rid = self.engine.scenario(number)
        self.engine.step(rid, 999)
        return self.engine.read(rid)

    def test_numeric_workbook_reconciles_both_closed_scenarios(self):
        for case, returned, refunded, fuel in [(0, 141500, 0, 4000), (7, 158100, 16600, 3800)]:
            with self.subTest(case=case):
                s = self.closed(case)
                book = workbook(report_xlsx(s, "bank"))
                summary = dict(book["Сверка"])
                self.assertEqual(summary["Банку, ₽"], returned)
                self.assertEqual(summary["Возвраты, ₽"], refunded)
                self.assertEqual(summary["Чистый расход, ₽"], 1558500 - refunded)
                self.assertEqual(summary["Кошелёк, ₽"], 0)
                self.assertEqual(summary["Расхождение, ₽"], 0)
                self.assertEqual(sum(r[1] for r in book["Смета"]), 1)
                self.assertEqual(sum(r[6] for r in book["Смета"]), 1558500 - refunded)
                self.assertEqual(sum(r[8] for r in book["Оплаты"]), 1558500)
                self.assertEqual(sum(r[7] for r in book["Возвраты"]), refunded)
                self.assertEqual(len(book["Оплаты"]), 8)
                self.assertEqual(len(book["Решения"]), len(s["events"]))
                self.assertTrue(all(row[-1] == 0 for row in book["Смета"]))
                diesel = next(r for r in book["Принято"] if "Дизель" in r[0])
                self.assertEqual(diesel[1:], [fuel, "л"])
                postings = {r[0]: r[-1] for r in book["Проводки"]}
                self.assertEqual(len(postings), 11 if refunded else 10)
                for row in book["Оплаты"]:
                    self.assertEqual(postings[row[-1]], row[8])
                if refunded:
                    (refund,) = book["Возвраты"]
                    self.assertEqual(refund[2], "P007")
                    self.assertEqual(refund[8], "KUPD-R001")
                    self.assertEqual(postings[refund[9]], 16600)

    def test_delivery_correction_is_a_deduction_before_and_after_cash_refund(self):
        rid = self.engine.scenario(7)
        self.engine.step(rid, 1, through=self.engine.data.docs["REFUND"][0].time)
        for refund in (0, 16600):
            if refund:
                self.engine.step(rid, 999)
            s = self.engine.read(rid)
            self.assertEqual(s["audit"]["refunds"], refund * 100)
            for role in ("bank", "farmer"):
                with self.subTest(role=role, refund=refund):
                    book = workbook(report_xlsx(s, role))
                    movements = [r for r in book["Поставки"] if "Дизель" in r[4]]
                    self.assertEqual(sum(r[5] for r in movements), 3800)
                    self.assertEqual(sum(r[7] for r in movements), 315400)
                    correction = next(r for r in movements if r[0] == "KUPD-R001")
                    self.assertEqual(correction[5:], [-200, "л", -16600, "Корректировка"])
                    self.assertEqual(sum(r[7] for r in book["Возвраты"]), refund)
                    raw = report_csv(s, role).decode("utf-8-sig")
                    self.assertIn(";-200;л;-16600,00;Корректировка;", raw)
                    self.assertIn(";3800;л;", raw)
                    doc = html(s, bank=role == "bank")
                    self.assertIn("<td>KUPD-R001</td><td>Корректировка</td>", doc)
                    self.assertIn("<td>-200 л</td><td>-16 600 ₽</td>", doc)
                    self.assertIn("<td>3 800 л</td>", doc)
            self.assertEqual(s["docs"]["KUPD-R001"]["amount"], 1660000)

    def test_csv_role_scoping_quoting_and_formula_protection(self):
        s = self.closed(7)
        s["tasks"]["T"] = {
            "invoice": "INV-P001",
            "reason": '\t=1+1;"счёт"\nпроверить',
            "owner": "Отдел сопровождения",
            "due": s["time"],
            "resolved": True,
            "decision": "Закрытые сведения",
        }
        for role in ("bank", "farmer"):
            raw = report_csv(s, role)
            self.assertTrue(raw.startswith(b"\xef\xbb\xbf"))
            rows = list(csv.reader(io.StringIO(raw.decode("utf-8-sig")), delimiter=";"))
            self.assertEqual(len({len(row) for row in rows}), 1)
            self.assertIn(["Сверка", "Банку, ₽", "158100,00"], [r[:3] for r in rows])
            task = next(row for row in rows if row[:2] == ["Обращения", "INV-P001"])
            self.assertEqual(task[2], "'" + s["tasks"]["T"]["reason"])
            excel = workbook(report_xlsx(s, role))
            self.assertEqual(excel["Обращения"][0][1], s["tasks"]["T"]["reason"])
            self.assertNotIn("Закрытые сведения", str(excel))
            self.assertNotIn("Закрытые сведения", str(rows))
            for title in ("Сигналы", "Проводки"):
                self.assertEqual(title in {row[0] for row in rows}, role == "bank")
                self.assertEqual(title in excel, role == "bank")
        for export in (report_sections, report_xlsx, report_csv):
            with self.assertRaisesRegex(ValueError, "Нет доступа"):
                export(s, "supplier")

    def test_draft_and_new_category_with_kopecks(self):
        rid = self.engine.create()
        draft = workbook(report_xlsx(self.engine.read(rid), "farmer"))
        self.assertFalse(draft["Оплаты"])
        self.assertEqual(dict(draft["Сверка"])["Выдано, ₽"], 0)
        event = self.engine.execute(
            rid,
            {
                "kind": "ADD_EXPENSE",
                "version": 2,
                "title": "Мясо",
                "product": "Говядина",
                "qty": "2",
                "price": 12345,
                "unit": "kg",
                "seller": "D04",
                "donor": "FUEL",
                "share": 123,
            },
            "bank",
        )
        self.assertEqual(event["code"], "OK_CONFIG")
        s = self.engine.read(rid)
        book = workbook(report_xlsx(s, "farmer"))
        self.assertEqual(book["Смета"][-1][:3], ["Мясо", Decimal("0.0123"), Decimal("246.90")])
        self.assertEqual(book["История условий"][-1][2], "Мясо")
        self.assertIn("Мясо;1,23;246,90;", report_csv(s, "farmer").decode("utf-8-sig"))
