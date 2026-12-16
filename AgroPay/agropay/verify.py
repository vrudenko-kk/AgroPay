import csv
import json
from dataclasses import asdict
from pathlib import Path
from tempfile import TemporaryDirectory

from .defense import save_defense
from .domain import cents, rub
from .engine import Engine
from .import_csv import Fixture
from .reports import html, journal
from .storage import Store


def actual(e):
    return {
        "case_id": e["case"],
        "sequence": e["sequence"],
        "id": e["id"],
        "result": e["result"],
        "reason_code": e["code"],
        "wallet_rub": rub(e["after"]),
        "category_spent_rub": ""
        if e["category_spent"] is None
        else rub(e["category_spent"]),
    }


def verify(path, out):
    folder = Path(out)
    folder.mkdir(parents=True, exist_ok=True)

    def save(name, obj):
        (folder / name).write_text(
            json.dumps(obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )

    data = Fixture(path)
    comparisons, rows, facts, audits = [], [], [], {}
    with TemporaryDirectory() as tmp:
        engine = Engine(Store(Path(tmp) / "runs.db"), data)
        main = engine.create("MAIN")
        stop = next(i for i, c in data.stream["MAIN"].items() if c.kind == "EXPIRE")
        engine.step(main, stop - 1, data.stream["REFUND"][1].time)
        branch = engine.create("REFUND", main)
        for case, rid in [("MAIN", main), ("REFUND", branch)]:
            engine.step(rid, 999)
            s = engine.read(rid)
            audits[case] = s["audit"]
            save(case + "-events.json", s["events"])
            save(case + "-ledger.json", s["ledger"])
            (folder / (case + ".csv")).write_text(journal(s), encoding="utf-8")
            (folder / (case + ".html")).write_text(html(s), encoding="utf-8")
            (folder / (case + "-farmer.html")).write_text(
                html(s, False), encoding="utf-8"
            )
            by_step = {e["sequence"]: e for e in s["events"] if e.get("case") == case}
            for n, cmd in sorted(data.stream[case].items()):
                e = by_step[n]
                fact = actual(e)
                facts.append(fact)
                expected = asdict(data.expected[case, n])
                transfer = rub(
                    sum(r["amount"] for r in s["ledger"] if r["n"] == e["n"])
                )
                values = dict(fact, transfer=transfer)
                errors = []
                for field, value in expected.items():
                    if value == "":
                        continue
                    got = values[field]
                    equal = (
                        (got != "" and cents(got) == cents(value))
                        if field.endswith("_rub") or field == "transfer"
                        else value == got
                    )
                    if not equal:
                        errors.append(
                            {
                                "case_id": case,
                                "sequence": n,
                                "id": cmd.id,
                                "field": field,
                                "expected": value,
                                "actual": got,
                            }
                        )
                comparisons.append(dict(**fact, errors=errors))
                rows.append(
                    dict(
                        fact,
                        record_type="PAYMENT" if e["kind"] == "PAY" else "EVENT",
                        advance_id=e["advance"],
                        event_type=e["kind"],
                        occurred_at=e["time"],
                        amount_rub=transfer if e["postings"] else rub(e["amount"]),
                        category=e["cat"],
                        item_id=e["item"],
                        unit=e["unit"],
                        quantity=e["qty"],
                        supplier_id=e["seller"],
                        inn=e["inn"],
                        invoice_id=e["invoice"],
                        request_id=e["key"],
                        input_ref=e["ref"],
                        unit_price_rub=rub(
                            s["catalog"].get(e["item"], {}).get("price", 0)
                        ),
                        reason_text=e["text"],
                    )
                )
            print(
                case,
                sum(not r["errors"] for r in comparisons if r["case_id"] == case),
                "/",
                len(data.stream[case]),
                s["status"],
                s["audit"],
            )
            if s["status"] != "CLOSED":
                audits[case]["errors"].append("Нет закрытия")
    save("actual.json", facts)
    save("comparison.json", comparisons)
    save("audit.json", audits)
    with (folder / "actual.csv").open("w", encoding="utf-8-sig", newline="") as f:
        cols = [k.removeprefix("expected_") for k in data.rows[0]]
        w = csv.DictWriter(f, fieldnames=cols, delimiter=";", extrasaction="ignore")
        w.writeheader()
        w.writerows(r for r in data.rows if r["record_type"] in ("PARAM", "BUDGET"))
        w.writerows(rows)
    errors = [x for r in comparisons for x in r["errors"]]
    for error in errors:
        print(error)
    failed = bool(
        errors or any(a["errors"] for a in audits.values()) or len(facts) != 42
    )
    save_defense(path, folder, audits, comparisons, data.initial["policy"], not failed)
    return int(failed)
