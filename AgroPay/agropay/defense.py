"""Render the rehearsal only for the exact data set covered by the speech."""

import json
from base64 import b64encode
from hashlib import sha256
from pathlib import Path

from .notebook import save_notebook

ROOT = Path(__file__).resolve().parents[1]
SOURCE = "d6c6985727e238eb13a134bc412cc417c58153893d15e1cc13ea889d5f92796c"


def speech():
    paragraphs = (ROOT / "docs/speech.txt").read_text(encoding="utf-8").strip().split("\n\n")
    if len(paragraphs) != 9 or not all(p.strip() for p in paragraphs):
        raise ValueError("Для защиты нужны девять непустых абзацев")
    return paragraphs


def render(data, standalone):
    template = (ROOT / "agropay/defense.html").read_text(encoding="utf-8")
    css = (ROOT / "static/defense.css").read_text(encoding="utf-8")
    if standalone:
        for name in ("latin", "cyrillic"):
            font = (ROOT / f"static/{name}.woff2").read_bytes()
            embedded = "data:font/woff2;base64," + b64encode(font).decode()
            css = css.replace(f"/static/{name}.woff2", embedded)
        js = (ROOT / "static/defense.js").read_text(encoding="utf-8")
        template = template.replace("@@CODE@@", js)
    else:
        template = template.replace('href="data:,"', 'href="/static/favicon.svg"').replace(
            '<script id="presentation">@@CODE@@</script>',
            '<script src="/static/defense.js"></script>',
        )
    raw = json.dumps(data, ensure_ascii=False).replace("<", r"\u003c")
    return template.replace("@@STYLE@@", css).replace("@@DATA@@", raw)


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
        "speech": speech(),
        "source": SOURCE,
    }
    destination.write_text(render(data, standalone=True), encoding="utf-8")


def browser_page(source):
    """Server keeps its regular self-only script policy. The file version is self-contained."""
    artifact = ROOT / "artifacts/defense.html"
    if (
        not artifact.is_file()
        or sha256(Path(source).read_bytes()).hexdigest() != SOURCE
    ):
        return None
    html = artifact.read_text(encoding="utf-8")
    # Older verified bundles supply the facts. Use this checkout's script and notes.
    start, marker, _ = html.partition('<script id="presentation">')
    if not marker:
        return None
    raw = start.partition('id="data">')[2].partition("</script>")[0]
    try:
        data = json.loads(raw)
    except ValueError:
        return None
    if not isinstance(data, dict) or data.get("source") != SOURCE or data.get("verified") != 42:
        return None
    try:
        data["speech"] = speech()
    except (OSError, ValueError):
        return None
    return render(data, standalone=False)
