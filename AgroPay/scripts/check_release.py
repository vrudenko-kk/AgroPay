"""Run from AgroPay with Python 3.11+. Keep fresh evidence outside the checkout."""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from collections import Counter
from pathlib import Path
from urllib.request import ProxyHandler, build_opener

ROOT = Path(__file__).resolve().parents[1]
SKILLS = Path(".agents/skills")
CHECK = SKILLS / "agropay-qa/scripts/check.py"
BALANCE = SKILLS / "agropay-financial-audit/scripts/balance.py"


def run(*args, tests=False):
    print("+", *args, flush=True)
    result = subprocess.run(
        args, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        encoding="utf-8", env={**os.environ, "PYTHONIOENCODING": "utf-8"}, timeout=180,
    )
    if result.returncode:
        print(result.stdout)
        raise RuntimeError(f"{args[0]} завершился с кодом {result.returncode}")
    if tests:
        count = re.search(r"^Ran (\d+) tests? in ", result.stdout, re.M)
        if not count or not int(count[1]):
            raise RuntimeError("Не обнаружены тесты unittest")
        print(f"Тестов unittest — {count[1]}", result.stdout.strip().splitlines()[-1])
    else:
        print(result.stdout.strip())
    return result.stdout


def check_exports(folder):
    def load(name):
        return json.loads((folder / name).read_text(encoding="utf-8"))

    actual = load("actual.json")
    if Counter(row["case_id"] for row in actual) != {"MAIN": 36, "REFUND": 6}:
        raise ValueError("Нужны 36 MAIN и 6 REFUND")
    audit = load("audit.json")
    if set(audit) != {"MAIN", "REFUND"}:
        raise ValueError("Нужны оба отчёта")
    for case, returned, refunds in [("MAIN", 14150000, 0), ("REFUND", 15810000, 1660000)]:
        expected = dict(issued=170000000, gross=155850000, refunds=refunds,
                        returned=returned, balance=0, delta=0, errors=[])
        for field, value in expected.items():
            if audit[case][field] != value:
                raise ValueError(f"{case} {field}: {audit[case][field]} вместо {value}")

    html = (folder / "defense.html").read_text(encoding="utf-8")
    script = (ROOT / "static/defense.js").read_text(encoding="utf-8")
    if not script.strip() or f'<script id="presentation">{script}</script>' not in html:
        raise ValueError("Нет встроенного сценария защиты")
    required = ('id="slide"', 'id="pause"', 'id="next"', 'id="elapsed"', 'id="notes"')
    if (
        any(marker not in html for marker in required)
        or "@@" in html
        or "/static/" in html
        or html.count("data:font/woff2;base64,") != 2
    ):
        raise ValueError("Неполный автономный HTML")
    data = json.loads(html.partition('id="data">')[2].partition("</script>")[0])
    notes = (ROOT / "docs/speech.txt").read_text(encoding="utf-8").strip().split("\n\n")
    if data["audit"] != audit or data["verified"] != 42 or len(notes) != 9 or data["speech"] != notes:
        raise ValueError("Показ расходится с аудитом или текстом выступления")
    events = data["events"]
    for row in actual:
        if events[row["id"]]["code"] != row["reason_code"]:
            raise ValueError(f"В показе неверный код {row['id']}")
    if (
        events["R002"]["code"] != "REFUND_EXCEEDS_ORIGINAL"
        or events["R002"]["postings"]
        or int(events["R001"]["qty"]) != 200
        or events["R001"]["amount"] != 200 * 8300
    ):
        raise ValueError("Нарушена сверка возврата топлива")


def browser(qa, engine, port):
    # The HTTP export reads artifacts relative to the installed application.
    server = qa / engine
    server.mkdir()
    for name in ("agropay", "static"):
        shutil.copytree(ROOT / name, server / name, ignore=shutil.ignore_patterns("__pycache__"))
    (server / "docs").mkdir()
    shutil.copy(ROOT / "docs/speech.txt", server / "docs")
    shutil.copy(ROOT / "demo_data.csv", server)
    shutil.copytree(qa / "verify", server / "artifacts")
    log = server / "server.log"
    with log.open("w", encoding="utf-8") as output:
        proc = subprocess.Popen(
            [sys.executable, "-m", "agropay", "serve", "--port", str(port),
             "--db", str(server / "qa.sqlite")],
            cwd=server, stdout=output, stderr=subprocess.STDOUT,
            env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        )
        try:
            for _ in range(150):
                status = log.read_text(encoding="utf-8")
                if proc.poll() is not None:
                    raise RuntimeError(f"Сервер остановлен при запуске\n{status}")
                match = re.search(r"^AgroPay http://127\.0\.0\.1:(\d+)/", status, re.M)
                if match:
                    break
                time.sleep(0.1)
            else:
                raise RuntimeError(f"Сервер не запустился, см. {log}")
            url = f"http://127.0.0.1:{match[1]}/export/defense.html"
            with build_opener(ProxyHandler({})).open(url, timeout=5) as response:
                if b'/static/defense.js' not in response.read():
                    raise RuntimeError("Сервер не отдал показ")
            result = run("node", "tests/pitch.cjs", qa / "pitch", match[1], engine,
                         qa / "verify/defense.html")
            if f"PASS pitch {engine}" not in result.splitlines():
                raise RuntimeError(f"Нет подтверждения запуска {engine}")
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=("chromium", "webkit", "both"))
    parser.add_argument("--port", type=int, default=0, help="0 выбирает свободный порт")
    args = parser.parse_args()
    qa = Path(tempfile.mkdtemp(prefix="agropay-"))
    print(f"QA={qa}", flush=True)
    folder = qa / "verify"
    python = sys.executable
    run(python, CHECK)
    run(python, BALANCE, "demo_data.csv")
    run(python, "-m", "unittest", "discover", "-s", "tests", "-v", tests=True)
    run(python, "-m", "agropay", "verify", "--input", "demo_data.csv", "--out", folder)
    run(python, CHECK, folder / "actual.json")
    run(python, BALANCE, folder / "actual.csv")
    run(python, "tests/audit_exports.py", folder)
    check_exports(folder)
    print("42/42 · Проверены структура автономного HTML и обе сверки")
    if args.browser:
        for engine in ("chromium", "webkit") if args.browser == "both" else (args.browser,):
            browser(qa, engine, args.port)
    else:
        print("Браузеры пропущены. Для запуска укажите --browser chromium, webkit или both.")
    print("Пройдены все выбранные проверки.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, KeyError, TypeError, subprocess.SubprocessError) as error:
        sys.exit(f"Проверка релиза остановлена: {error}")
