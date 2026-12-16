import csv
from collections import defaultdict

from .domain import CATS, Command, Expected, cents, decimal, limits, require, utc


class Fixture:
    def __init__(self, path="demo_data.csv"):
        groups = defaultdict(list)
        with open(path, encoding="utf-8-sig", newline="") as f:
            reader = csv.DictReader(f, delimiter=";")
            self.rows = list(reader)
        for n, r in enumerate(self.rows, 2):
            require(None not in r and None not in r.values(), f"Повреждена строка {n}")
            groups[r["record_type"]].append(r)

        def index(kind):
            rows = groups[kind]
            result = {r["id"]: r for r in rows}
            require(len(result) == len(rows) and "" not in result, kind)
            return result

        (farm,) = groups["FARM"]
        owner, adv = farm["id"], farm["advance_id"]
        params = index("PARAM")
        version = int(params["POLICY-V2"]["quantity"])
        p = {
            "amount": cents(params["ADV-AMOUNT"]["amount_rub"]),
            "cap": cents(params["SINGLE-CAP"]["limit_rub"]),
            "start": utc(params["ACTIVE-FROM"]["occurred_at"]),
            "end": utc(params["ACTIVE-UNTIL"]["occurred_at"]),
            "version": version,
            "shares": {r["category"]: cents(r["limit_pct"]) for r in groups["BUDGET"]},
        }
        p["limits"] = limits(p)
        require(
            p["limits"]
            == {r["category"]: cents(r["limit_rub"]) for r in groups["BUDGET"]},
            "Контрольные лимиты расходятся",
        )
        catalog, sellers, invoices = {}, {}, {}
        for r in index("ITEM").values():
            catalog[r["item_id"]] = {
                "name": r["name"],
                "unit": r["unit"],
                "cat": r["category"],
                "price": cents(r["unit_price_rub"]),
                "plan": r["quantity"],
                "sources": r["source_ids"],
            }
        for r in index("DEMO_SUPPLIER").values():
            k = r["supplier_id"]
            sellers[k] = {
                "name": r["name"].removeprefix("ДЕМО "),
                "inn": r["inn"],
                "ogrn": r["ogrn"],
                "cats": r["allowed_categories"].split("|"),
                "status": r["bank_allowlist_status"],
                "address": "DEMO-" + k,
                "version": 1,
            }
            require(set(sellers[k]["cats"]) <= set(CATS))
        for r in index("INVOICE").values():
            k, seller = r["invoice_id"], r["supplier_id"]
            require(seller in sellers and k not in invoices, k)
            invoices[k] = {
                "id": k,
                "seller": seller,
                "inn": r["inn"],
                "cat": r["category"],
                "owner": owner,
                "address": sellers[seller]["address"],
                "version": 1,
                "lines": [],
                "amount": cents(r["amount_rub"]),
                "time": utc(r["occurred_at"]),
            }
        for r in index("INVOICE_LINE").values():
            require(r["invoice_id"] in invoices, r["id"])
            invoices[r["invoice_id"]]["lines"].append(
                {
                    "item": r["item_id"],
                    "unit": r["unit"],
                    "qty": str(decimal(r["quantity"])),
                    "price": cents(r["unit_price_rub"]),
                    "amount": cents(r["amount_rub"]),
                }
            )
        require(all(i["lines"] for i in invoices.values()), "Счёт без строк")
        self.stream, self.docs, self.expected = defaultdict(dict), defaultdict(list), {}
        ids = set()
        for r in groups["EVENT"] + groups["PAYMENT"] + groups["DELIVERY"]:
            case, kind, name = r["case_id"], r["event_type"], r["id"]
            require(
                case in ("MAIN", "REFUND")
                and name
                and name not in ids
                and r["advance_id"] == adv,
                name,
            )
            ids.add(name)
            seller = r["supplier_id"]
            cmd = Command(
                name,
                kind,
                utc(r["occurred_at"]),
                r["request_id"] or name,
                seller,
                r["inn"],
                r["category"],
                r["invoice_id"],
                0 if kind == "RETURN_TO_BANK" else cents(r["amount_rub"] or 0),
                r["item_id"],
                r["unit"],
                decimal(r["quantity"] or 0),
                r["input_ref"],
                sellers.get(seller, {}).get("address", ""),
                version,
            )
            if r["record_type"] == "DELIVERY":
                self.docs[case].append(cmd)
                continue
            n = int(r["sequence"])
            require(n not in self.stream[case], name)
            self.stream[case][n] = cmd
            self.expected[case, n] = Expected(
                *(
                    r.get(k, "")
                    for k in (
                        "expected_result",
                        "reason_code",
                        "expected_wallet_rub",
                        "expected_category_spent_rub",
                    )
                ),
                r["amount_rub"] if kind == "RETURN_TO_BANK" else "",
            )
        for case, stream in self.stream.items():
            times = [stream[n].time for n in range(1, len(stream) + 1)]
            require(times == sorted(times), "Нарушен порядок времени")
            self.docs[case].sort(key=lambda c: c.time)
            for doc in self.docs[case]:
                require(doc.ref in ids and doc.invoice in invoices, doc.id)
        related = {
            cmd.id: cmd for stream in self.stream.values() for cmd in stream.values()
        }
        related.update({cmd.id: cmd for ds in self.docs.values() for cmd in ds})
        for doc in related.values():
            if doc.kind in ("REFUND", "DELIVERY_ACCEPTED", "DELIVERY_CORRECTION"):
                base = related.get(doc.ref)
                require(
                    base
                    and base.time <= doc.time
                    and base.kind
                    == (
                        "DELIVERY_ACCEPTED"
                        if doc.kind == "DELIVERY_CORRECTION"
                        else "PAY"
                    ),
                    doc.id,
                )
        self.initial = {
            "owner": owner,
            "farm": farm["name"].split(" (")[0],
            "advance": adv,
            "contract": "CONTRACT-" + adv,
            "wallet": "WALLET-" + adv,
            "policy": p,
            "plans": {r["category"]: cents(r["amount_rub"]) for r in groups["BUDGET"]},
            "catalog": catalog,
            "sellers": sellers,
            "invoices": invoices,
            "catalog_version": 1,
            "time": self.stream["MAIN"][1].time,
            "status": "DRAFT",
            "hold": False,
            "balance": 0,
            "returned": 0,
            "spent": dict.fromkeys(CATS, 0),
            "paid": {},
            "docs": {},
            "pending": {},
            "tasks": {},
            "history": [p],
            "proposal": None,
            "signed": False,
            "reports": [],
            "step": 0,
            "mode": "FREE",
        }
