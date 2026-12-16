import tempfile
import unittest
from pathlib import Path

from agropay.domain import limits, uid
from agropay.engine import Engine
from agropay.import_csv import Fixture
from agropay.operations import change
from agropay.storage import Store


class AdvisorTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data = Fixture()
        self.e = Engine(Store(Path(tmp.name) / "advisor.sqlite"), self.data)
        self.main = self.e.scenario(3)
        self.e.step(self.main)
        self.run_id = self.e.create(parent=self.main)
        self.pay = self.data.stream["MAIN"][21].payload()
        self.task = self.send("REQUEST", invoice=self.pay["invoice"], note="Смета")["task"]

    def read(self):
        return self.e.read(self.run_id)

    def send(self, kind, role="farmer", **values):
        actor = self.data.initial["owner"] if role == "farmer" else "BANK-DEMO"
        return self.e.execute(self.run_id, dict(values, kind=kind), role, actor)

    def propose(self, bp=112, future=0, **changes):
        state = self.read()
        p = state["policy"]
        shares = dict(p["shares"])
        shares["SEEDS"] -= bp
        shares["FERT"] += bp
        snapshot = [self.task, p["version"], state.get("withdrawn_version", 0)]
        snapshot.extend(state["spent"][k] for k in p["limits"])
        args = dict(
            version=2,
            task=self.task,
            ref="/".join(map(str, snapshot)),
            terms=dict(p, shares=shares),
            needs={} if future is None else {"SEEDS": future},
        )
        return self.send("PROPOSE", "bank", **{**args, **changes})

    def test_minimum_and_separate_payment(self):
        s = self.read()
        self.assertEqual((s["balance"], s["available"]["FERT"]), (52000000, 4900000))
        self.assertEqual(self.pay["amount"], 6800000)
        before = s["policy"]
        small = dict(before, shares=dict(before["shares"], SEEDS=3289, FERT=4211))
        self.assertEqual(limits(small)["FERT"] - before["limits"]["FERT"], 1887000)
        self.assertEqual(self.propose(111)["code"], "CATEGORY_LIMIT")
        self.assertEqual(self.propose(future=None)["result"], "REJECTED")
        self.assertEqual(self.propose(future=2696001)["result"], "REJECTED")
        self.assertEqual(self.propose(future=2696000)["code"], "OK_PROPOSE")
        new = self.read()["proposal"]
        self.assertEqual(new["limits"]["FERT"] - s["policy"]["limits"]["FERT"], 1904000)
        self.assertEqual(sum(new["shares"].values()), 10000)
        self.assertEqual(sum(new["limits"].values()), s["policy"]["amount"])
        self.assertEqual(self.send("SIGN", version=3)["code"], "OK_SIGN")
        self.assertTrue(self.read()["tasks"][self.task]["resolved"])
        self.assertEqual(self.read()["balance"], s["balance"])
        cmd = dict(self.pay, key=uid())
        self.assertEqual(self.send(**cmd)["code"], "TERMS_CHANGED")
        cmd.update(version=3, key=uid())
        self.assertEqual(self.send(**cmd)["code"], "OK")
        self.assertEqual(self.send(**cmd)["result"], "REPLAY")
        self.assertEqual(self.send(**dict(cmd, key=uid()))["code"], "DOC_ALREADY_PAID")
        end = self.read()
        self.assertEqual((end["balance"], end["available"]["FERT"]), (45200000, 4000))
        self.assertEqual(len(end["ledger"]), len(s["ledger"]) + 1)
        self.assertIn("CATEGORY_LIMIT", [x["code"] for x in end["events"]])
        self.assertEqual(self.e.read(self.main)["balance"], 52000000)

    def test_replacement_and_revocation(self):
        self.assertEqual(self.propose(version=1)["code"], "TERMS_CHANGED")
        self.assertEqual(self.propose(task="unknown")["code"], "TERMS_CHANGED")
        self.assertEqual(self.propose()["code"], "OK_PROPOSE")
        self.assertEqual(self.propose(113)["code"], "TERMS_CHANGED")
        self.assertEqual(self.propose(113, replaces=3)["code"], "OK_PROPOSE")
        self.assertEqual(self.send("SIGN", version=3)["code"], "TERMS_CHANGED")
        self.send("REVOKE_SUPPLIER", "bank", seller=self.pay["seller"], note="Отзыв")
        self.assertEqual(self.send("SIGN", version=4)["code"], "SUPPLIER_REVOKED")
        self.assertFalse(self.read()["tasks"][self.task]["resolved"])
        self.assertEqual(self.read()["policy"]["version"], 2)

    def test_stale_snapshot_and_wrong_role(self):
        self.assertEqual(self.propose(ref="stale")["code"], "TERMS_CHANGED")
        self.assertEqual(self.propose(ref="")["code"], "TERMS_CHANGED")
        self.assertEqual(self.send("PROPOSE", task=self.task)["code"], "UNAUTHORIZED")
        self.assertIsNone(self.read()["proposal"])
        self.assertEqual(self.read()["balance"], 52000000)

    def test_rounding_takes_one_cent_from_unchanged_share(self):
        state = self.read()
        p = state["policy"]
        p.update(amount=10535, cap=10535)
        p["limits"] = limits(p)
        state["spent"] = dict.fromkeys(p["limits"], 0)
        shares = dict(p["shares"], SEEDS=3399, FERT=4101)
        cmd = dict(
            kind="PROPOSE", version=2, terms=dict(p, shares=shares), needs={"SEEDS": 0}
        )
        self.assertEqual(p["limits"]["CPP"], 422)
        for value in (None, 422):
            if value is not None:
                cmd["needs"]["CPP"] = value
            with self.assertRaises(ValueError):
                change(state, cmd)
        cmd["needs"]["CPP"] = 421
        self.assertEqual(change(state, cmd), "OK_PROPOSE")
        self.assertEqual(state["proposal"]["limits"]["CPP"], 421)
        self.assertEqual(sum(state["proposal"]["limits"].values()), 10535)

    def test_other_donor(self):
        p = self.read()["policy"]
        shares = dict(p["shares"], FUEL=1988, FERT=4212)
        result = self.propose(terms=dict(p, shares=shares), needs={"FUEL": 1})
        self.assertEqual(result["code"], "OK_PROPOSE")
        self.assertEqual(self.send("SIGN", version=3)["code"], "OK_SIGN")
        self.assertEqual(self.read()["policy"]["shares"], shares)
