import json
import mimetypes
import traceback
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from secrets import token_hex
from threading import RLock
from urllib.parse import urlsplit

from .analytics import basket
from .clock import system_time
from .defense import browser_page
from .domain import BANK, categories, cents, decimal, require, utc
from .engine import ROLES, SCENARIOS, Engine, hide_invoice
from .export_report import report_csv, report_xlsx
from .import_csv import Fixture
from .monitor import export_checks, monitor
from .pdf_report import report_pdf
from .policy import explain, issued, payment
from .reports import html, journal, signals
from .storage import Store, encode
from .supplier_check import supplier_check
from .verify import actual

STATIC = Path(__file__).resolve().parents[1] / "static"
REPORTS = {
    "/export/report.pdf": ("application/pdf", report_pdf),
    "/export/report.xlsx": (
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        report_xlsx,
    ),
    "/export/report.csv": ("text/csv; charset=utf-8", report_csv),
}


def command(b, s, role, actor):
    k = b["kind"]
    require(k in ROLES and ROLES[k] != "system" and k != "DELIVERY_ACCEPTED")
    c = {
        key: b[key].strip()
        for key in (
            "kind",
            "key",
            "seller",
            "invoice",
            "cat",
            "inn",
            "ref",
            "address",
            "note",
            "task",
            "classify",
            "batch",
            "item",
            "unit",
            "correction",
            "advance",
        )
        if key in b
    }
    require(c.get("key"))
    if "version" in b:
        c["version"] = int(b["version"])
    if k == "VERIFY_DELIVERY":
        # Only accept the observed facts. Resolve invoice and differences in the transaction.
        return dict(kind=k, key=c["key"], ref=c["ref"], revision=int(b["revision"]),
                    evidence={f: b[f] for f in ("source", "number", "batch", "item", "unit", "qty")})
    if k in ("FARM_CHECK", "BANK_CHECK"):
        c.update(
            outcome=b["outcome"], revision=int(b["revision"]), until=b.get("until", "")
        )
        for field in (
            "op",
            "threshold",
            "measure_unit",
            "reading",
            "arrived",
            "settled",
            "receipt_type",
        ):
            if field in b:
                c[field] = b[field].strip()
        if not c.get("ref"):
            c.update(
                check_title=b["check_title"],
                group=b["group"],
                subject=b["subject"],
                basis=b["basis"],
            )
    if k == "PAY":
        c["amount"] = cents(b["amount"])
        c["revision"] = int(b.get("revision", 1))
        if b.get("fromInvoice") == "yes":
            require(role == "farmer" and actor == s["owner"], "Нет доступа к оплате")
            doc = s["invoices"].get(c.get("invoice"))
            require(doc and doc["owner"] == actor, "Выберите счёт своего хозяйства")
            require("version" in c and "revision" in b)
            # Preserve the reviewed amount and versions for the engine's mismatch checks.
            c.update({key: doc[key] for key in ("seller", "inn", "address", "cat")})
    inline = k in ("CONFIG", "PROPOSE") and b.get("extra") == "yes"
    if k in ("ASK_EXPENSE", "ADD_EXPENSE") or inline:
        c.update(
            title=b["title"],
            profile=b.get("profile", "general"),
            product=b["product"],
            price=cents(b["price"]),
            qty=str(decimal(b["qty"])),
        )
        if inline:
            c["share"] = cents(b["share"])
        if k == "ADD_EXPENSE":
            c.update(share=cents(b["share"]), donor=b["donor"])
            if b.get("future") not in ("", None):
                c["future"] = cents(b["future"])
    if k in ("CONFIG", "PROPOSE"):
        if k == "PROPOSE" and b.get("replaces"):
            c["replaces"] = int(b["replaces"])
        p = {
            "cap": cents(b["cap"]),
            "shares": {x: cents(b[x]) for x in s["policy"]["limits"]},
        }
        if k == "CONFIG":
            p.update(
                start=utc(b["start"]), end=utc(b["end"]), amount=cents(b["amount"])
            )
        else:
            c["needs"] = {
                x: cents(b["need" + x])
                for x in s["policy"]["limits"]
                if b.get("need" + x)
            }
        c["terms"] = p
    if k == "INVOICE":
        c["seller"] = actor
        c["lines"] = []
        for line in b["lines"]:
            q, price = decimal(line["qty"]), cents(line["price"])
            require(q * price == int(q * price))
            c["lines"].append(
                {
                    "qty": str(q),
                    "price": price,
                    "amount": int(q * price),
                    "unit": line["unit"].strip(),
                    "item": line["item"].strip(),
                }
            )
    if k in ("SUBMIT", "DELIVERY_CORRECTION", "REFUND"):
        pay = s["paid"].get(c.get("ref"))
        if k == "DELIVERY_CORRECTION":
            pay = s["paid"].get(s["docs"][c["ref"]]["payment"])
        require(
            pay and (role == "bank" or pay["seller"] == actor), "Нет доступа к оплате"
        )
        c.update(
            cat=pay["cat"],
            seller=pay["seller"],
            invoice=pay["invoice"],
            address=pay["address"],
            qty=str(decimal(b["qty"])),
            amount=cents(b["amount"]),
        )
        if k != "REFUND":
            import re

            require(re.fullmatch(r"[A-Za-zА-Яа-я0-9_-]{1,40}", b["number"]))
            c["id"] = b["number"]
    return c


def visible(s, role, actor):
    s["categories"] = categories(s["policy"])
    invoices = s["invoices"]
    s["invoices"] = {
        key: doc for key, doc in invoices.items()
        if doc["owner"] == s["owner"] and issued(s, doc)
    }
    # Older saved runs may already contain details in rejected payments or replays.
    hidden = invoices.keys() - s["invoices"].keys()
    for event in s["events"]:
        if event.get("invoice") in hidden:
            hide_invoice(event)
    if role in ("farmer", "bank") and s["status"] == "ACTIVE":
        # Rank unpaid invoices using the same read-only policy as confirmation.
        s["payable"] = []
        s["invoice_checks"] = {}
        paid = {p["invoice"] for p in s["paid"].values()}
        for i in sorted(s["invoices"].values(), key=lambda x: x["amount"]):
            if i["id"] in paid:
                continue
            candidate = dict(
                i, kind="PAY", invoice=i["id"],
                version=s["policy"]["version"], revision=i["version"],
            )
            try:
                payment(s, candidate)
            except ValueError as exc:
                code = str(exc)
                s["invoice_checks"][i["id"]] = dict(code=code, reason=explain(code, s, candidate))
                continue
            if not s.get("hold") and not s["audit"]["errors"]:
                s["payable"].append(i["id"])
        if role == "farmer" and s["payable"]:
            s["suggested"] = s["payable"][0]
    if role != "supplier":
        s["monitor"] = monitor(s, role)
    s.pop("checks", None)
    s.pop("extra_rules", None)
    if role == "bank":
        s["signals"] = signals(s)
    if role != "bank":
        s.pop("delivery_checks", None)
        s.pop("proposal_needs", None)
        for e in s["events"]:
            if e["kind"] == "VERIFY_DELIVERY":
                e.pop("evidence", None)
                e.pop("revision", None)
                e["key"] = ""
            if e["kind"] == "BANK_CHECK":
                # Only the shared lot history contains the bank's public instructions.
                e["key"] = ""
                for key in (
                    "ref",
                    "check_title",
                    "subject",
                    "basis",
                    "group",
                    "until",
                    "op",
                    "threshold",
                    "reading",
                    "arrived",
                    "settled",
                    "receipt_type",
                    "measured_result",
                    "measure_unit",
                    "outcome",
                    "revision",
                ):
                    e.pop(key, None)
            for key in ("note", "needs", "future", "terms", "actor"):
                e.pop(key, None)
        for t in s["tasks"].values():
            t.pop("decision", None)
        for v in s["catalog"].values():
            v.pop("sources", None)
    if role == "supplier":
        own_categories = s["sellers"][actor]["cats"]
        s["sellers"] = {k: {"name": v["name"]} for k, v in s["sellers"].items()}
        s["sellers"][actor]["cats"] = own_categories
        for key in ("paid", "docs", "pending", "invoices"):
            s[key] = {k: v for k, v in s[key].items() if v["seller"] == actor}
        s = {
            k: s[k]
            for k in (
                "id",
                "categories",
                "mode",
                "status",
                "time",
                "sellers",
                "catalog",
                "paid",
                "docs",
                "pending",
                "invoices",
                "farm",
                "advance",
            )
        }
    return s


class App:
    def __init__(self, engine, defense=None, *, clock=system_time):
        self.defense = defense
        self.clock = clock
        self.engine = engine
        self.basket = basket(engine.data)
        self.sessions = {}
        self.lock = RLock()
        runs = engine.store.runs()
        self.start = runs[0]["id"] if runs else engine.scenario(8)
        if not runs:
            engine.read(self.start, clock=self.clock)

    def handle(self, session, path, b):
        e = self.engine
        rid, role, actor = session
        s = e.read(rid, clock=self.clock)
        event = None
        if path.startswith("/export/"):
            require(role != "supplier", "Нет доступа")
            visible(s, role, actor)
            if path == "/export/notebook.html":
                require(self.defense is not None, "Нет сохранённого прогона")
                return (STATIC.parent / "artifacts/notebook.html").read_text(
                    encoding="utf-8"
                )
            if path == "/export/defense.html":
                require(self.defense is not None, "Нет сохранённого прогона")
                return self.defense
            if path == "/export/monitor.csv":
                return export_checks(s, role)
            if path == "/export/report.html":
                return html(s, role == "bank")
            if path in REPORTS:
                _, export = REPORTS[path]
                return export(s, role)
            if path == "/export/journal.csv":
                return journal(s)
            require(path == "/export/comparison.json")
            return encode([actual(x) for x in s["events"] if x.get("sequence")])
        require(path in ("/api/state", "/api/action"))
        action = b.get("action")
        if action and action != "role":
            require(
                (b.get("run"), b.get("role")) == (rid, role),
                "Сеанс изменён. Обновите страницу.",
            )
        if action == "role":
            role = b["value"]
            require(role in ("bank", "farmer", "supplier"))
            actor = {
                "bank": BANK,
                "farmer": s["owner"],
                "supplier": b.get("seller", "D04"),
            }[role]
            require(role != "supplier" or actor in s["sellers"])
        elif action:
            require(
                role != "supplier" or action in ("execute", "preview"),
                "Переключите роль",
            )
            if action == "supplier_check":
                return encode(supplier_check(s, e.data, b.get("inn"), b.get("cat", "")))
            if action == "monitor_demo":
                rid = e.control_demo()
            elif action == "scenario":
                number = b.get("number")
                require(
                    type(number) is int and number in SCENARIOS,
                    "Выберите сценарий от 1 до 6",
                )
                rid = e.scenario(number)
            elif action == "season":
                require(b["variant"] in ("main", "refund"))
                rid = e.scenario(7 if b["variant"] == "refund" else 0)
            elif action == "new":
                require(b["type"] in ("draft", "active", "copy"))
                rid = e.create(
                    parent=rid if b["type"] == "copy" else None,
                    active=b["type"] == "active",
                    clock=self.clock,
                )
                if b["type"] == "draft":
                    role, actor = "bank", BANK
            elif action == "open":
                rid = b["value"]
            elif action == "step":
                require(int(b["step"]) == s["step"], "Шаг уже обработан")
                event = e.step(rid, 999 if b.get("all") else None)
            elif action in ("execute", "preview"):
                cmd = command(b, s, role, actor)
                event = e.execute(
                    rid, cmd, role, actor, preview=action == "preview", clock=self.clock
                )
                if role == "supplier":
                    event = {
                        k: event[k]
                        for k in ("code", "text", "result", "id", "postings")
                    }
            else:
                raise ValueError("Неизвестное действие")
        if action:
            s = e.read(rid, clock=self.clock)
        session[:] = rid, role, actor
        runs, nxt = [], None
        if role != "supplier":
            runs = e.store.runs()
            if s["mode"] != "FREE":
                cmd = e.scenario_stream(s["mode"], s.get("scenario")).get(s["step"] + 1)
                nxt = cmd.payload() if cmd else None
        return encode(
            {
                "s": visible(s, role, actor),
                "defense": role != "supplier" and self.defense is not None,
                "basket": (
                    basket(self.engine.data, s)
                    if s.get("policy", {}).get("custom")
                    else self.basket
                )
                if role != "supplier"
                else None,
                "role": role,
                "actor": actor,
                "runs": runs,
                "scenarios": SCENARIOS if role != "supplier" else {},
                "next": nxt,
                "event": event,
            }
        )


class Handler(BaseHTTPRequestHandler):
    def reply(
        self, body, status=200, mime="application/json; charset=utf-8", cookie=None,
        attachment=None,
    ):
        if isinstance(body, str):
            body = body.encode()
        self.send_response(status)
        if cookie:
            self.send_header(
                "Set-Cookie", f"agro={cookie}; Path=/; HttpOnly; SameSite=Strict"
            )
        self.send_header("Cache-Control", "no-store")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'",
        )
        self.send_header("Content-Type", mime)
        if attachment:
            self.send_header("Content-Disposition", f'attachment; filename="{attachment}"')
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.route(False)

    def do_POST(self):
        self.route(True)

    def route(self, post):
        try:
            host = self.headers.get("Host")
            require(
                host
                in [
                    f"{h}:{self.server.server_port}" for h in ("localhost", "127.0.0.1")
                ]
            )
            path = urlsplit(self.path).path
            body = {}
            if post:
                require(
                    path == "/api/action"
                    and self.headers.get("Origin") == "http://" + host
                    and self.headers.get_content_type() == "application/json",
                    "Недопустимый запрос",
                )
                n = int(self.headers.get("Content-Length", 0))
                require(0 < n <= 100000)
                body = json.loads(self.rfile.read(n))
                require(isinstance(body, dict))
            elif path == "/" or path.startswith("/static/"):
                f = STATIC / ("index.html" if path == "/" else Path(path).name)
                if f.is_file():
                    return self.reply(
                        f.read_bytes(),
                        mime=mimetypes.guess_type(f.name)[0] or "text/plain",
                    )
            elif not (path == "/api/state" or path.startswith("/export/")):
                return self.reply("{}", 404)
            cookies = SimpleCookie(self.headers.get("Cookie", ""))
            sid = cookies["agro"].value if "agro" in cookies else ""
            app = self.server.app
            with app.lock:
                if sid not in app.sessions:
                    sid = token_hex(24)
                    app.sessions[sid] = [
                        app.start,
                        "farmer",
                        app.engine.data.initial["owner"],
                    ]
                data = app.handle(app.sessions[sid], path, body)
                run = app.sessions[sid][0]
            if path in REPORTS:
                return self.reply(
                    data, mime=REPORTS[path][0], cookie=sid,
                    attachment=f"AgroPay-{run}-{Path(path).name}",
                )
            mime = (
                mimetypes.guess_type(path)[0]
                if path.startswith("/export/")
                else "application/json"
            )
            self.reply(
                data, mime=(mime or "text/plain") + "; charset=utf-8", cookie=sid
            )
        except (
            ValueError,
            TypeError,
            KeyError,
            AttributeError,
            ArithmeticError,
        ) as exc:
            self.reply(
                encode(
                    {
                        "error": str(exc)
                        if isinstance(exc, ValueError)
                        else "Проверьте поля формы"
                    }
                ),
                400,
            )
        except Exception:  # noqa: BLE001 - последний барьер HTTP, транзакция уже откачена
            traceback.print_exc()
            self.reply(
                encode({"error": "Ошибка обработки. Обновите журнал перед повтором."}),
                500,
            )


def serve(args):
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    server.app = App(
        Engine(Store(args.db), Fixture(args.input)), browser_page(args.input)
    )
    url = f"http://{args.host}:{server.server_port}/"
    print(f"AgroPay {url}", flush=True)
    if args.open:
        import webbrowser

        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
