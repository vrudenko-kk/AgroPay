import re
import tempfile
import unittest
import zlib
from pathlib import Path

from agropay.engine import Engine
from agropay.import_csv import Fixture
from agropay.pdf_report import report_pdf
from agropay.storage import Store


def page_texts(data):
    """Read the writer's compressed Unicode maps and page content without a PDF dependency."""
    maps, pages = [], []
    for m in re.finditer(rb"<< /Length (\d+) /Filter /FlateDecode [^>]*>>\nstream\n", data):
        stream = zlib.decompress(data[m.end():m.end() + int(m[1])])
        if b"beginbfchar" in stream:
            maps.append({
                code: chr(int(cp, 16))
                for code, cp in re.findall(rb"<(\w{4})> <(\w{4})>", stream)
            })
        if stream.startswith(b"BT "):
            pages.append("\n".join(
                "".join(maps[int(font)][code] for code in re.findall(rb".{4}", text))
                for font, text in re.findall(rb"BT /F(\d+) [^<]*<([0-9a-f]+)> Tj ET", stream)
            ))
    return pages


class PDFReportTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data = Fixture()
        self.engine = Engine(Store(Path(folder.name) / "runs.db"), self.data)

    def test_full_refund_and_page_references(self):
        main = self.engine.create("MAIN")
        n = next(i for i, cmd in self.data.stream["MAIN"].items() if cmd.kind == "EXPIRE")
        self.engine.step(main, n - 1, self.data.stream["REFUND"][1].time)
        rid = self.engine.create("REFUND", main)
        self.engine.step(rid, 999)
        s = self.engine.read(rid)
        pdf = report_pdf(s, "bank")
        self.assertTrue(pdf.startswith(b"%PDF-1.4"))
        self.assertTrue(pdf.endswith(b"%%EOF\n"))
        start = int(pdf.split(b"startxref\n")[-1].splitlines()[0])
        rows = pdf[start:].splitlines()
        self.assertEqual(rows[0], b"xref")
        for n in range(1, int(rows[1].split()[1])):
            offset = int(rows[2 + n][:10])
            self.assertTrue(pdf[offset:].startswith(f"{n} 0 obj".encode()))
        pages = page_texts(pdf)
        self.assertGreater(len(pages), 1)
        self.assertEqual(len(pages), pdf.count(b"/Type /Page "))
        for i, page in enumerate(pages, 1):
            self.assertIn("Отчёт банка", page)
            self.assertIn(f"{i} / {len(pages)}", page)
        text = "\n".join(pages)
        for item in ("Сверка пройдена", "Выдано, ₽", "1 700 000", "158 100",
                     "1 541 900", "16 600", "KUPD-R001", "Проводки", "OK_CLOSE"):
            self.assertIn(item, text)
        for role_text in (text, "\n".join(page_texts(report_pdf(s, "farmer")))):
            self.assertIn("Вид документа", role_text)
            self.assertIn("-200\nл\n-16 600\nКорректировка", role_text)
            self.assertIn("3 800\nл", role_text)

    def test_permissions_and_long_custom_data(self):
        s = self.engine.read(self.engine.create(active=True))
        s["events"][0]["note"] = "Заметка банка"
        s["tasks"]["id"] = dict(invoice="X", reason="Мясо " + "А" * 2500 + " Конец",
                                  owner="Банк", due=s["time"], resolved=False,
                                  decision="Скрытые сведения")
        pages = page_texts(report_pdf(s, "farmer"))
        text = "\n".join(pages)
        self.assertGreater(len(pages), 1)
        for phrase in ("Отчёт хозяйства", "Мясо", "Конец"):
            self.assertIn(phrase, text)
        for phrase in ("Проводки", "Требует внимания", "Заметка банка", "Скрытые сведения"):
            self.assertNotIn(phrase, text)
        with self.assertRaises(ValueError):
            report_pdf(s, "supplier")

    def test_empty_policy_and_audit_warning(self):
        s = self.engine.read(self.engine.create())
        s["audit"]["errors"].append("Остаток расходится")
        text = "\n".join(page_texts(report_pdf(s, "bank")))
        self.assertIn("Требуется сверка", text)
        self.assertIn("Остаток расходится", text)
        self.assertNotIn("Сверка пройдена", text)
        self.assertIn("До выдачи", text)
