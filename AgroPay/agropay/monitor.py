"""Run-scoped control register. Signals never authorise payments or certify goods."""

import csv
import io
from datetime import datetime, timedelta

from .domain import categories, decimal, fmt, local, require, utc
from .evidence import SOURCES as EVIDENCE_SOURCES, finding, latest
from .lot_cases import follow_up, purchase, queue, request, validate_evidence
from .reports import safe, signals

GROUPS = {
    "law": "Законы и ТР",
    "gost": "ГОСТы",
    "contract": "Условия аванса",
    "internal": "Правила банка",
}
STATES = {
    "late": "Просрочено",
    "issue": "Расхождение",
    "soon": "До 7 дней",
    "review": "Проверить",
    "ok": "В порядке",
    "skip": "Не применимо",
}
OUTCOMES = {
    "pass": "Подтверждено вручную",
    "fail": "Обнаружено расхождение",
    "wait": "Ожидается документ",
    "skip": "Не применимо",
}
LAW = "https://www.consultant.ru/document/cons_doc_LAW_"
GOST = "https://protect.gost.ru/gost/details/"
SOURCES = {
    "vet": (
        "Приказ № 862 · прил. 2, п. 22",
        LAW + "438203/ebb2ad79bea78342bd9b699fe20a7abd33c1bc21/",
    ),
    "account": (
        "402-ФЗ · ст. 9",
        LAW + "122855/b24121ba7152f33673608559f2ca844ef5b6a74c/",
    ),
    "seed": (
        "454-ФЗ · ст. 16",
        LAW + "405425/f80b6b63a025659358ef7dfb5212438449fd41c3/",
    ),
    "chem": ("109-ФЗ · ст. 8", LAW + "15221/906669d8e8e315bc7d229a2c9458d3bc5b27e4d9/"),
    "kyc": ("115-ФЗ · ст. 7", LAW + "32834/3e3e0d20d2919071b55ef95f26f849df6a4f11e8/"),
    "ruble": (
        "161-ФЗ · ст. 30.8, ч. 4",
        LAW + "115625/adf9b27b1045eac853394402d1789be6d7d6a60f/",
    ),
    "standard": (
        "162-ФЗ · ст. 26",
        LAW + "181810/0b41c80a4b380c5845a29b37afa6f49390738b18/",
    ),
    "seed_gost": ("ГОСТ Р 52325-2005", GOST + "0531975c-2bab-4316-a1ae-ef7435976746"),
    "diesel": ("ГОСТ 32511-2013", GOST + "255b41dc-34aa-44be-a2c3-702cfe57ec33"),
    "beef": ("ГОСТ 34120-2017", GOST + "b8e4980e-18ec-4851-8c74-e20891976a8a"),
    "food": (
        "ТР ТС 021/2011 · ст. 5",
        LAW + "124768/d84ac7df4ed1e49a43ded3c85437ad1fe271b726/",
    ),
    "meat": (
        "ТР ТС 034/2013",
        LAW + "153234/c182ce57815e29adba3245bd79cba67aa5ce5749/",
    ),
    "label": (
        "ТР ТС 022/2011",
        "https://eec.eaeunion.org/upload/medialibrary/9db/TrTsPishevkaMarkirovka.pdf",
    ),
}


SOURCES["sulphur"] = SOURCES["diesel"]


def instant(x):
    return datetime.fromisoformat(x)


def deadline(now, end, base, strict=False):
    if not end or base == "skip":
        return base
    left = instant(end) - instant(now)
    if left < timedelta(0) or strict and left == timedelta(0):
        return "late"
    if left <= timedelta(days=7) and base != "issue":
        return "soon"
    return base


def register(s, role):
    """Manual checks are identified by rule and actual lot, never by mutable row number."""
    rows = {}

    def add(key, source, title, subject, hint, owner="farmer", **kw):
        if owner == "bank" and role != "bank":
            return
        group = (
            "gost" if source in ("seed_gost", "diesel", "beef", "sulphur") else "law"
        )
        label, url = SOURCES.get(source, (source, ""))
        rows[key] = dict(
            key=key,
            title=title,
            subject=subject,
            hint=hint,
            owner=owner,
            source=label,
            url=url,
            group=group,
            **kw,
        )

    add(
        "kyc",
        "kyc",
        "Идентификация клиента",
        s["farm"],
        "Сверьте сведения о клиенте и представителе по документам банка с учётом исключений. Учебный реестр поставщиков не подтверждает идентификацию. Не вводите персональные данные.",
        "bank",
    )
    add(
        "ruble",
        "ruble",
        "Источник финансирования",
        s["contract"],
        "Проверьте маршрут выдачи. Кредитование счёта цифрового рубля запрещено. Проводка симулятора не подтверждает маршрут реального банка.",
        "bank",
    )
    for sku, item in s["catalog"].items():
        if item["cat"] in ("CPP", "FERT"):
            add(
                "chem:" + sku,
                "chem",
                "Регистрация пестицида или агрохимиката",
                item["name"],
                "Уточните категорию и исключения. Сверьте препарат и срок регистрации по реестру. Сохраните реквизиты записи.",
                page="terms",
            )
    for k, item in s["policy"].get("custom", {}).items():
        profile = item.get("profile")
        subject = item["title"] + " · " + item["product"]
        if profile in ("meat", "food"):
            add(
                "label:" + k,
                "label",
                "Маркировка пищевой продукции",
                subject,
                "Уточните вид упаковки и применимость требований. Проверьте сведения изготовителя, дату изготовления, срок годности и условия хранения. Срок каждой партии фиксируется отдельно в мониторинге при поступлении УПД.",
                page="terms",
            )
        if profile == "meat":
            add(
                "meat:" + k,
                "meat",
                "Безопасность мясной продукции",
                subject,
                "Сверьте вид продукции, область действия регламента и документы по форме оценки соответствия. Для продукции из птицы уточните отдельный регламент.",
                page="terms",
            )
            add(
                "beef:" + k,
                "beef",
                "Говядина и телятина",
                subject,
                "Для туш, полутуш и четвертин проверьте применимость стандарта, маркировку и документы качества. Укажите основание, если вид продукции другой.",
                page="terms",
            )
        if not profile:
            add(
                "scope:" + k,
                "Требования к категории",
                "Подбор применимых норм",
                subject,
                "Определите вид продукции. Добавьте применимые законы, регламенты и стандарты через «Добавить проверку».",
                page="terms",
            )
    for doc in [*s["docs"].values(), *s["pending"].values()]:
        if doc["kind"] != "DELIVERY_ACCEPTED":
            continue
        item = s["catalog"][doc["item"]]
        subject = doc["batch"] + " · " + item["name"]
        details = purchase(s, doc)

        def lot(source, title, hint, doc=doc, subject=subject, details=details, **kw):
            add(
                source + ":" + doc["id"],
                source,
                title,
                subject,
                hint,
                lot=details,
                shipment=doc["payment"],
                invoice=doc["invoice"],
                **kw,
            )

        lot(
            "account",
            "Первичный документ · " + doc["id"],
            "Сверьте оригинал, дату, составителя, содержание операции, измерители, ответственных лиц и подписи. Запись о приёмке в симуляторе не заменяет подписанный документ.",
        )
        if doc["cat"] == "SEEDS":
            lot(
                "seed",
                "Документы на семена",
                "Проверьте применимость перечня видов и документы о сортовых и посевных качествах именно этой партии.",
            )
            lot(
                "seed_gost",
                "Качество семян",
                "Сопоставьте культуру, категорию и показатели партии с применимой редакцией стандарта и протоколом испытаний.",
            )
        if doc["cat"] == "FUEL":
            lot(
                "diesel",
                "Дизельное топливо ЕВРО",
                "Проверьте, заявлен ли стандарт для партии. Сверьте паспорт качества, марку и класс с документами поставки.",
            )
            if doc["item"] == "FUEL-01":
                lot(
                    "sulphur",
                    "Содержание серы · К5",
                    "Для дизельного топлива ЕВРО класса К5 внесите результат из паспорта партии. Сравнение касается только этого показателя.",
                    metric={"limit": "10", "op": "max", "unit": "мг/кг"},
                )
        profile = s["policy"].get("custom", {}).get(doc["cat"], {}).get("profile")
        if profile == "meat":
            lot(
                "vet",
                "Гашение транспортного эВСД",
                "Для подконтрольной партии при полной приёмке укажите время фактической доставки. Для частичной приёмки или отказа гашение требуется сразу по окончании процедуры. Запись в AgroPay не гасит документ в ВетИС.",
                vet=True,
            )
        if profile in (
            "food",
            "meat",
        ):
            lot(
                "food",
                "Срок годности партии",
                "Укажите точный момент окончания срока по маркировке в МСК. Если срок истёк, проверьте остатки и изъятие из обращения. Остаток на складе симулятор не измеряет.",
                expiry=True,
            )
    for key, r in s.get("extra_rules", {}).items():
        if r["owner"] == role or r["owner"] == "farmer":
            rows[key] = dict(r, key=key, url="", custom=True)
    return rows


def cleaned(x, maximum):
    require(
        isinstance(x, str) and 2 <= len(x.strip()) <= maximum,
        "Заполните название, основание и реквизиты проверки",
    )
    return " ".join(x.split())


def record(s, c, role):
    """Only the responsible party can change its evidence. Bank can review a submission."""
    key = c.get("ref", "")
    if not key:
        require(c["group"] in GROUPS and (c["group"] != "internal" or role == "bank"))
        key = "rule:" + c["id"]
        rules = s.setdefault("extra_rules", {})
        rule = {
            "owner": role,
            "group": c["group"],
            "title": cleaned(c["check_title"], 80),
            "subject": cleaned(c["subject"], 100),
            "source": cleaned(c["basis"], 100),
            "hint": "Проверка добавлена вручную. Сверьте основание с действующей редакцией и приложенными реквизитами.",
        }
        if c.get("op"):
            require(c["op"] in ("min", "max"))
            unit = c["measure_unit"].strip()
            require(1 <= len(unit) <= 20, "Укажите единицу измерения")
            rule["metric"] = {
                "limit": str(decimal(c["threshold"])),
                "unit": unit,
                "op": c["op"],
            }
        require(
            key not in rules and rule not in rules.values(),
            "Такая проверка уже существует",
        )
        rules[key] = rule
        c["ref"] = key
    row = register(s, role).get(key)
    require(row, "Проверка недоступна")
    history = s.setdefault("checks", {}).setdefault(key, [])
    require(
        c.get("revision") == len(history), "Результат уже изменён. Обновите мониторинг."
    )
    outcome = c["outcome"]
    if role == "bank" and row.get("lot") and outcome == "fail":
        require(
            len(c.get("note", "").strip()) >= 2, "Укажите причину возврата на доработку"
        )
    note = cleaned(c.get("note"), 240)
    if outcome == "assign":
        request(history, s["time"], role, row, c, note)
        return "OK_CHECK"
    reading = {}
    if row.get("metric") and row["owner"] == role:
        require(
            outcome in ("measure", "wait", "skip"), "Внесите фактический показатель"
        )
        if outcome == "measure":
            spec = row["metric"]
            actual, bound = decimal(c["reading"]), decimal(spec["limit"])
            if key.startswith("sulphur:"):
                require(actual >= 0, "Укажите неотрицательное значение")
            valid = actual <= bound if spec["op"] == "max" else actual >= bound
            outcome = "pass" if valid else "fail"
            reading["value"] = str(actual)
            c["measured_result"] = outcome
    require(outcome in OUTCOMES)
    end = utc(c["until"]) if c.get("until") else ""
    if end:
        require(2000 <= instant(end).year <= 2100, "Проверьте год окончания срока")
    if row.get("vet") and row["owner"] == role and outcome != "skip":
        start = utc(c["arrived"])
        require(
            2000 <= instant(start).year and start <= s["time"],
            "Проверьте время доставки. Оно не может быть в будущем",
        )
        require(c["receipt_type"] in ("full", "immediate"))
        direct = c["receipt_type"] == "immediate"
        due = (instant(start) + timedelta(hours=0 if direct else 24)).isoformat()
        end = due
        reading.update(arrived=start, due=due, receipt_type=c["receipt_type"])
        require(outcome in ("wait", "pass"))
        if outcome == "pass":
            completed = utc(c["settled"])
            require(
                start <= completed <= s["time"],
                "Время гашения должно быть между началом отсчёта и текущим временем",
            )
            end = ""
            reading.update(settled=completed)
            if completed > due:
                outcome = "fail"
    if row["owner"] != role:
        require(
            role == "bank"
            and history
            and history[-1]["role"] == "farmer"
            and outcome in ("pass", "fail"),
            "Сначала нужны сведения от фермера",
        )
        require(history[-1]["outcome"] == "pass", "Нет подтверждения для сверки")
        end = history[-1]["until"]
    if outcome == "skip":
        require(
            not row.get("expiry") and not end, "Нельзя исключить срок годности партии"
        )
    if outcome == "pass" and row.get("expiry"):
        require(end, "Укажите момент окончания срока годности")
    validate_evidence(row, history, role, outcome, end, s["time"])
    history.append(
        {
            **reading,
            "time": s["time"],
            "role": role,
            "outcome": outcome,
            "until": end,
            "note": note,
        }
    )
    return "OK_CHECK"


def monitor(s, role):
    require(role in ("bank", "farmer"), "Нет доступа")
    now = s["time"]
    p = s["policy"]
    rows = register(s, role)
    for key, r in rows.items():
        log = s.get("checks", {}).get(key, [])
        last = next((h for h in reversed(log) if h["outcome"] != "assign"), {})
        result = last.get("outcome")
        end = last.get("until", "")
        base = {"pass": "ok", "fail": "issue", "skip": "skip"}.get(result, "review")
        review = (
            role == "bank"
            and last.get("role") == "farmer"
            and result == "pass"
            and log[-1] is last
        )
        if review:
            base = "review"
        fact = OUTCOMES.get(result, "Нет сведений")
        if review:
            fact = "Фермер передал сведения"
        elif result == "pass" and last["role"] == "bank":
            fact = "Сверено банком"
        elif result == "pass":
            fact = "По данным фермера"
        if result == "fail" and r.get("lot") and last["role"] == "bank":
            fact = "Банк вернул подтверждение на доработку"
        if result == "wait" and end:
            fact = "Ожидается к сроку"
        if r.get("vet") and log and last["role"] == "farmer":
            if last.get("settled"):
                fact = (
                    "Погашен с опозданием"
                    if result == "fail"
                    else "Погашен вовремя · по данным фермера"
                )
            elif end:
                fact = (
                    "Гашение сразу после приёмки"
                    if last["receipt_type"] == "immediate"
                    else "24 часа от доставки"
                )
        if r.get("metric"):
            metric = r["metric"]
            rule = (
                ("≤ " if metric["op"] == "max" else "≥ ")
                + metric["limit"]
                + " "
                + metric["unit"]
            )
            reading = next((h for h in reversed(log) if h["role"] == r["owner"]), {})
            if "value" in reading:
                if reading is last and not review:
                    fact = (
                        "В пределах нормы"
                        if reading["outcome"] == "pass"
                        else "Вне нормы"
                    )
                fact += f" · {reading['value']} {metric['unit']} при норме {rule}"
            else:
                fact += " · Норма " + rule
        r.update(
            state=deadline(now, end, base, not r.get("vet")),
            until=end,
            history=log,
            review=review,
            fact=fact,
            manual=True,
        )
        if r.get("lot"):
            follow_up(r, now)

    def auto(
        key,
        title,
        subject,
        fact,
        hint,
        owner,
        source,
        state="ok",
        end="",
        group="contract",
        **kw,
    ):
        rows[key] = dict(
            key=key,
            title=title,
            subject=subject,
            fact=fact,
            hint=hint,
            owner=owner,
            source=source,
            group=group,
            state=state,
            until=end,
            **kw,
        )

    closed = s["status"] in ("RETURNED", "CLOSED")
    end = p["end"]
    auto(
        "window",
        "Срок закупок",
        s["contract"],
        "Остаток возвращён" if closed else "Остаток " + fmt(s["balance"]),
        "При завершении окна неиспользованные средства возвращаются банку. Заморозка приостанавливает перевод, но не продлевает срок.",
        "bank",
        "Договор · окно закупок",
        "ok" if closed else deadline(now, end, "ok", True),
        "" if closed else end,
        page="report",
    )
    audit = s["audit"]
    auto(
        "balance",
        "Сверка проводок",
        s["advance"],
        "Расхождение " + fmt(audit["delta"])
        if not audit["errors"]
        else "Ошибок сверки · " + str(len(audit["errors"])),
        "Проверяются проводки, решения, получатели и равенство сумм в копейках.",
        "bank",
        "Баланс аванса",
        "issue" if audit["errors"] else "ok",
        page="report",
    )
    if s["hold"]:
        auto(
            "hold",
            "Приостановка операций",
            s["advance"],
            "Запрет действует",
            "Уточните основания приостановки и условия возобновления операций.",
            "bank",
            "Решение банка",
            "issue",
            page="home",
        )
    labels = categories(p)
    for cat, limit in p["limits"].items():
        free = limit - s["spent"][cat]
        approved = any(
            v["status"] == "ALLOWLISTED" and not v.get("stale") and cat in v["cats"]
            for v in s["sellers"].values()
        )
        status = "issue" if free < 0 or (not approved and free and not closed) else "ok"
        auto(
            "limit:" + cat,
            "Лимит · " + labels[cat],
            "Смета № " + str(p["version"]),
            "Нет поставщика с допуском"
            if not approved and free and not closed
            else "Остаток " + fmt(free),
            "Сопоставляются чистый расход, лимит и наличие доступного поставщика. Лимит не означает наличие денег в кошельке.",
            "bank",
            "Договор · смета",
            status,
            page="registry" if role == "bank" and not approved else "terms",
        )
    for payment in s["paid"].values():
        accepted = sum(
            d["amount"]
            for d in s["docs"].values()
            if d["payment"] == payment["id"] and d["kind"] == "DELIVERY_ACCEPTED"
        )
        missing = payment["amount"] - accepted
        due = (
            (instant(payment["time"]) + timedelta(days=30)).isoformat()
            if missing
            else ""
        )
        auto(
            "delivery:" + payment["id"],
            "Приёмка · " + payment["invoice"],
            labels[payment["cat"]] + " · " + s["sellers"][payment["seller"]]["name"],
            "Не принято на " + fmt(missing)
            if missing
            else "Принято на " + fmt(accepted),
            "Порог напоминания в симуляторе — 30 дней после оплаты. Сверьте УПД и объём поставки. Корректировки учитываются отдельно.",
            "farmer",
            "Модель · 30 дней",
            deadline(now, due, "review" if missing else "ok"),
            due,
            "internal",
            shipment=payment["id"],
            invoice=payment["invoice"],
        )
    for doc in [*s["docs"].values(), *s["pending"].values()]:
        if doc["kind"] != "DELIVERY_ACCEPTED":
            continue
        ref = doc["id"]
        entry = latest(s, ref)
        mismatch = bool(entry.get("differences"))
        if role != "bank" and not mismatch:
            continue
        # The details of third-party evidence are visible only to the bank.
        source = "Документ третьей стороны"
        if role == "bank" and entry:
            source = EVIDENCE_SOURCES[entry["source"]] + " · " + entry["number"]
        auto(
            "evidence:" + ref, "Сверка поставки · " + ref,
            doc["batch"] + " · " + s["catalog"][doc["item"]]["name"],
            finding(entry), "Сверьте товар, партию и объём с независимым документом.",
            "bank", source, "issue" if mismatch else "ok" if entry else "review",
            group="internal", shipment=doc["payment"], invoice=doc["invoice"],
            lot=purchase(s, doc), evidence=True,
        )
    for t in s["tasks"].values():
        done = t["resolved"]
        auto(
            "task:" + t["id"],
            "Обращение · " + (t["invoice"] or t["id"]),
            t["reason"]
            if role == "bank" or t["type"] != "change"
            else "Изменение условий",
            ("Закрыто с опозданием" if t.get("closed", "") > t["due"] else "Закрыто")
            if done
            else "Ожидает решения",
            "Время на ответ в симуляторе — 48 часов. Откройте обращение и проверьте документы.",
            "bank",
            "Модель · 48 часов",
            "ok" if done else deadline(now, t["due"], "review"),
            "" if done else t["due"],
            "internal",
            page="tasks" if role == "bank" else "report",
        )
    if role == "bank":
        for i, (ids, item, why) in enumerate(signals(s, include_evidence=False)):
            auto(
                "signal:" + str(i),
                "Проверка закупки",
                ids + " · " + item,
                why,
                "Сопоставьте счета и основания закупки. Сигнал не означает нарушение.",
                "bank",
                "Анализ закупок",
                "review",
                group="internal",
                page="report",
            )
    order = list(STATES)
    return {
        "groups": GROUPS,
        "evidence_sources": EVIDENCE_SOURCES if role == "bank" else {},
        "states": STATES,
        "outcomes": {**OUTCOMES, "assign": "Поручение банка"},
        "queue": queue(rows.values()),
        "standard": SOURCES["standard"],
        "rows": sorted(
            rows.values(),
            key=lambda r: (
                order.index(r["state"]),
                r.get("next_due", r["until"]) or "z",
                not r.get("expiry"),
                r["title"],
            ),
        ),
    }


def export_checks(s, role):
    buf = io.StringIO()
    writer = csv.writer(buf, delimiter=";")
    writer.writerow(
        [
            "На дату МСК",
            "Роль",
            "Проверка",
            "Объект",
            "Раздел",
            "Основание",
            "Статус",
            "Срок проверки МСК",
            "Результат",
            "Сведения",
            "Источник",
            "УПД",
            "Партия",
            "Поставщик",
            "Счёт",
            "Ответственный",
            "Следующий шаг",
            "Поручение банка",
            "Срок поручения МСК",
        ]
    )
    for r in s["monitor"]["rows"]:
        writer.writerow(
            [
                safe(x)
                for x in (
                    local(s["time"]),
                    "Банк" if role == "bank" else "Фермер",
                    r["title"],
                    r["subject"],
                    GROUPS[r["group"]],
                    r["source"],
                    STATES[r["state"]],
                    local(r["until"]) if r["until"] else "",
                    r["fact"],
                    next(
                        (
                            h["note"]
                            for h in reversed(r.get("history", []))
                            if h["outcome"] != "assign"
                        ),
                        "",
                    ),
                    r.get("url", ""),
                    r.get("lot", {}).get("id", ""),
                    r.get("lot", {}).get("batch", ""),
                    r.get("lot", {}).get("seller", ""),
                    r.get("invoice", ""),
                    "Банк" if r.get("responsible", r["owner"]) == "bank" else "Фермер",
                    r.get("action", ""),
                    r.get("instruction", ""),
                    local(r["due"]) if r.get("due") else "",
                )
            ]
        )
    return "\ufeff" + buf.getvalue()
