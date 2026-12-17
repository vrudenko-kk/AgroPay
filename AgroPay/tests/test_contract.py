import csv
import json
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from pathlib import Path

from agropay.domain import CATS, cents, limits, uid
from agropay.engine import Engine
from agropay.import_csv import Fixture
from agropay.storage import Store
from agropay.web import App, visible


class Contract(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "db.sqlite"
        self.f = Fixture()
        self.e = Engine(Store(self.path), self.f)
        self.owner = self.f.initial["owner"]
        self.p = self.f.initial["policy"]
        self.rid = self.e.create(active=True)

    def read(self):
        return self.e.read(self.rid)

    def alter(self, fn):
        self.e.run(self.rid, lambda r: fn(r.s))

    def cmd(self, n=4, case="MAIN", **overrides):
        return dict(self.f.stream[case][n].payload(), **overrides)

    def send(self, cmd, role="farmer", actor=None, **kw):
        if actor is None:
            actor = self.owner if role == "farmer" else cmd.get("seller", role)
        return self.e.execute(self.rid, cmd, role, actor, **kw)

    def bank(self, k, **opts):
        return self.send(dict(kind=k, **opts), "bank")

    def invoice(self, key="F1", q=2000, price=10000, item="FUEL-01", count=1):
        line = {
            "item": item,
            "qty": str(q),
            "price": price,
            "unit": "l",
            "amount": q * price,
        }
        r = self.send(
            {
                "kind": "INVOICE",
                "invoice": key,
                "seller": "D04",
                "cat": "FUEL",
                "lines": [line.copy() for _ in range(count)],
            },
            "supplier",
        )
        self.assertEqual(r["code"], "OK_DOCUMENT")
        return self.cmd(
            25,
            id=uid(),
            key=uid(),
            invoice=key,
            item=item,
            amount=q * price * count,
            qty=str(q),
        )

    def test_fixture(self):
        self.assertEqual((len(self.f.rows), len(self.f.rows[0])), (271, 40))
        s = self.read()
        self.assertEqual(
            [len(s[k]) for k in ("catalog", "sellers", "invoices")], [9, 6, 24]
        )
        self.assertEqual(s["sellers"]["D01"]["inn"], "0000000018")
        self.assertEqual(sum(len(i["lines"]) for i in s["invoices"].values()), 25)
        self.assertNotIn("expected", json.dumps(s))

    def test_boundary_activation(self):
        self.rid = self.e.create()
        self.send({"kind": "SIGN", "version": 2})
        self.bank("ISSUE")
        self.assertEqual(
            self.send(self.cmd(2), target=self.cmd(2)["time"])["code"], "BEFORE_START"
        )
        self.assertEqual(self.send(self.cmd(), target=self.p["start"])["code"], "OK")

    def test_expire_no_purchases_restart(self):
        self.alter(lambda s: s.update(time=self.p["end"]))
        self.e = Engine(Store(self.path), self.f)
        self.assertEqual(self.read()["status"], "CLOSED")
        self.assertEqual(self.read()["returned"], 170000000)
        self.e.tick(self.rid, self.p["end"])
        self.assertEqual(len(self.read()["ledger"]), 2)

    def test_expire_same_time(self):
        e = self.send(self.cmd(), target=self.p["end"])
        self.assertEqual((e["code"], e["after"]), ("EXPIRED", 170000000))
        self.assertEqual(
            [x["kind"] for x in self.read()["events"][-4:]],
            ["EXPIRE", "PAY", "RETURN_TO_BANK", "CLOSE"],
        )

    def test_hold(self):
        self.bank("FREEZE", note="Проверка")
        self.assertEqual(self.send(self.cmd(2, "REFUND"), "supplier")["code"], "FROZEN")
        self.e.tick(self.rid, self.p["end"])
        self.assertEqual(
            (self.read()["status"], self.read()["balance"]), ("EXPIRED", 170000000)
        )
        self.bank("UNFREEZE", note="Завершено")
        self.assertEqual(self.read()["status"], "CLOSED")
        self.assertEqual(self.send(self.cmd())["code"], "EXPIRED")

    def test_zero_balance(self):
        self.rid = self.e.create()
        p = dict(self.p, amount=28000000, cap=28000000, shares=dict.fromkeys(CATS, 0))
        p["shares"]["SEEDS"] = 10000
        self.bank("CONFIG", terms=p)
        self.send({"kind": "SIGN", "version": 3})
        self.bank("ISSUE")
        self.assertEqual(self.send(self.cmd(version=3), target=p["start"])["after"], 0)
        self.assertEqual(self.read()["status"], "ACTIVE")
        self.e.tick(self.rid, p["end"])
        self.assertEqual(self.read()["status"], "CLOSED")
        self.assertEqual(len(self.read()["ledger"]), 2)

    def test_roles(self):
        self.assertEqual(self.send(self.cmd(), "bank")["code"], "UNAUTHORIZED")
        self.assertEqual(self.send(self.cmd(), actor="foreign")["code"], "UNAUTHORIZED")
        self.assertEqual(
            self.send({"kind": "ALLOW", "seller": "D05"})["code"], "UNAUTHORIZED"
        )
        self.assertEqual(self.send(self.cmd())["code"], "OK")

    def test_http_roles(self):
        app = App(self.e)
        session = [self.rid, "farmer", self.owner]
        payload = {
            "run": self.rid,
            "role": "farmer",
            "action": "execute",
            "kind": "FREEZE",
            "note": "Подмена",
            "key": "x",
        }
        self.assertEqual(
            json.loads(app.handle(session, "/api/action", payload))["event"]["code"],
            "UNAUTHORIZED",
        )
        self.assertEqual(self.read()["status"], "ACTIVE")
        self.assertNotIn("ledger", visible(self.read(), "supplier", "D03"))

    def test_supplier(self):
        for changes, code in [
            ({"seller": "R01"}, "SUPPLIER_NOT_ALLOWED"),
            ({"address": "BAD"}, "RECIPIENT_MISMATCH"),
            ({"inn": "18"}, "RECIPIENT_MISMATCH"),
        ]:
            self.assertEqual(self.send(self.cmd(key=uid(), **changes))["code"], code)
        self.send(self.cmd())
        self.bank("REVOKE_SUPPLIER", seller="D01", note="Изменены реквизиты")
        self.assertEqual(self.send(self.cmd(9))["code"], "SUPPLIER_REVOKED")
        self.assertEqual(len(self.read()["paid"]), 1)

    def test_catalog(self):
        for n, code in [
            (12, "CATEGORY_NOT_ALLOWED"),
            (13, "ITEM_NOT_ELIGIBLE"),
            (14, "MIXED_INVOICE"),
            (15, "DOC_MISSING"),
            (16, "DOC_SELLER_MISMATCH"),
            (17, "DOC_UNIT_MISMATCH"),
            (18, "AMOUNT_MISMATCH"),
            (23, "ITEM_CATEGORY_MISMATCH"),
            (24, "SUPPLIER_CATEGORY_NOT_ALLOWED"),
        ]:
            command = self.cmd(n)
            self.assertEqual(self.send(command, target=command["time"])["code"], code)
        self.assertEqual(self.send(self.invoice(q=100, count=2))["code"], "OK")

    def test_manual(self):
        cmd = self.invoice(item="NEW")
        event = self.send(cmd)
        self.assertEqual(event["code"], "MANUAL_REVIEW")
        self.bank(
            "RESOLVE", task=event["task"], classify="FUEL", note="Паспорт проверен"
        )
        self.assertEqual(self.send(dict(cmd, key=uid()))["code"], "OK")

    def test_rounding(self):
        p = dict(self.p, amount=103, cap=100, shares=dict.fromkeys(CATS, 2500))
        self.assertEqual(list(limits(p).values()), [26, 26, 26, 25])
        p["shares"]["FUEL"] = 0
        with self.assertRaises(ValueError):
            limits(p)
        p["shares"]["FERT"] = 5000
        self.assertEqual(limits(p)["FUEL"], 0)
        with self.assertRaises(ValueError):
            cents("0.001")

    def test_limits(self):
        self.assertEqual(
            self.send(self.invoice("ONE", 1, 35700001))["code"], "CATEGORY_LIMIT"
        )
        self.assertEqual(self.send(self.invoice("EXACT", 1, 35700000))["code"], "OK")

    def test_proposal(self):
        self.rid = self.e.scenario(3)
        self.e.step(self.rid)
        self.rid = self.e.create(parent=self.rid)
        p = deepcopy(self.p)
        p["shares"].update(SEEDS=3288, FERT=4212)
        proposal = {"terms": p, "version": 2}
        self.assertEqual(
            self.bank("PROPOSE", **proposal, needs={})["result"], "REJECTED"
        )
        self.assertEqual(
            self.bank("PROPOSE", **proposal, needs={"SEEDS": 0})["code"], "OK_PROPOSE"
        )
        self.assertEqual(
            self.send({"kind": "SIGN", "version": 2})["code"], "TERMS_CHANGED"
        )
        self.send({"kind": "SIGN", "version": 3})
        self.assertEqual(self.send(self.cmd(21, key=uid()))["code"], "TERMS_CHANGED")
        self.assertEqual(
            self.send(self.cmd(21, key=uid(), version=3))["after"], 45200000
        )
        self.assertEqual(self.read()["available"]["FERT"], 4000)
        p["shares"].update(SEEDS=2000, FERT=5500)
        self.assertEqual(
            self.bank("PROPOSE", version=3, terms=p, needs={"SEEDS": 0})["result"],
            "REJECTED",
        )
        self.assertEqual(self.bank("CONFIG", terms=p)["code"], "INVALID_TRANSITION")

    def test_changed_max(self):
        self.bank("PROPOSE", terms=dict(self.p, cap=10000), needs={}, version=2)
        self.send({"kind": "SIGN", "version": 3})
        self.assertEqual(self.send(self.cmd(version=3))["code"], "SINGLE_LIMIT")

    def test_idempotent(self):
        self.send(self.cmd())
        self.e = Engine(Store(self.path), self.f)
        self.assertEqual(self.send(self.cmd(6, ref=""))["code"], "IDEMPOTENT_REPLAY")
        self.assertEqual(self.send(self.cmd(amount=20))["code"], "ID_CONFLICT")
        self.alter(lambda s: s["invoices"]["INV-P001"].update(version=2))
        self.assertEqual(self.send(self.cmd(7, revision=2))["code"], "DOC_ALREADY_PAID")
        self.assertEqual(len(self.read()["ledger"]), 2)

    def test_preview_rollback(self):
        cmd = self.cmd()
        before = self.read()
        self.assertEqual(self.send(cmd, preview=True)["code"], "OK")
        self.assertEqual(before, self.read())
        with self.e.store.transaction() as db:
            db.execute("""CREATE TRIGGER injected BEFORE UPDATE ON runs
                BEGIN SELECT RAISE(ABORT,'injected'); END""")
        with self.assertRaises(sqlite3.IntegrityError):
            self.send(cmd)
        with self.e.store.transaction() as db:
            db.execute("DROP TRIGGER injected")
        self.assertEqual(before, self.read())
        self.assertEqual(self.send(cmd)["code"], "OK")

    def test_concurrent(self):
        commands = [self.invoice("A"), self.invoice("B")]
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertCountEqual(
                [e["code"] for e in pool.map(self.send, commands)],
                ["OK", "CATEGORY_LIMIT"],
            )
        self.assertEqual(self.read()["spent"]["FUEL"], 20000000)

    def test_tamper(self):
        self.send(self.cmd())
        with self.e.store.transaction() as db:
            db.execute("UPDATE ledger SET recipient='BAD' WHERE kind='PAY'")
        self.e.tick(self.rid, self.p["end"])
        s = self.read()
        self.assertEqual(s["status"], "EXPIRED")
        self.assertIn("recipient", s["audit"]["errors"][0])
        self.assertEqual(s["returned"], 0)

    def base(self):
        rid = self.e.scenario(7)
        self.e.step(rid)
        self.rid = self.e.create(parent=rid)
        self.bank("REVOKE_SUPPLIER", seller="D04", note="Проверка")
        self.correction("200", 1660000)

    def correction(self, q, a):
        d = self.f.docs["REFUND"][0].payload()
        r = self.send(dict(d, id=uid(), key=uid(), qty=q, amount=a), "supplier")
        self.assertEqual(r["code"], "CORRECTED")

    def test_refund(self):
        self.base()
        c = self.cmd(2, "REFUND")
        self.assertEqual(
            self.send(dict(c, seller="D02", key=uid()), "supplier")["code"],
            "REFUND_SOURCE_MISMATCH",
        )
        self.assertEqual(
            self.send(dict(c, key=uid(), amount=16600001), "supplier")["code"],
            "REFUND_EXCEEDS_ORIGINAL",
        )
        self.assertEqual(self.send(c, "supplier")["code"], "OK_REFUND")
        self.assertEqual(self.send(c, "supplier")["result"], "REPLAY")
        self.assertEqual(
            self.send(self.cmd(3, "REFUND"), "supplier")["code"],
            "REFUND_EXCEEDS_ORIGINAL",
        )
        self.correction("1800", 14940000)
        self.assertEqual(
            self.send(
                dict(c, key=uid(), id=uid(), qty="1800", amount=14940000), "supplier"
            )["code"],
            "OK_REFUND",
        )
        self.assertEqual(self.read()["audit"]["refunds"], 16600000)

    def test_late(self):
        self.base()
        self.e.tick(self.rid, self.p["end"])
        old = self.read()["reports"][-1]
        c = self.cmd(2, "REFUND")
        self.assertEqual(self.send(c, "supplier")["code"], "SETTLEMENT_PENDING")
        e = self.send(dict(c, key=uid()), "bank")
        self.assertEqual(len(e["postings"]), 2)
        s = self.read()
        self.assertEqual(
            (s["status"], s["balance"], s["returned"]), ("CLOSED", 0, 15810000)
        )
        self.assertEqual(s["reports"][-2], old)
        self.assertFalse(s["audit"]["errors"])

    def test_blind(self):
        path = self.path.with_suffix(".csv")
        rows = self.f.rows
        keys = [
            k
            for k in rows[0]
            if not k.startswith(("expected_", "reason_"))
            and k not in ("notes", "scenario", "purpose")
        ]
        names = {
            r["id"]: uid()
            for r in rows
            if r["record_type"] in ("PAYMENT", "EVENT", "DELIVERY")
        }
        with path.open("w", encoding="utf-8-sig", newline="") as f:
            w = csv.DictWriter(f, delimiter=";", fieldnames=keys, extrasaction="ignore")
            w.writeheader()
            for r in rows:
                w.writerow(
                    dict(
                        r,
                        id=names.get(r["id"], r["id"]),
                        input_ref=names.get(r["input_ref"], r["input_ref"]),
                    )
                )
        engine = Engine(self.e.store, Fixture(path))
        for n, amount in [(0, 14150000), (7, 15810000)]:
            rid = engine.scenario(n)
            engine.step(rid, 999)
            d = engine.read(rid)
            self.assertEqual(d["returned"], amount)
            self.assertFalse(d["audit"]["errors"])

    def test_supplier_cannot_move_time(self):
        self.assertEqual(
            self.send(self.cmd(), "bank", target=self.p["end"])["code"], "UNAUTHORIZED"
        )
        self.assertEqual(self.read()["balance"], 170000000)
        self.assertEqual(self.read()["time"], self.p["start"])

    def test_signed_replay(self):
        cmd = self.cmd(date=self.p["start"])
        self.send(cmd)
        self.e.tick(self.rid, self.cmd(5)["time"])
        self.assertEqual(self.send(cmd, target=cmd["date"])["result"], "REPLAY")
        self.assertEqual(
            self.send(dict(cmd, date=self.cmd(5)["time"]))["code"], "ID_CONFLICT"
        )

    def test_supplier_view(self):
        s = visible(self.read(), "supplier", "D01")
        self.assertTrue(s["invoices"])
        self.assertTrue(all(i["seller"] == "D01" for i in s["invoices"].values()))
        self.assertFalse(
            {"events", "ledger", "balance", "tasks", "reports", "policy"} & s.keys()
        )

    def test_audit_orphan_and_missing(self):
        from agropay.ledger import reconcile

        self.send(self.cmd())
        s = self.read()
        missing = reconcile(s, s["events"], s["ledger"][:-1])
        extra = reconcile(s, s["events"], s["ledger"] + s["ledger"][:1])
        self.assertIn("нет проводки", missing["errors"][0])
        self.assertIn("лишняя проводка", extra["errors"][0])

    def test_copy_independent(self):
        self.send(self.cmd())
        before = self.read()
        other = self.e.create(parent=self.rid)
        self.e.tick(other, self.p["end"])
        self.assertEqual(before, self.read())
        self.assertEqual(self.e.read(other)["status"], "CLOSED")
        self.assertEqual(self.e.read(other)["parent"], self.rid)

    def test_short_and_price(self):
        from agropay.reports import signals

        c = self.invoice(q=100)
        self.send(c)
        self.assertTrue(signals(self.read()))
        doc = dict(
            c, kind="SUBMIT", key="doc", id="B1", ref=c["id"], qty="90", amount=900000
        )
        self.send(doc, "supplier")
        self.assertEqual(self.send({"kind": "ACCEPT", "ref": "B1"})["code"], "SHORT")
        s = self.read()
        self.assertTrue(s["tasks"])
        self.assertEqual(s["audit"]["quantities"]["FUEL-01"], "90")
        self.assertEqual(len(s["ledger"]), 2)

    def test_returned_discrepancy(self):
        rid = self.e.scenario(4)
        self.e.step(rid, 35)
        with self.e.store.transaction() as db:
            db.execute(
                "UPDATE ledger SET recipient='OTHER' WHERE run=? AND kind='RETURN_TO_BANK'",
                (rid,),
            )
        self.assertEqual(self.e.step(rid)["code"], "RECONCILIATION_ERROR")
        self.assertEqual(self.e.read(rid)["status"], "RETURNED")
        self.assertEqual(len(self.e.read(rid)["ledger"]), 10)
