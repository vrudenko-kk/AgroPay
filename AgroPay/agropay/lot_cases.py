"""Lot follow-up is derived from the existing evidence log and accepted deliveries."""

from datetime import datetime

from .domain import require, utc


def assignment(log):
    """The most recent bank request ends only at a subsequent bank confirmation."""
    for entry in reversed(log):
        if entry["role"] == "bank":
            if entry["outcome"] == "pass":
                break
            if entry["outcome"] == "assign":
                return entry
    return None


def request(log, now, role, row, command, note):
    require(role == "bank" and row.get("lot"), "Поручение доступно банку по УПД")
    require(not assignment(log), "По этой проверке уже выдано поручение")
    if log and log[-1]["outcome"] == "pass":
        end = log[-1].get("until")
        require(
            end and now >= end,
            "Подтверждение ещё действует. Сверьте его или верните на доработку",
        )
    due = utc(command.get("until", ""))
    require(
        now < due and datetime.fromisoformat(due).year <= 2100,
        "Укажите будущий срок поручения",
    )
    log.append(
        {"role": role, "time": now, "outcome": "assign", "note": note, "due": due}
    )


def needs_expiry(row, log):
    # A previously dated certificate cannot become perpetual by omitting the date.
    return bool(row.get("expiry")) or any(
        h.get("until") and h["outcome"] == "pass" and h["role"] == "farmer" for h in log
    )


def validate_evidence(row, history, role, outcome, end, now):
    """A review cannot override the underlying document or measured result."""
    if role == "bank" and row["owner"] != role and outcome == "pass":
        require(
            not end or now < end, "Документ просрочен. Запросите новое подтверждение"
        )
    if role != "farmer" or not row.get("lot"):
        return
    active = assignment(history)
    # A new wait/skip must not erase a failed measurement, return or expiry.
    previous = next((h for h in reversed(history) if h["outcome"] != "assign"), {})
    dated = needs_expiry(row, history)
    if (
        active
        or previous.get("outcome") == "fail"
        or (dated and previous.get("until") and now >= previous["until"])
    ):
        require(outcome in ("pass", "fail"), "Внесите результат повторной проверки")
    if outcome == "pass" and not row.get("vet") and (active or (dated and history)):
        require(not dated or end, "Укажите срок нового документа")
        require(not end or end > now, "Нужен действующий документ")


def purchase(s, doc):
    """Money follows the accepted UPD and settled corrections, never the invoice total."""
    pay = s["paid"].get(doc["payment"])
    info = {
        "id": doc["id"],
        "batch": doc["batch"],
        "seller": s["sellers"].get(doc.get("seller"), {}).get("name", ""),
        "amount": None,
    }
    if doc["id"] not in s["docs"]:
        return dict(info, reason="Приёмка ещё не подтверждена")
    if (
        not pay
        or pay["invoice"] != doc["invoice"]
        or pay["seller"] != doc.get("seller")
        or not any(line["item"] == doc["item"] for line in pay["lines"])
        or not 0 < doc["amount"] <= pay["amount"]
    ):
        return dict(info, reason="Нет однозначной связи УПД с оплатой")
    returned = 0
    for refund in pay["refunds"]:
        if refund["item"] != doc["item"]:
            continue
        correction = s["docs"].get(refund["doc"])
        if (
            not correction
            or correction["kind"] != "DELIVERY_CORRECTION"
            or correction.get("used") != refund["id"]
            or correction["payment"] != pay["id"]
            or correction["item"] != refund["item"]
            or correction["ref"] not in s["docs"]
            or correction["amount"] != refund["amount"]
        ):
            return dict(info, reason="Не удалось связать возврат с партией")
        if correction["ref"] == doc["id"]:
            returned += refund["amount"]
    if returned > doc["amount"]:
        return dict(info, reason="Возврат превышает сумму УПД")
    return dict(
        info, gross=doc["amount"], returned=returned, amount=doc["amount"] - returned
    )


def follow_up(row, now):
    """Keep the evidence deadline separate from the internal, inclusive due time."""
    log = row["history"]
    task = assignment(log)
    last = log[-1] if log else {}
    due = task["due"] if task else ""
    expired = row["state"] == "late"
    submitted = (
        last.get("role") == "farmer" and last["outcome"] == "pass" and not expired
    )
    row["review"] = row["review"] and submitted
    if task and (submitted or row["state"] in ("ok", "skip")):
        row["state"] = "review"
    if due and now > due:
        row["state"] = "late"
    responsible = "bank" if submitted else "farmer"
    if submitted:
        action = "Сверить подтверждение"
    elif expired:
        action = (
            "Обновить документ"
            if last.get("outcome") != "wait"
            else "Представить документ"
        )
    elif last.get("role") == "bank" and last["outcome"] == "fail":
        action = "Исправить по замечанию банка"
    elif row["state"] == "issue" or task:
        action = "Повторить измерение" if row.get("metric") else "Представить документ"
    elif last.get("role") == "bank" and last["outcome"] == "pass":
        action = "Сверка завершена"
    else:
        action = "Внести сведения"
    row.update(
        attention=bool(
            task or row["state"] in ("late", "issue", "soon", "review") or submitted
        ),
        needs_expiry=needs_expiry(row, log),
        due=due,
        instruction=task["note"] if task else "",
        responsible=responsible,
        action=action,
        submitted=submitted,
        expired=expired,
        next_due=min(filter(None, (due, row["until"])), default=""),
    )


def queue(rows):
    """Count each delivery once even when the bank requests several checks."""
    pending = sorted(
        (r for r in rows if r.get("due")), key=lambda r: (r["due"], r["key"])
    )
    lots = {r["lot"]["id"]: r["lot"] for r in pending}.values()
    reasons = sorted({lot["reason"] for lot in lots if lot["amount"] is None})
    return {
        "keys": [r["key"] for r in pending],
        "count": len(lots),
        "amount": None if reasons else sum(lot["amount"] for lot in lots),
        "returned": None if reasons else sum(lot["returned"] for lot in lots),
        "reason": " · ".join(reasons),
    }
