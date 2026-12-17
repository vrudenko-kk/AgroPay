import re
from copy import deepcopy
from datetime import datetime, timedelta

from .budget import expense_details, extend, next_version, prepare_expense, publish
from .domain import decimal, limits, require, uid
from .evidence import latest
from .policy import issued, payment, source


def task(s, c, kind, reason):
    key = uid()
    s["tasks"][key] = {
        "id": key,
        "type": kind,
        "invoice": c.get("invoice", ""),
        "reason": reason,
        "owner": "Отдел сопровождения",
        "due": (datetime.fromisoformat(s["time"]) + timedelta(days=2)).isoformat(),
        "created": s["time"],
        "resolved": False,
        "event": c["id"],
    }
    c["task"] = key


def delivery(s, c):
    correction = c["kind"] == "DELIVERY_CORRECTION"
    require(c["id"] not in s["docs"])
    if correction:
        require(c["id"] not in s["pending"])
        original = s["docs"].get(c["ref"])
        require(original and original["kind"] == "DELIVERY_ACCEPTED", "DOC_MISSING")
        require(
            all(
                original[f] == c[f]
                for f in ("item", "seller", "unit", "invoice", "cat")
            ),
            "REFUND_SOURCE_MISMATCH",
        )
        ref = original["ref"]
    else:
        ref = c["ref"]
    pay, lines = source(s, dict(c, ref=ref))
    require(
        pay["time"] <= s["time"]
        and pay["time"] <= c.get("date", s["time"]) <= s["time"]
    )
    q = decimal(c["qty"])
    require(q > 0 and c["amount"] > 0)
    prior = [
        d
        for d in s["docs"].values()
        if d["kind"] == c["kind"] and d["ref"] == c["ref"] and d["item"] == c["item"]
    ]
    total = (
        decimal(original["qty"])
        if correction
        else sum(decimal(l["qty"]) for l in lines)
    )
    amount = original["amount"] if correction else sum(l["amount"] for l in lines)
    require(
        q + sum(decimal(d["qty"]) for d in prior) <= total,
        "REFUND_EXCEEDS_ORIGINAL" if correction else "INVALID_REQUEST",
    )
    require(q * amount == total * c["amount"], "AMOUNT_MISMATCH")
    short = not correction and sum(decimal(d["qty"]) for d in prior) + q < total
    if short:
        task(s, c, "short", "Недопоставка по документу " + c["id"])
    c["payment"] = ref
    c["batch"] = c.get("batch") or (
        original["batch"] if correction else "LOT-" + c["id"]
    )
    require(not correction or c["batch"] == original["batch"])
    require(
        correction
        or not any(
            d["batch"] == c["batch"]
            and d["item"] == c["item"]
            and d["seller"] == c["seller"]
            for d in s["docs"].values()
        ),
        "INVALID_REQUEST",
    )
    s["docs"][c["id"]] = deepcopy(c)
    return "CORRECTED" if correction else ("SHORT" if short else "MATCHED")


def check_purchase(s, proposal, ref):
    """Recheck the linked invoice under the proposed terms without posting it."""
    t = s["tasks"].get(ref)
    require(t and not t["resolved"] and t["type"] == "change", "TERMS_CHANGED")
    doc = s["invoices"][t["invoice"]]
    command = dict(
        doc, invoice=t["invoice"], revision=doc["version"], version=proposal["version"]
    )
    try:
        payment(dict(s, policy=proposal), command)
    except ValueError as exc:
        # Only PAY should open a new review task in the engine.
        if str(exc) == "MANUAL_REVIEW":
            raise ValueError("Сначала завершите проверку счёта в банке") from exc
        raise


def change(s, c):
    k, p = c["kind"], s["policy"]
    if k == "ASK_EXPENSE":
        require(s["status"] == "ACTIVE" and not s["proposal"], "INVALID_TRANSITION")
        require(c["version"] == p["version"], "TERMS_CHANGED")
        info = expense_details(s, c)
        require(
            not any(
                t.get("expense") == info and not t["resolved"]
                for t in s["tasks"].values()
            ),
            "Такое обращение уже направлено в банк",
        )
        task(s, c, "expense", "Новая статья · " + info["title"])
        s["tasks"][c["task"]]["expense"] = info
    elif k == "ADD_EXPENSE":
        return prepare_expense(s, c)
    elif k == "WITHDRAW":
        require(
            s["status"] == "ACTIVE"
            and s["proposal"]
            and c["version"] == s["proposal"]["version"],
            "TERMS_CHANGED",
        )
        s["withdrawn_version"] = c["version"]
        s["proposal"] = None
        s.pop("proposal_needs", None)
        s.pop("proposal_task", None)
    elif k == "CONFIG":
        require(s["status"] == "DRAFT" and not s["signed"], "INVALID_TRANSITION")
        require(c.get("version", p["version"]) == p["version"], "TERMS_CHANGED")
        new = dict(c["terms"], custom=p.get("custom", {}), version=next_version(s))
        require(new["end"] > s["time"])
        if "share" in c:
            extend(s, new, expense_details(s, c), c["share"])
        else:
            new["limits"] = limits(new)
        publish(s, new)
    elif k == "PROPOSE":
        require(s["status"] == "ACTIVE", "INVALID_TRANSITION")
        require(c["version"] == p["version"], "TERMS_CHANGED")
        previous = s.get("proposal")
        require(
            c.get("replaces") == (previous["version"] if previous else None),
            "TERMS_CHANGED",
        )
        ref = c.get("task") or s.get("proposal_task")
        if c.get("task"):
            # Check the displayed spending before recording a replacement version.
            snapshot = [ref, p["version"], s.get("withdrawn_version", 0)]
            snapshot.extend(s["spent"][k] for k in p["limits"])
            require(c.get("ref") == "/".join(map(str, snapshot)), "TERMS_CHANGED")
            require(not previous or ref == s.get("proposal_task"), "TERMS_CHANGED")
        shares = c["terms"]["shares"]
        require(set(shares) == set(p["shares"]))
        if previous:
            # Pending categories, their SKUs and the original task stay attached.
            # The old proposal can no longer be signed after this transaction.
            s["withdrawn_version"] = previous["version"]
            shares = {**previous["shares"], **shares}
        new = dict(
            previous or p,
            shares=shares,
            cap=c["terms"]["cap"],
            version=next_version(s),
        )
        if "share" in c:
            extend(s, new, expense_details(s, c), c["share"])
        else:
            new["limits"] = limits(new)
        for cat in new["limits"].keys() - p["limits"].keys():
            require(
                new["limits"][cat] >= new["custom"][cat]["plan"],
                "Лимит согласуемой статьи ниже плана",
            )
        for cat in p["limits"]:
            diff = p["limits"][cat] - new["limits"][cat]
            if diff > 0:
                future = c["needs"].get(cat)
                require(
                    future is not None
                    and future >= 0
                    and diff <= p["limits"][cat] - s["spent"][cat] - future,
                    "Недостаточно свободного лимита или не задана будущая потребность",
                )
        if ref and (c.get("task") or s["tasks"][ref]["type"] == "change"):
            check_purchase(s, new, ref)
            s["proposal_task"] = ref
        s["proposal"] = new
        s["proposal_needs"] = {
            k: c["needs"][k]
            for k, limit in p["limits"].items()
            if new["limits"][k] < limit
        }
    elif k == "SIGN":
        require(s["time"] < p["end"], "EXPIRED")
        if s["status"] == "DRAFT":
            require(not s["signed"] and c["version"] == p["version"], "TERMS_CHANGED")
            s["signed"] = True
        else:
            new = s["proposal"]
            require(
                s["status"] == "ACTIVE"
                and new
                and c["version"] == new["version"] == next_version(s),
                "TERMS_CHANGED",
            )
            require(
                all(
                    new["limits"][cat]
                    >= spent + s.get("proposal_needs", {}).get(cat, 0)
                    for cat, spent in s["spent"].items()
                ),
                "CATEGORY_LIMIT",
            )
            ref = s.get("proposal_task")
            if ref and s["tasks"][ref]["type"] == "change":
                check_purchase(s, new, ref)
            publish(s, new)
    elif k == "REQUEST":
        require(c.get("version", p["version"]) == p["version"], "TERMS_CHANGED")
        require(c.get("note") and c["note"].strip())
        if c.get("ref"):
            paid = s["paid"].get(c["ref"])
            require(paid, "PAYMENT_NOT_FOUND")
            require(c.get("invoice", paid["invoice"]) == paid["invoice"], "INVOICE_MISMATCH")
            c["invoice"] = paid["invoice"]
        doc = s["invoices"].get(c.get("invoice"))
        require(doc, "DOC_MISSING")
        require(doc["owner"] == s["owner"], "INVOICE_MISMATCH")
        require(issued(s, doc), "INVOICE_FUTURE")
        if c.get("ref"):
            require(
                not any(
                    t["type"] == "delivery" and t["invoice"] == c["invoice"] and not t["resolved"]
                    for t in s["tasks"].values()
                ),
                "Обращение по этой поставке уже рассматривается",
            )
            task(s, c, "delivery", "Проблема с поставкой · " + c["note"])
        else:
            task(s, c, "change", c["note"])
    elif k == "RESOLVE":
        t = s["tasks"][c["task"]]
        require(
            not t["resolved"]
            and c["note"].strip()
            and c["task"] != s.get("proposal_task")
        )
        if t["type"] == "review":
            lines = s["invoices"][t["invoice"]]["lines"]
            unknown = {l["item"] for l in lines if l["item"] not in s["catalog"]}
            if unknown:
                require(c.get("classify") in [*p["limits"], "OTHER"])
                for item in unknown:
                    s["catalog"][item] = {
                        "name": item,
                        "cat": c["classify"],
                        "unit": next(l["unit"] for l in lines if l["item"] == item),
                        "price": 0,
                        "plan": "0",
                        "sources": c["note"],
                    }
                s["catalog_version"] += 1
        t.update(resolved=True, decision=c["note"], closed=s["time"])
    else:
        raise ValueError("INVALID_TRANSITION")
    return "OK_" + k


def document(s, c):
    k = c["kind"]
    if k == "INVOICE":
        key = c["invoice"]
        require(key not in ("__proto__", "constructor", "prototype"))
        require(
            re.fullmatch(r"[A-Za-zА-Яа-я0-9_-]{1,40}", key) and key not in s["invoices"]
        )
        seller = s["sellers"][c["seller"]]
        lines = c["lines"]
        require(0 < len(lines) <= 30 and c["cat"] in s["policy"]["limits"])
        require(sum(l["amount"] for l in lines) < 10**14)
        for l in lines:
            require(
                re.fullmatch(r"[A-Za-zА-Яа-я0-9_-]{1,40}", l["item"])
                and l["item"] not in ("__proto__", "constructor", "prototype")
                and l["unit"]
                and decimal(l["qty"]) > 0
                and l["price"] > 0
                and l["amount"] == l["price"] * decimal(l["qty"])
            )
        s["invoices"][key] = {
            "id": key,
            "seller": c["seller"],
            "owner": s["owner"],
            "version": 1,
            "cat": c["cat"],
            "time": s["time"],
            "inn": seller["inn"],
            "address": seller["address"],
            "lines": lines,
            "amount": sum(l["amount"] for l in lines),
        }
    elif k == "SUBMIT":
        require(c["id"] not in s["pending"] and c["id"] not in s["docs"])
        copy = dict(c, kind="DELIVERY_ACCEPTED")
        temp = deepcopy(s)
        # Reserve pending quantities and batch IDs without recording a receipt.
        temp["docs"].update(temp["pending"])
        delivery(temp, copy)
        copy.pop("task", None)  # A shortage task can be opened only at acceptance.
        s["pending"][c["id"]] = copy
    elif k == "ACCEPT":
        doc = s["pending"][c["ref"]]
        require(not latest(s, doc["id"]).get("differences"), "DELIVERY_MISMATCH")
        decision = delivery(s, doc)
        del s["pending"][c["ref"]]
        c.update(
            invoice=doc["invoice"],
            seller=doc["seller"],
            amount=doc["amount"],
            task=doc.get("task"),
        )
        return decision
    else:
        return delivery(s, c)
    return "OK_DOCUMENT"
