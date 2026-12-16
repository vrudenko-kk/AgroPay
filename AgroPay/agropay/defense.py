"""Render the rehearsal only for the exact data set covered by the speech."""

import json
from hashlib import sha256
from pathlib import Path

from .notebook import save_notebook

ROOT = Path(__file__).resolve().parents[1]
SOURCE = "d6c6985727e238eb13a134bc412cc417c58153893d15e1cc13ea889d5f92796c"


def save_defense(path, folder, audits, comparisons, policy, passed):
    destination = folder / "defense.html"
    if not passed or sha256(Path(path).read_bytes()).hexdigest() != SOURCE:
        if destination.exists():
            destination.write_text(
                '<meta charset="utf-8">Нет подтверждённого прогона для этого набора.',
                encoding="utf-8",
            )
        return
    save_notebook(folder, path, policy)
    events = {}
    for case in audits:
        rows = json.loads((folder / f"{case}-events.json").read_text(encoding="utf-8"))
        for event in rows:
            if event["case"] == case or event["kind"] == "DELIVERY_CORRECTION":
                events[event["id"]] = {
                    k: event[k]
                    for k in (
                        "kind",
                        "time",
                        "before",
                        "after",
                        "amount",
                        "qty",
                        "code",
                        "seller",
                        "text",
                        "invoice",
                        "category_spent",
                        "postings",
                    )
                }
    data = {
        "events": events,
        "audit": audits,
        "policy": policy,
        "verified": len(comparisons),
        "speech": (ROOT / "docs/speech.txt")
        .read_text(encoding="utf-8")
        .strip()
        .split("\n\n"),
        "source": SOURCE,
    }
    raw = json.dumps(data, ensure_ascii=False).replace("<", r"\u003c")
    template = (ROOT / "agropay/defense.html").read_text(encoding="utf-8")
    css = (ROOT / "static/defense.css").read_text(encoding="utf-8")
    js = (ROOT / "static/defense.js").read_text(encoding="utf-8")
    destination.write_text(
        template.replace("@@STYLE@@", css)
        .replace("@@CODE@@", js)
        .replace("@@DATA@@", raw),
        encoding="utf-8",
    )


def browser_page(source):
    """Server keeps its regular self-only script policy. The file version is self-contained."""
    artifact = ROOT / "artifacts/defense.html"
    if (
        not artifact.is_file()
        or sha256(Path(source).read_bytes()).hexdigest() != SOURCE
    ):
        return None
    html = artifact.read_text(encoding="utf-8")
    start, marker, _ = html.partition('<script id="presentation">')
    if not marker or SOURCE not in start:
        return None
    start = start.replace('href="data:,"', 'href="/static/favicon.svg"')
    return start + '<script src="/static/defense.js"></script></body></html>'
