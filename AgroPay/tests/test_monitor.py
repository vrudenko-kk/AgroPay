import json
import tempfile
import unittest
from pathlib import Path

from agropay.engine import Engine
from agropay.import_csv import Fixture
from agropay.monitor import monitor
from agropay.storage import Store
from agropay.web import App, command, visible


class Controls(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "db.sqlite"
        self.data = Fixture()
        self.e = Engine(Store(self.path), self.data)
        self.rid = self.e.scenario(8)
        self.farmer = self.data.initial["owner"]

    def read(self):
        return self.e.read(self.rid)

    def rows(self, role="farmer"):
        return {r["key"]: r for r in monitor(self.read(), role)["rows"]}

    def submit(self, c, role="farmer"):
        return self.e.execute(
            self.rid, c, role, self.farmer if role == "farmer" else "bank"
        )

    def mark(self, ref, role="farmer", revision=0, outcome="pass", **kw):
        return self.submit(
            dict(
                kind="FARM_CHECK" if role == "farmer" else "BANK_CHECK",
                ref=ref,
                note="Проверка по документам",
                outcome=outcome,
                revision=revision,
                **kw,
            ),
            role,
        )

    def allocation(self, **overrides):
        s = self.read()
        b = {
            "kind": "PROPOSE",
            "key": "version3",
            "cap": "430000",
            "version": "2",
            "extra": "yes",
            "title": "Мясо",
            "product": "Говядина",
            "unit": "kg",
            "qty": "40",
            "price": "425",
            "seller": "D06",
            "share": "1",
            "profile": "meat",
            "SEEDS": "34",
            "CPP": "4",
            "FERT": "41",
            "FUEL": "20",
            "needFUEL": "140000",
        }
        b.update(overrides)
        return command(b, s, "bank", "bank")

    def test_edit_and_approve(self):
        p = self.read()["policy"]
        cmd = self.allocation(FUEL="20.5", FERT="40.5", needFERT="30000")
        self.assertEqual(self.submit(cmd, "bank")["code"], "OK_PROPOSE")
        self.assertEqual(self.read()["policy"], p)
        self.assertNotIn("meat:EXT3", self.rows())
        self.assertEqual(self.submit({"kind": "SIGN", "version": 3})["code"], "OK_SIGN")
        s = self.read()
        self.assertEqual(s["policy"]["cap"], 43000000)
        self.assertEqual(s["policy"]["limits"]["EXT3"], 1700000)
        self.assertEqual(sum(s["policy"]["limits"].values()), p["amount"])
        self.assertEqual(self.rows()["meat:EXT3"]["state"], "review")
        self.assertEqual(self.rows()["beef:EXT3"]["group"], "gost")
        self.assertEqual(s["audit"]["errors"], [])

    def test_invalid_changes_are_atomic(self):
        start = self.read()
        for i, b in enumerate(
            [
                {"FUEL": "21"},
                {"title": " Семена "},
                {"seller": "D05"},
                {"profile": "x"},
                {"needFUEL": "175000"},
                {"price": "426"},
                {"needFUEL": ""},
            ]
        ):
            with self.subTest(b=b):
                self.assertEqual(
                    self.submit(self.allocation(key=str(i), **b), "bank")["result"],
                    "REJECTED",
                )
        s = self.read()
        for k in (
            "policy",
            "spent",
            "ledger",
            "catalog",
            "sellers",
            "balance",
            "proposal",
        ):
            self.assertEqual(s[k], start[k])

    def test_draft_inline_and_reconcile(self):
        self.rid = self.e.create()
        c = self.allocation(
            kind="CONFIG",
            amount="1700000",
            start="2027-03-15T10:00:00+03:00",
            end="2027-06-01T00:00:00+03:00",
        )
        self.assertEqual(self.submit(c, "bank")["code"], "OK_CONFIG")
        self.assertEqual(self.submit({"kind": "SIGN", "version": 3})["code"], "OK_SIGN")
        self.assertEqual(self.submit({"kind": "ISSUE"}, "bank")["code"], "OK_ISSUE")
        self.assertEqual(self.read()["audit"]["errors"], [])

    def test_bank_review_deadline_and_restart(self):
        before = self.read()
        k = "seed_gost:UPD-P001"
        end = "2027-04-22T11:00:00+03:00"
        self.assertEqual(self.mark(k, until=end, key="one")["code"], "OK_CHECK")
        self.assertEqual(self.mark(k, until=end, key="one")["result"], "REPLAY")
        self.assertEqual(self.rows()[k]["state"], "soon")
        self.assertEqual(self.mark(k, "bank")["result"], "REJECTED")
        self.assertEqual(
            self.mark(k, "bank", 1, until="2027-08-01T00:00:00+03:00")["code"],
            "OK_CHECK",
        )
        self.e = Engine(Store(self.path), self.data)
        self.e.tick(self.rid, end)
        for role in ["bank", "farmer"]:
            self.assertEqual(self.rows(role)[k]["state"], "late")
            self.assertEqual(len(self.rows(role)[k]["history"]), 2)
        self.assertEqual(self.read()["balance"], before["balance"])
        self.assertEqual(self.read()["ledger"], before["ledger"])
        self.assertEqual(self.read()["audit"]["errors"], [])

    def test_role_and_bank_note(self):
        app = App(self.e)
        self.assertEqual(self.mark("kyc")["result"], "REJECTED")
        self.assertEqual(self.mark("window")["result"], "REJECTED")
        self.assertEqual(
            self.submit({"kind": "BANK_CHECK", "revision": 0, "ref": "kyc"})["code"],
            "UNAUTHORIZED",
        )
        self.assertEqual(
            self.mark(
                "",
                "bank",
                group="internal",
                check_title="Конфиденциально",
                basis="Методика 22",
                subject="Клиент Х",
            )["code"],
            "OK_CHECK",
        )
        for session in (
            [self.rid, "farmer", self.farmer],
            [self.rid, "supplier", "D04"],
        ):
            msg = app.handle(session, "/api/state", {})
            self.assertNotIn("Конфиденциально", msg)
            self.assertNotIn("Методика 22", msg)
            self.assertNotIn("checks", json.loads(msg)["s"])
        with self.assertRaises(ValueError):
            app.handle([self.rid, "supplier", "D04"], "/export/monitor.csv", {})
        self.assertIn(
            "Методика 22",
            app.handle([self.rid, "bank", "bank"], "/export/monitor.csv", {}),
        )
        self.assertNotIn(
            "Методика 22",
            app.handle([self.rid, "farmer", self.farmer], "/export/monitor.csv", {}),
        )
        self.assertNotIn("monitor", visible(self.read(), "supplier", "D04"))

    def test_gost_numeric_boundary(self):
        self.rid = self.e.create(parent=self.e.scenario(7))
        k = "sulphur:UPD-P006"
        self.assertEqual(self.mark(k)["result"], "REJECTED")
        for i, (value, status) in enumerate(
            [("10", "ok"), ("10,000001", "issue"), ("0", "ok")]
        ):
            self.assertEqual(
                self.mark(k, revision=i, outcome="measure", reading=value)["code"],
                "OK_CHECK",
            )
            self.assertEqual(self.rows()[k]["state"], status)
        self.assertEqual(
            self.mark(k, revision=3, outcome="measure", reading="-0.1")["result"],
            "REJECTED",
        )
        self.assertTrue(self.rows("bank")[k]["review"])
        self.assertEqual(self.mark(k, "bank", 3, outcome="fail")["code"], "OK_CHECK")
        self.assertEqual(self.rows()[k]["state"], "issue")

    def test_task_and_acceptance_clock(self):
        key = self.submit(
            {"kind": "REQUEST", "invoice": "INV-P008", "note": "Сверьте назначение"}
        )["task"]
        due = self.read()["tasks"][key]["due"]
        self.e.tick(self.rid, due)
        self.assertEqual(self.rows()["task:" + key]["state"], "soon")
        self.e.tick(self.rid, "2027-05-16T12:00:00+03:00")
        self.assertEqual(self.rows()["task:" + key]["state"], "late")
        self.assertEqual(self.rows()["delivery:P006"]["state"], "late")
        self.assertEqual(self.rows()["delivery:P001"]["state"], "ok")
        self.assertEqual(
            self.submit({"kind": "RESOLVE", "task": key, "note": "Сверено"}, "bank")[
                "code"
            ],
            "OK_RESOLVE",
        )
        self.assertEqual(self.rows()["task:" + key]["fact"], "Закрыто с опозданием")

    def test_custom_numeric_threshold_and_copy(self):
        command = {
            "check_title": "Сортность",
            "group": "gost",
            "subject": "Новое сырьё",
            "basis": "Стандарт поставщика",
            "op": "min",
            "threshold": "2",
            "measure_unit": "%",
            "reading": "1.99",
        }
        k = self.mark("", outcome="measure", **command)["ref"]
        self.assertEqual(self.rows()[k]["state"], "issue")
        old = self.rid
        self.rid = self.e.create(parent=old)
        self.assertEqual(
            self.mark(k, revision=1, outcome="measure", reading="2", threshold="0")[
                "code"
            ],
            "OK_CHECK",
        )
        self.assertEqual(self.rows()[k]["state"], "ok")
        self.assertEqual(self.rows()[k]["metric"]["limit"], "2")
        self.rid = old
        self.assertEqual(self.rows()[k]["state"], "issue")

    def test_demo_does_not_mutate_the_source(self):
        before = self.read()
        demo = self.e.control_demo()
        self.assertEqual(before, self.read())
        self.rid = demo
        rows = self.rows()
        self.assertEqual(rows["sulphur:UPD-P006"]["state"], "issue")
        self.assertEqual(rows["sulphur:UPD-P007"]["state"], "ok")
        self.assertEqual(rows["account:UPD-P003"]["state"], "soon")
        self.assertEqual(rows["seed:UPD-P001"]["state"], "late")
        self.assertEqual(self.read()["audit"]["errors"], [])

    def test_transport_and_expiry_per_lot(self):
        self.submit(self.allocation(), "bank")
        self.submit({"kind": "SIGN", "version": 3})

        # A second pending lot must not inherit the first lot's evidence.
        def lots(r):
            for i in ("A", "B"):
                r.s["pending"][i] = {
                    "id": i,
                    "kind": "DELIVERY_ACCEPTED",
                    "item": "AGRO-EXT3",
                    "cat": "EXT3",
                    "batch": i,
                    "invoice": "INV" + i,
                    "payment": "TEST" + i,
                }

        self.e.run(self.rid, lots)
        self.assertEqual(self.mark("food:A")["result"], "REJECTED")
        self.assertEqual(self.mark("food:A", outcome="skip")["result"], "REJECTED")
        self.mark("food:A", until="2027-04-15T11:00:00+03:00")
        self.assertEqual(self.rows()["food:A"]["state"], "late")
        self.assertEqual(self.rows()["food:B"]["state"], "review")
        when = "2027-04-15T10:30:00+03:00"
        self.mark("vet:A", outcome="wait", arrived=when, receipt_type="full")
        self.mark("vet:B", outcome="wait", arrived=when, receipt_type="immediate")
        self.assertEqual(self.rows()["vet:A"]["state"], "soon")
        self.assertEqual(self.rows()["vet:B"]["state"], "late")
        invalid = self.mark(
            "vet:A",
            revision=1,
            arrived=when,
            receipt_type="full",
            settled="2027-04-16T10:30:00+03:00",
        )
        self.assertEqual(invalid["result"], "REJECTED")
        self.e.tick(self.rid, "2027-04-16T10:31:00+03:00")
        self.assertEqual(self.rows()["vet:A"]["state"], "late")
        self.mark(
            "vet:A",
            revision=1,
            arrived=when,
            receipt_type="full",
            settled="2027-04-16T10:30:00+03:00",
        )
        self.assertEqual(self.rows()["vet:A"]["state"], "ok")
        self.mark(
            "vet:B",
            revision=1,
            arrived=when,
            receipt_type="immediate",
            settled="2027-04-15T11:30:00+03:00",
        )
        self.assertEqual(self.rows()["vet:B"]["state"], "issue")

    def test_pending_version_is_replaced_atomically(self):
        info = {
            "title": "Орошение",
            "product": "Полив поля",
            "unit": "ha",
            "qty": "3",
            "price": 100000,
            "seller": "D06",
            "version": 2,
        }
        request = self.submit(dict(info, kind="ASK_EXPENSE"))["task"]
        self.assertEqual(
            self.submit(
                dict(
                    info,
                    kind="ADD_EXPENSE",
                    task=request,
                    share=18,
                    donor="FUEL",
                    future=10000000,
                ),
                "bank",
            )["code"],
            "OK_PROPOSE",
        )
        current = self.read()["proposal"]
        for i, values in enumerate(
            [
                {"title": "Орошение"},
                {"product": "Полив поля"},
                {"replaces": "2"},
                {"needFUEL": "190000"},
                {"share": "3"},
            ]
        ):
            update = {"replaces": "3", "FUEL": "19.82", "key": "req" + str(i)}
            self.assertEqual(
                self.submit(self.allocation(**(update | values)), "bank")["result"],
                "REJECTED",
            )
            self.assertEqual(self.read()["proposal"], current)
        cmd = self.allocation(FUEL="19.82", replaces="3")
        self.assertEqual(self.submit(cmd, "bank")["code"], "OK_PROPOSE")
        self.assertEqual(self.submit(cmd, "bank")["result"], "REPLAY")
        self.assertEqual(
            self.submit({"kind": "SIGN", "version": 3})["code"], "TERMS_CHANGED"
        )
        self.assertEqual(
            self.read()["proposal"]["custom"]["EXT3"], current["custom"]["EXT3"]
        )
        self.assertEqual(self.submit({"kind": "SIGN", "version": 4})["code"], "OK_SIGN")
        s = self.read()
        self.assertEqual(s["plans"]["EXT3"], 300000)
        self.assertEqual(s["plans"]["EXT4"], 1700000)
        self.assertTrue(s["tasks"][request]["resolved"])
        self.assertEqual(s["audit"]["errors"], [])
