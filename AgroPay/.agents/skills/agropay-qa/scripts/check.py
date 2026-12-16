"""Validate the canonical AgroPay fixture and optionally compare actual JSON."""
import csv
import json
import sys
from decimal import Decimal
from pathlib import Path

root = Path(__file__).resolve().parents[4]
with (root / 'demo_data.csv').open(encoding='utf-8-sig', newline='') as f:
    rows = list(csv.DictReader(f, delimiter=';'))
if len(rows) != 271 or any(len(r) != 40 or None in r.values() for r in rows):
    sys.exit('Неверная структура CSV')
events = [r for r in rows if r['record_type'] in ('EVENT', 'PAYMENT')]
def key(r):
    return r['case_id'], int(r['sequence'])

keys = [(c, n) for c, size in [('MAIN', 36), ('REFUND', 6)] for n in range(1, size+1)]
if sorted(map(key, events)) != keys or len(set(r['id'] for r in events)) != 42:
    sys.exit('Нарушены ключи сценариев')
if len(sys.argv) == 1:
    print('Проверена структура CSV, 36 MAIN + 6 REFUND. Фактические результаты не проверялись.')
    sys.exit(0)
actual = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8-sig'), parse_float=Decimal)
if not isinstance(actual, list):
    sys.exit('Ожидается JSON-массив')
seen = {}
for r in actual:
    if key(r) in seen or key(r) not in keys:
        sys.exit(f'Повтор или лишний шаг {key(r)}')
    seen[key(r)] = r
bad = 0
for row in sorted(events, key=key):
    got = seen.get(key(row), {})
    errors = []
    for field in ('id','result','reason_code','wallet_rub','category_spent_rub'):
        value = row[field if field in ('id','reason_code') else 'expected_'+field]
        if value == '' and field == 'category_spent_rub':
            continue
        fact = got.get(field)
        try:
            same = Decimal(value) == Decimal(str(fact)) if field.endswith('_rub') else fact == value
        except ArithmeticError:
            same = False
        if not same:
            errors.append(f'{field}: ожидалось {value}, получено {fact}')
    if errors:
        bad += 1
        print(key(row), row['id'], ', '.join(errors))
print(f'Совпало {42-bad}/42')
sys.exit(int(bad != 0))
