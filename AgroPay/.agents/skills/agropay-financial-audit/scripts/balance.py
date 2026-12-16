"""Rebuild the two demo balances in kopecks from decisions and amounts."""
import csv
import sys
from decimal import Decimal
from collections import Counter

def money(s):
    x = Decimal(s) * 100
    if not x.is_finite() or x < 0 or x != int(x):
        sys.exit(f'Некорректная сумма {s}')
    return int(x)

with open(sys.argv[1], encoding='utf-8-sig', newline='') as f:
    rows = list(csv.DictReader(f, delimiter=';'))
demo = 'result' not in rows[0]
prefix = 'expected_' if demo else ''
print('Источник:', 'эталон CSV' if demo else 'фактическая выгрузка')
params = {r['id']: r for r in rows if r['record_type']=='PARAM'}
advance = money(params['ADV-AMOUNT']['amount_rub'])
maximum = money(params['SINGLE-CAP']['limit_rub'])
limits = {r['category']: money(r['limit_rub']) for r in rows if r['record_type']=='BUDGET'}
if sum(limits.values()) != advance or not 0 < maximum <= advance:
    sys.exit('Ошибка параметров')
paid, refunded, spent = {}, Counter(), Counter()
wallet = returned = 0
for case, size in [('MAIN',36),('REFUND',6)]:
    stream = sorted((r for r in rows if r['record_type'] in ('PAYMENT','EVENT')
                     and r['case_id']==case), key=lambda r:int(r['sequence']))
    if [int(r['sequence']) for r in stream] != list(range(1,size+1)):
        sys.exit(f'{case}: нарушена последовательность')
    if case == 'REFUND':
        wallet, spent, paid = snapshot
        returned = 0
    transfers = 0
    for r in stream:
        def require(ok, msg):
            if not ok:
                sys.exit(f"{case} {r['sequence']} {r['id']}: {msg}")
        event, cat = r['event_type'], r['category']
        if event == 'EXPIRE' and case == 'MAIN':
            snapshot = wallet, spent.copy(), paid.copy()
        if r[prefix+'result'] == 'ACCEPTED':
            amount = money(r['amount_rub'] or '0')
            if event == 'ISSUE':
                require(amount == advance and case=='MAIN', 'неверная выдача')
                wallet += amount
            elif event == 'PAY':
                require(0 < amount <= min(wallet, maximum, limits[cat]-spent[cat]), 'нарушен лимит')
                require(r['invoice_id'] not in [v['invoice_id'] for v in paid.values()], 'повтор счёта')
                paid[r['id']] = r
                wallet -= amount
                spent[cat] += amount
            elif event == 'REFUND':
                ref = r['input_ref']
                require(ref in paid and all(r[k]==paid[ref][k] for k in
                        ('supplier_id','category','invoice_id','item_id','unit')), 'неверный источник')
                refunded[ref] += amount
                require(0 < amount and refunded[ref] <= money(paid[ref]['amount_rub']), 'лишний возврат')
                require(Decimal(r['quantity'])*money(paid[ref]['unit_price_rub']) == amount, 'количество')
                spent[cat] -= amount
                wallet += amount
            elif event == 'RETURN_TO_BANK':
                transfers += 1
                require(amount == wallet and transfers == 1, 'ошибка возврата банку')
                returned += amount
                wallet = 0
        require(wallet == money(r[prefix+'wallet_rub']), 'баланс расходится')
        if r[prefix+'category_spent_rub'] != '':
            require(spent[cat] == money(r[prefix+'category_spent_rub']), 'расход статьи расходится')
        require(wallet + sum(spent.values()) + returned == advance, 'нарушен баланс')
    require(transfers==1 and wallet==0 and event=='CLOSE' and r[prefix+'result']=='ACCEPTED','нет закрытия')
    gross = sum(money(p['amount_rub']) for p in paid.values())
    delta = advance - gross + sum(refunded.values()) - returned - wallet
    require(delta==0,'расхождение с оплатами')
    print(case, 'выдано / оплаты / возврат товара / банку / баланс / разница, ₽')
    print(*(Decimal(v)/100 for v in (advance,gross,sum(refunded.values()),returned,wallet,delta)))
