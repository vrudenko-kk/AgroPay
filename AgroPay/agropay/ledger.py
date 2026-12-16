from .domain import BANK, CATS, decimal, limits


def movements(s, e):
    if e["result"] != "ACCEPTED" or not e["amount"]:
        return []
    wallet = s["wallet"]
    seller = e.get("address", "")
    kind = e["kind"]
    paths = {
        "ISSUE": (BANK, wallet),
        "PAY": (wallet, seller),
        "REFUND": (seller, wallet),
        "RETURN_TO_BANK": (wallet, BANK),
    }
    if kind not in paths:
        return []
    result = []
    for leg in [kind] + (["RETURN_TO_BANK"] if e.get("late") else []):
        sender, recipient = paths[leg]
        unique = None
        if leg == "PAY":
            unique = "|".join((s["owner"], e["seller"], e["invoice"]))
        elif leg in ("ISSUE", "RETURN_TO_BANK") and not e.get("late"):
            unique = leg
        result.append(
            {
                "run": s["id"],
                "id": f"L{e['n']:04}-{len(result) + 1}",
                "n": e["n"],
                "kind": leg,
                "sender": sender,
                "recipient": recipient,
                "amount": e["amount"],
                "obligation": unique,
            }
        )
    return result


def reconcile(s, events, ledger):
    errors, expected, spent = [], {}, dict.fromkeys(CATS, 0)
    balance = issued = gross = refunds = returned = 0
    policies = {p["version"]: p for p in s["history"]}
    payments, used, counts = {}, set(), {}
    for e in events:
        tag = f"{e['n']} · {e['id']}"
        if (
            e["spent_before"] != spent
            or e["n"] != len(counts) + 1
            or e.get("run") != s["id"]
        ):
            errors.append(tag + " · нарушена последовательность журнала")
        # New buckets start at zero only when a policy takes effect. Earlier
        # journal rows must retain the exact set of keys in their own version.
        if e["result"] == "ACCEPTED" and e["kind"] in ("SIGN", "ADD_EXPENSE", "CONFIG"):
            for key in policies[e["version"]]["limits"]:
                spent.setdefault(key, 0)
        counts[e["n"]] = True
        if e["before"] != balance:
            errors.append(tag + " · начальный остаток")
        rows = movements(s, e)
        if [r["id"] for r in rows] != e["postings"]:
            errors.append(tag + " · связь с проводкой")
        for r in rows:
            expected[r["id"]] = r
            a, k = r["amount"], e.get("cat")
            if r["kind"] == "ISSUE":
                if issued or a != s["policy"]["amount"]:
                    errors.append(tag + " · выдача")
                issued += a
                balance += a
            elif r["kind"] == "PAY":
                p = policies[e["version"]]
                if (
                    r["obligation"] in used
                    or a > p["cap"]
                    or spent[k] + a > limits(p)[k]
                    or e["address"] != e["document"]["address"]
                    or e["document"]["amount"] != a
                ):
                    errors.append(tag + " · документ или лимит")
                used.add(r["obligation"])
                payments[e["id"]] = [e, a, {}]
                for line in e["document"]["lines"]:
                    pair = (line["item"], line["unit"])
                    qty, value = payments[e["id"]][2].get(pair, (0, 0))
                    payments[e["id"]][2][pair] = (
                        qty + decimal(line["qty"]),
                        value + line["amount"],
                    )
                gross += a
                spent[k] += a
                balance -= a
            elif r["kind"] == "REFUND":
                pay = payments.get(e["ref"])
                if (
                    not pay
                    or pay[1] < a
                    or any(
                        pay[0][f] != e[f]
                        for f in ("cat", "seller", "invoice", "address")
                    )
                ):
                    errors.append(tag + " · источник возврата")
                else:
                    pay[1] -= a
                    pair = (e["item"], e["unit"])
                    qty, value = pay[2].get(pair, (0, 0))
                    if min(qty - decimal(e["qty"]), value - a) < 0 or not any(
                        d.get("used") == e["id"]
                        and d["payment"] == e["ref"]
                        and d["amount"] == a
                        and d["item"] == e["item"]
                        and decimal(d["qty"]) == decimal(e["qty"])
                        for d in s["docs"].values()
                    ):
                        errors.append(tag + " · корректировка возврата")
                    pay[2][pair] = (qty - decimal(e["qty"]), value - a)
                refunds += a
                spent[k] -= a
                balance += a
            else:
                returned += a
                balance -= a
        if (
            balance < 0
            or balance != e["after"]
            or spent != e["spent"]
            or min(spent.values()) < 0
        ):
            errors.append(tag + " · остатки после решения")
    for row in ledger:
        exp = expected.pop(row["id"], None)
        if not exp:
            errors.append(row["id"] + " · лишняя проводка")
        else:
            for k, v in exp.items():
                if row.get(k) != v:
                    errors.append(
                        f"{row['id']} · {k} · ожидалось {v}, получено {row.get(k)}"
                    )
    errors.extend(k + " · нет проводки" for k in expected)
    if (balance, spent, returned) != (s["balance"], s["spent"], s["returned"]):
        errors.append("Состояние отличается от журнала")
    if (s["status"] != "DRAFT" and issued != s["policy"]["amount"]) or set(
        payments
    ) != set(s["paid"]):
        errors.append("Выдача или состав оплат расходятся с журналом")
    if s["status"] in ("CLOSED", "RETURNED") and balance:
        errors.append("Ненулевой остаток")
    delta = issued - gross + refunds - returned - s["balance"]
    if delta:
        errors.append("Нарушен баланс")
    quantities = {}
    for d in s["docs"].values():
        k = d["item"]
        sign = -1 if d["kind"] == "DELIVERY_CORRECTION" else 1
        quantities[k] = str(decimal(quantities.get(k, 0)) + sign * decimal(d["qty"]))
    return dict(
        issued=issued,
        gross=gross,
        refunds=refunds,
        net=gross - refunds,
        returned=returned,
        balance=s["balance"],
        delta=delta,
        errors=errors,
        quantities=quantities,
        deliveries=sum(d["kind"] == "DELIVERY_ACCEPTED" for d in s["docs"].values()),
        **{
            status: sum(e["kind"] == "PAY" and e["result"] == status for e in events)
            for status in ("ACCEPTED", "REJECTED", "REPLAY")
        },
    )
