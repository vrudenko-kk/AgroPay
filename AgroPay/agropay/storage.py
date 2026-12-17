import json
import sqlite3
from contextlib import contextmanager
from copy import deepcopy

from .domain import require, uid


def encode(x):
    return json.dumps(x, ensure_ascii=False, separators=(",", ":"))


class Store:
    def __init__(self, path):
        self.path = path
        with self.transaction() as db:
            db.executescript("""
            CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, parent TEXT, data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS events(run TEXT REFERENCES runs(id), n INTEGER, data TEXT NOT NULL,
                PRIMARY KEY(run,n));
            CREATE TABLE IF NOT EXISTS responses(run TEXT, advance TEXT, kind TEXT, key TEXT,
                fingerprint TEXT NOT NULL, n INTEGER, PRIMARY KEY(run,advance,kind,key),
                FOREIGN KEY(run,n) REFERENCES events(run,n));
            CREATE TABLE IF NOT EXISTS ledger(run TEXT, id TEXT, n INTEGER, kind TEXT,
                sender TEXT NOT NULL, recipient TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0),
                obligation TEXT, PRIMARY KEY(run,id), UNIQUE(run,n,kind), UNIQUE(run,obligation),
                FOREIGN KEY(run,n) REFERENCES events(run,n));
            """)

    @contextmanager
    def transaction(self):
        db = sqlite3.connect(self.path, timeout=15)
        db.row_factory = sqlite3.Row
        try:
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("BEGIN IMMEDIATE")
            yield db
            db.commit()
        finally:
            db.close()

    def create(self, initial=None, parent=None, mode="FREE", *, scenario=None):
        rid = uid()
        with self.transaction() as db:
            if parent:
                s = self.state(db, parent)
                s.update(step=0, origin_step=s["step"])
            else:
                s = deepcopy(initial)
            s.update(id=rid, mode=mode, parent=parent, scenario=scenario)
            db.execute("INSERT INTO runs VALUES(?,?,?)", (rid, parent, encode(s)))
            if parent:
                for table, fields in [
                    ("events", "n,data"),
                    ("responses", "advance,kind,key,fingerprint,n"),
                    ("ledger", "id,n,kind,sender,recipient,amount,obligation"),
                ]:
                    db.execute(
                        f"INSERT INTO {table} SELECT ?,{fields} FROM {table} WHERE run=?",
                        (rid, parent),
                    )
        return rid

    @staticmethod
    def state(db, rid):
        row = db.execute("SELECT data FROM runs WHERE id=?", (rid,)).fetchone()
        require(row, "Запуск не найден")
        return json.loads(row[0])

    @staticmethod
    def read(db, rid):
        events = [
            dict(json.loads(r[0]), run=rid)
            for r in db.execute(
                "SELECT data FROM events WHERE run=? ORDER BY n", (rid,)
            )
        ]
        ledger = [
            dict(r)
            for r in db.execute(
                "SELECT * FROM ledger WHERE run=? ORDER BY n,id", (rid,)
            )
        ]
        return events, ledger

    def runs(self):
        with self.transaction() as db:
            return [
                {
                    k: s.get(k)
                    for k in (
                        "id",
                        "mode",
                        "step",
                        "time",
                        "status",
                        "balance",
                        "parent",
                        "scenario",
                    )
                }
                for s in (
                    json.loads(r[0])
                    for r in db.execute("SELECT data FROM runs ORDER BY rowid DESC")
                )
            ]
