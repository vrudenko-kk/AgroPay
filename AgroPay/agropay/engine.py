import hashlib
import json
from copy import deepcopy
from dataclasses import replace
from datetime import UTC, datetime, timedelta

from .clock import display_history, live_target
from .domain import decimal, require, uid, utc
from .evidence import verify_delivery
from .ledger import movements, reconcile
from .monitor import record as record_check
from .operations import change, document, task
from .policy import explain, issued, payment, refund
from .storage import encode

ROLES = {
    k: r
    for r, cmds in {
        "farmer": "FARM_CHECK PAY REQUEST ASK_EXPENSE ACCEPT SIGN DELIVERY_ACCEPTED",
        "bank": "BANK_CHECK VERIFY_DELIVERY CONFIG ADD_EXPENSE WITHDRAW ISSUE PROPOSE FREEZE UNFREEZE REVOKE_SUPPLIER ALLOW RESOLVE",
        "supplier": "INVOICE SUBMIT DELIVERY_CORRECTION REFUND",
        "system": "ACTIVATE EXPIRE RETURN_TO_BANK CLOSE SNAPSHOT",
    }.items()
    for k in cmds.split()
}

# Inclusive stream positions. Preparation is replayed but is not part of the check.
# Number 5 uses the separate REVOKE stream after the first accepted payment.
SCENARIOS = {
    1: (4, 4),
    2: (5, 5),
    3: (21, 21),
    4: (33, 36),
    5: (1, 2),
    6: (26, 27),
}


def hide_invoice(event):
    # Preserve the decision and key while withholding invoice-derived details.
    event["document"] = None
    if event["kind"] == "PAY":
        for field in ("seller", "inn", "address", "cat"):
            event.pop(field, None)
        event["seller_version"] = event["category_spent"] = None


def fingerprint(c):
    fields = {
        k: v
        for k, v in c.items()
        if k not in ("id", "key", "time", "sequence", "case", "late")
        and not (c["kind"] == "PAY" and k == "ref")
    }
    if "qty" in fields:
        fields["qty"] = str(decimal(fields["qty"]).normalize())
    return hashlib.sha256(json.dumps(fields, sort_keys=True).encode()).hexdigest()


def apply(s, c, audit, role, *, preview=False):
    k, status, p = c["kind"], s["status"], s["policy"]
    if k in ("FARM_CHECK", "BANK_CHECK"):
        return record_check(s, c, role)
    if k == "VERIFY_DELIVERY":
        require(status != "CLOSED", "INVALID_TRANSITION")
        return verify_delivery(s, c)
    if k in ("PAY", "REFUND"):
        require(c.get("seller") and c.get("cat") and c.get("amount", 0) > 0)
        require(k != "PAY" or c.get("inn"))
        if k == "PAY" and c.get("date"):
            require(utc(c["date"]) == s["time"])
        if k == "PAY" and status in ("EXPIRED", "RETURNED", "CLOSED"):
            raise ValueError("EXPIRED")
        require(not s["hold"], "FROZEN")
        if k == "REFUND" and status in ("EXPIRED", "RETURNED"):
            raise ValueError("SETTLEMENT_PENDING")
        require(status not in ("ISSUED", "DRAFT"), "BEFORE_START")
        require(not audit["errors"], "RECONCILIATION_ERROR")
        if k == "REFUND":
            require(status != "CLOSED" or role == "bank", "SETTLEMENT_PENDING")
            return refund(s, c)
        code = payment(s, c, preview=preview)
        require(c["id"] not in s["paid"])
        s["balance"] -= c["amount"]
        s["spent"][c["cat"]] += c["amount"]
        s["paid"][c["id"]] = dict(
            c, lines=deepcopy(s["invoices"][c["invoice"]]["lines"]), refunds=[]
        )
        return code
    if k in ("INVOICE", "SUBMIT", "ACCEPT", "DELIVERY_ACCEPTED", "DELIVERY_CORRECTION"):
        require(status != "CLOSED" or k == "DELIVERY_CORRECTION", "INVALID_TRANSITION")
        return document(s, c)
    if k in (
        "CONFIG",
        "PROPOSE",
        "ASK_EXPENSE",
        "ADD_EXPENSE",
        "WITHDRAW",
        "SIGN",
        "REQUEST",
        "RESOLVE",
    ):
        require(status != "CLOSED", "INVALID_TRANSITION")
        return change(s, c)
    if k in ("REVOKE_SUPPLIER", "ALLOW"):
        require(status != "CLOSED" and c.get("note", "").strip(), "INVALID_TRANSITION")
        v = s["sellers"][c["seller"]]
        v.update(
            status="REVOKED" if k == "REVOKE_SUPPLIER" else "ALLOWLISTED",
            version=v["version"] + 1,
            stale=False,
            checked=s["time"],
        )
        return "OK_REVOKE" if k == "REVOKE_SUPPLIER" else "OK_ALLOW"
    if k in ("ISSUE", "CLOSE", "RETURN_TO_BANK"):
        require(not audit["errors"], "RECONCILIATION_ERROR")
    if k == "ISSUE":
        require(s["time"] < p["end"], "EXPIRED")
        require(status == "DRAFT" and s["signed"], "INVALID_TRANSITION")
        require(c.get("amount", p["amount"]) == p["amount"], "AMOUNT_MISMATCH")
        c["amount"] = s["balance"] = p["amount"]
        s["status"] = "ISSUED"
    elif k == "ACTIVATE":
        require(
            status == "ISSUED" and p["start"] <= s["time"] < p["end"],
            "INVALID_TRANSITION",
        )
        s["status"] = "ACTIVE"
    elif k == "FREEZE":
        require(status == "ACTIVE" and c.get("note", "").strip(), "INVALID_TRANSITION")
        s.update(status="FROZEN", hold=True)
    elif k == "UNFREEZE":
        require(s["hold"] and c.get("note", "").strip(), "INVALID_TRANSITION")
        s.update(status="EXPIRED" if status == "EXPIRED" else "ACTIVE", hold=False)
    elif k == "EXPIRE":
        require(
            status in ("ISSUED", "ACTIVE", "FROZEN") and s["time"] >= p["end"],
            "INVALID_TRANSITION",
        )
        s["status"] = "EXPIRED"
    elif k == "RETURN_TO_BANK":
        require(not s["hold"], "FROZEN")
        require(status == "EXPIRED", "INVALID_TRANSITION")
        c["amount"] = s["balance"]
        s.update(status="RETURNED", returned=s["balance"], balance=0)
        return "OK_RETURN"
    elif k == "CLOSE":
        require(status == "RETURNED", "INVALID_TRANSITION")
        s["status"] = "CLOSED"
    elif k == "SNAPSHOT":
        require(s["parent"] and status == "ACTIVE", "INVALID_TRANSITION")
    else:
        raise ValueError("INVALID_TRANSITION")
    return "OK_" + k


class Run:
    """Контекст одного запуска внутри BEGIN IMMEDIATE."""

    def __init__(self, store, db, rid):
        self.db, self.rid = db, rid
        self.s = store.state(db, rid)
        self.events, self.ledger = store.read(db, rid)
        display_history(self.s, self.events)

    def audit(self):
        return reconcile(self.s, self.events, self.ledger)

    def record(self, cmd, role, actor=None, preview=False):
        c = deepcopy(cmd)
        s = self.s
        k = c["kind"]
        c.setdefault("id", uid())
        c.setdefault("key", c["id"])
        c.pop("late", None)
        c["time"] = s["time"]
        key = (self.rid, s["advance"], k, c["key"])
        cat = c.get("cat")
        before, spent = s["balance"], s["spent"].copy()
        original = None
        remember = False
        signature = ""
        sid = c.get("seller")
        current = deepcopy(s)
        initial = deepcopy(s) if preview else None
        try:
            allowed = ROLES.get(k) == role or (
                role == "bank" and k == "REFUND" and s["status"] == "CLOSED"
            )
            require(
                allowed
                and (role != "supplier" or actor == sid)
                and (role != "farmer" or actor == s["owner"])
                and c.get("advance", s["advance"]) == s["advance"],
                "UNAUTHORIZED",
            )
            require(c["key"] and len(c["key"]) <= 100)
            signature = fingerprint(c)
            prev = self.db.execute(
                "SELECT fingerprint,n FROM responses WHERE run=? AND advance=? "
                "AND kind=? AND key=?",
                key,
            ).fetchone()
            if prev:
                original = prev["n"]
                require(prev["fingerprint"] == signature, "ID_CONFLICT")
                raise ValueError("IDEMPOTENT_REPLAY")
            remember = True
            if k in ("PAY", "REFUND"):
                require(cmd.get("key"))
            if c.get("date"):
                require(utc(c["date"]) <= s["time"])
            code = apply(current, c, self.audit(), role, preview=preview)
            result = "ACCEPTED"
            self.s = current
        except (ValueError, KeyError, TypeError, ArithmeticError) as exc:
            code = (
                str(exc)
                if isinstance(exc, ValueError)
                and not str(exc).startswith("Invalid isoformat")
                else "INVALID_REQUEST"
            )
            result = {
                "IDEMPOTENT_REPLAY": "REPLAY",
                "MANUAL_REVIEW": "MANUAL_REVIEW",
            }.get(code, "REJECTED")
            if result == "MANUAL_REVIEW":
                task(self.s, c, "review", explain(code, s, c))
        doc = s["invoices"].get(c.get("invoice"))
        s = self.s
        event = dict(
            c,
            n=len(self.events) + 1,
            role=role,
            actor=actor or role,
            server_time=datetime.now(UTC).isoformat(),
            advance=s["advance"],
            result=result,
            code=code,
            text=explain(code, s, c),
            amount=c.get("amount", 0),
            version=s["policy"]["version"],
            requested_version=c.get("version"),
            seller_version=s["sellers"].get(sid, {}).get("version"),
            catalog_version=s["catalog_version"],
            document=deepcopy(doc),
            original=original,
            before=before,
            after=s["balance"],
            status=s["status"],
            spent_before=spent,
            spent=s["spent"].copy(),
            category_spent=s["spent"].get(cat),
            postings=[],
        )
        if doc and (doc["owner"] != s["owner"] or not issued(s, doc) or code == "UNAUTHORIZED"):
            hide_invoice(event)
        if original:
            prior = self.events[original - 1]
            event["receipt"] = {
                f: prior[f] for f in ("id", "code", "text", "postings", "after")
            }
        if preview:
            self.s = initial
            return event
        rows = movements(s, event)
        event["postings"] = [r["id"] for r in rows]
        self.db.execute(
            "INSERT INTO events VALUES(?,?,?)", (self.rid, event["n"], encode(event))
        )
        for row in rows:
            self.db.execute(
                "INSERT INTO ledger VALUES(:run,:id,:n,:kind,:sender,:recipient,:amount,:obligation)",
                row,
            )
        if remember:
            self.db.execute(
                "INSERT INTO responses VALUES(?,?,?,?,?,?)",
                (*key, signature, event["n"]),
            )
        self.events.append(dict(event, run=self.rid))
        self.ledger.extend(rows)
        if result == "ACCEPTED" and (k in ("CLOSE", "EXPIRE") or c.get("late")):
            s["reports"].append(
                {
                    "n": event["n"],
                    "status": s["status"],
                    "time": s["time"],
                    "amounts": self.audit(),
                    "spent": s["spent"].copy(),
                    "policy": s["policy"],
                }
            )
        return event

    def advance(self, target, settle=True):
        target = utc(target)
        require(target >= self.s["time"], "Часы нельзя переводить назад")
        p = self.s["policy"]
        for bound, kind, states in [
            (p["start"], "ACTIVATE", ("ISSUED",)),
            (p["end"], "EXPIRE", ("ISSUED", "ACTIVE", "FROZEN")),
        ]:
            if self.s["status"] in states and target >= bound:
                self.s["time"] = max(bound, self.s["time"])
                if kind == "ACTIVATE" and self.s["time"] >= p["end"]:
                    continue
                self.record({"kind": kind, "key": kind + "-" + bound}, "system")
        self.s["time"] = target
        if settle and not self.s["hold"] and not self.audit()["errors"]:
            for status, k in [("EXPIRED", "RETURN_TO_BANK"), ("RETURNED", "CLOSE")]:
                if self.s["status"] == status:
                    self.record({"kind": k, "key": k + "-" + p["end"]}, "system")

    def save(self):
        self.db.execute("UPDATE runs SET data=? WHERE id=?", (encode(self.s), self.rid))


class Engine:
    def __init__(self, store, fixture):
        self.store, self.data = store, fixture

    def run(self, rid, fn, save=True):
        with self.store.transaction() as db:
            r = Run(self.store, db, rid)
            output = fn(r)
            if save:
                r.save()
            else:
                db.rollback()
            return output

    def execute(self, rid, cmd, role, actor=None, target=None, preview=False, *, clock=None):
        def perform(r):
            require(r.s["mode"] == "FREE", "Для ручного ввода откройте свободную копию")
            # Signed instructions may be retransmitted after the model clock moved.
            # Never let a foreign role move time as a side effect of its request.
            now = live_target(r.s, r.events, clock) if clock else r.s["time"]
            if (
                not clock and target
                and role == "farmer"
                and actor == r.s["owner"]
                and cmd["kind"] == "PAY"
                and cmd.get("advance", r.s["advance"]) == r.s["advance"]
            ):
                now = max(now, utc(target))
            r.advance(now, False)
            event = r.record(cmd, role, actor, preview)
            if not preview:
                r.advance(r.s["time"])
            return event

        return self.run(rid, perform, not preview)

    def tick(self, rid, target):
        def update(r):
            require(r.s["mode"] == "FREE", "Сценарий управляет часами")
            r.advance(target)

        self.run(rid, update)

    def read(self, rid, *, clock=None):
        def view(r):
            if r.s["mode"] == "FREE":
                now = live_target(r.s, r.events, clock) if clock else r.s["time"]
                r.advance(now)
            audit = r.audit()
            return dict(
                r.s,
                events=r.events,
                ledger=r.ledger,
                audit=audit,
                available={
                    k: min(
                        r.s["balance"],
                        r.s["policy"]["cap"],
                        r.s["policy"]["limits"][k] - r.s["spent"][k],
                    )
                    if r.s["status"] == "ACTIVE" and not audit["errors"]
                    else 0
                    for k in r.s["policy"]["limits"]
                },
            )

        return self.run(rid, view)

    def create(self, mode="FREE", parent=None, active=False, *, clock=None, scenario=None):
        start = dict(self.data.initial, signed=mode != "FREE" or active)
        rid = self.store.create(start, parent, mode, scenario=scenario)
        if active:
            self.execute(rid, {"kind": "ISSUE"}, "bank", clock=clock)
            if not clock:
                self.tick(rid, start["policy"]["start"])
        return rid

    def scenario_stream(self, mode, number=None):
        if mode != "REVOKE":
            stream = self.data.stream.get(mode, {})
            if number is None:
                return stream
            # Keep the original sequence numbers used by the ledger and exports.
            end = SCENARIOS[number][1]
            return {n: cmd for n, cmd in stream.items() if n <= end}
        # Fork after P001. Bring the bank order forward, but keep the next
        # invoice and its original date. The reference MAIN stream is immutable.
        main = self.data.stream["MAIN"]
        revoke_at = datetime.fromisoformat(main[4].time) + timedelta(minutes=1)
        return {
            1: replace(
                main[10], id="E-REVOKE-05", key="E-REVOKE-05", time=revoke_at.isoformat()
            ),
            2: replace(main[9], id="TRY-05", key="REQ-TRY-05"),
        }

    def step(self, rid, until=None, through=None):
        def play(r):
            case = r.s["mode"]
            stream = self.scenario_stream(case, r.s.get("scenario"))
            require(stream and r.s["step"] < len(stream), "Прогон завершён")

            def send(cmd, n=0):
                c = cmd.payload()
                require(c["time"] >= r.s["time"], "Нарушена хронология")
                if c["kind"] not in ("ACTIVATE", "EXPIRE", "RETURN_TO_BANK", "CLOSE"):
                    r.advance(c["time"], False)
                r.s["time"] = c["time"]
                if c["kind"] == "FREEZE" and r.s.get("scenario") == 6:
                    c["note"] = "Подозрение в мошенничестве"
                elif c["kind"] in ("FREEZE", "UNFREEZE", "REVOKE_SUPPLIER"):
                    c["note"] = "Распоряжение банка · " + c["id"]
                role = ROLES[c["kind"]]
                actor = (
                    r.s["owner"]
                    if role == "farmer"
                    else c["seller"]
                    if role == "supplier"
                    else role
                )
                return r.record(dict(c, sequence=n, case=case), role, actor)

            def documents(bound):
                for d in self.data.docs.get(case, ()):
                    if d.time <= bound and not any(e["id"] == d.id for e in r.events):
                        send(d)

            last = None
            for n in range(
                r.s["step"] + 1, min(until or r.s["step"] + 1, len(stream)) + 1
            ):
                cmd = stream[n]
                documents(cmd.time)
                last = send(cmd, n)
                r.s["step"] = n
            if through:
                documents(through)
            return last

        return self.run(rid, play)

    def control_demo(self):
        """Synthetic evidence in an independent free run before the refund."""
        rid = self.create(parent=self.scenario(7))
        owner = self.data.initial["owner"]
        checks = [
            (
                "seed:UPD-P001",
                "wait",
                "Демо · запрошен документ на партию",
                {"until": "2027-05-14T12:00:00+03:00"},
            ),
            (
                "account:UPD-P003",
                "wait",
                "Демо · ждём оригинал УПД",
                {"until": "2027-05-17T12:00:00+03:00"},
            ),
            (
                "sulphur:UPD-P006",
                "measure",
                "Демо · паспорт качества № 6",
                {"reading": "12"},
            ),
            (
                "sulphur:UPD-P007",
                "measure",
                "Демо · паспорт качества № 7",
                {"reading": "10"},
            ),
        ]
        for ref, outcome, note, details in checks:
            result = self.execute(
                rid,
                dict(
                    kind="FARM_CHECK",
                    ref=ref,
                    revision=0,
                    note=note,
                    outcome=outcome,
                    **details,
                ),
                "farmer",
                owner,
            )
            require(
                result["result"] == "ACCEPTED", "Не удалось подготовить учебный пример"
            )
        # Both requests start in the future. Only the demo clock moves past the first.
        for ref, until, note in (
            (
                "seed:UPD-P001",
                "2027-05-15T13:30:00+03:00",
                "Пришлите документ о посевных качествах партии семян.",
            ),
            (
                "sulphur:UPD-P006",
                "2027-05-16T12:00:00+03:00",
                "Сверьте партию К5 и передайте реквизиты повторного анализа серы.",
            ),
        ):
            result = self.execute(
                rid,
                {
                    "kind": "BANK_CHECK",
                    "ref": ref,
                    "revision": 1,
                    "note": note,
                    "outcome": "assign",
                    "until": until,
                },
                "bank",
            )
            require(result["result"] == "ACCEPTED", "Не удалось создать поручение")
        self.tick(rid, "2027-05-15T14:00:00+03:00")
        return rid

    def scenario(self, number):
        require(number in SCENARIOS or number in (0, 7, 8), "Неизвестный сценарий")
        if number in SCENARIOS and number != 5:
            rid = self.create("MAIN", scenario=number)
            self.step(rid, SCENARIOS[number][0] - 1)
            return rid
        rid = self.create("MAIN")
        if number == 5:
            self.step(rid, SCENARIOS[1][1])
            return self.create("REVOKE", rid, scenario=number)
        if number == 7:
            boundary = next(
                n for n, c in self.data.stream["MAIN"].items() if c.kind == "EXPIRE"
            )
            self.step(rid, boundary - 1, self.data.stream["REFUND"][1].time)
            return self.create("REFUND", rid)
        if number == 8:
            self.step(rid, 25)
            return self.create(parent=rid)
        return rid
