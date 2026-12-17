"""Bank-entered records of third-party delivery documents in the simulator."""
from .domain import decimal, require

SOURCES = {
    "carrier": "Перевозчик",
    "warehouse": "Склад",
    "lab": "Лаборатория",
    "maker": "Производитель",
    "registry": "Реестр партий",
}
FIELDS = {"batch": "партия", "item": "товар", "unit": "единица", "qty": "количество"}


def latest(s, ref):
    log = s.get("delivery_checks", {}).get(ref)
    return log[-1] if log else {}


def document_key(entry):
    return entry["source"], " ".join(entry["number"].casefold().split())


def verify_delivery(s, c):
    """Compare the original shipment, before any later returns or corrections."""
    ref = c["ref"]
    doc = s["pending"].get(ref) or s["docs"].get(ref)
    require(doc and doc["kind"] == "DELIVERY_ACCEPTED", "DOC_MISSING")
    checks = s.setdefault("delivery_checks", {})
    log = checks.setdefault(ref, [])
    require(c["revision"] == len(log), "TERMS_CHANGED")
    data = c["evidence"]
    require(data["source"] in SOURCES)
    for key in ("number", *FIELDS):
        value = data[key]
        require(isinstance(value, str) and 0 < len(value.strip()) <= 100)
        data[key] = value.strip()
    require(decimal(data["qty"]) > 0)
    # One record represents a single shipment line, including its issuer.
    number = document_key(data)
    for other, history in checks.items():
        if other == ref:
            continue
        for entry in history:
            if document_key(entry) == number:
                raise ValueError("EVIDENCE_REUSED")

    differences = [label for key, label in FIELDS.items() if key != "qty" and data[key] != doc[key]]
    if decimal(data["qty"]) != decimal(doc["qty"]):
        differences.append(FIELDS["qty"])
    c.update(invoice=doc["invoice"], differences=differences)
    log.append(dict(data, differences=differences, time=s["time"]))
    return "EVIDENCE_MISMATCH" if differences else "OK_EVIDENCE"


def finding(entry):
    if not entry:
        return "Нет независимого подтверждения"
    if entry["differences"]:
        return "Не совпадают данные УПД и документа · " + ", ".join(entry["differences"])
    return "Данные документа совпадают с УПД"
