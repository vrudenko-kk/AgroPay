"""Boundary times and confirmation of payments entered without an invoice number."""
import json
import tempfile
import unittest
from copy import deepcopy
from datetime import datetime, timedelta
from pathlib import Path

from agropay.engine import Engine
from agropay.import_csv import Fixture
from agropay.storage import Store
from agropay.web import App, visible


class Review(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.f = Fixture()
        self.e = Engine(Store(Path(folder.name) / 'review.sqlite'), self.f)
        self.start = self.f.initial['policy']['start']
        self.end = self.f.initial['policy']['end']
        self.owner = self.f.initial['owner']
        self.run_id = self.e.create(active=True)

    def test_invoice_before_and_at_issue(self):
        c = self.f.stream['MAIN'][9].payload()
        d = self.f.initial['invoices'][c['invoice']]
        before = (datetime.fromisoformat(d['time']) - timedelta(seconds=1)).isoformat()
        self.e.tick(self.run_id, before)
        s = self.e.read(self.run_id)
        for role in ('farmer', 'bank', 'supplier'):
            view = visible(deepcopy(s), role, d['seller'])
            self.assertNotIn(d['id'], view['invoices'])
            self.assertNotIn('INV-T020', view['invoices'])
            self.assertNotEqual(view.get('suggested'), d['id'])
        for preview in (True, False):
            result = self.e.execute(self.run_id, c, 'farmer', self.owner, preview=preview)
            self.assertEqual(result['code'], 'INVOICE_FUTURE')
            self.assertEqual(result['postings'], [])
            self.assertEqual(self.e.read(self.run_id)['ledger'], s['ledger'])
        self.e.tick(self.run_id, d['time'])
        paid = self.e.execute(self.run_id, dict(c, id='new', key='new'), 'farmer', self.owner)
        self.assertEqual(paid['code'], 'OK')
        self.assertEqual(paid['after'], s['balance'] - d['amount'])

    def test_boundary_priority(self):
        cmd = self.f.stream['MAIN'][34].payload()
        attempt = self.e.execute(self.run_id, cmd, 'farmer', self.owner, preview=True)
        self.assertEqual(attempt['code'], 'INVOICE_FUTURE')
        self.e.tick(self.run_id, self.end)
        expired = self.e.execute(self.run_id, cmd, 'farmer', self.owner)
        self.assertEqual(expired['code'], 'EXPIRED')
        self.assertFalse(expired['postings'])

    def test_expired_draft(self):
        for delay in (0, 1, 86400):
            end = (datetime.fromisoformat(self.end) + timedelta(seconds=delay)).isoformat()
            for signed in (True, False):
                rid = self.e.create()
                consent = dict(kind='SIGN', version=self.f.initial['policy']['version'])
                if signed:
                    self.assertEqual(self.e.execute(rid, consent, 'farmer', self.owner)['code'], 'OK_SIGN')
                self.e.tick(rid, end)
                if not signed:
                    self.assertEqual(self.e.execute(rid, consent, 'farmer', self.owner)['code'], 'EXPIRED')
                self.assertEqual(self.e.execute(rid, dict(kind='ISSUE'), 'bank')['code'], 'EXPIRED')
                s = self.e.read(rid)
                self.assertEqual((s['status'], s['signed'], s['balance']), ('DRAFT', signed, 0))
                self.assertEqual(s['ledger'], [])
                self.assertEqual(s['audit']['errors'], [])

    def live(self):
        self.now = self.start
        self.app = App(self.e, clock=lambda: self.now)
        self.session = [self.run_id, 'farmer', self.owner]
        self.manual = dict(kind='PAY', key='match', seller='D01', inn='0000000018',
                           cat='SEEDS', amount='280000', version=2)
        self.app.handle(self.session, '/api/state', {})

    def request(self, action='preview', **change):
        data = dict(self.manual, role='farmer', run=self.run_id, action=action)
        data.update(change)
        return json.loads(self.app.handle(self.session, '/api/action', data))['event']

    def test_match_and_confirm(self):
        self.live()
        ledger = self.e.read(self.run_id)['ledger']
        self.manual.pop('version')
        e = self.request()
        self.manual['version'] = e['version']
        self.assertEqual((e['code'], e['invoice'], e['revision']), ('OK','INV-P001',1))
        self.assertEqual(e['document']['lines'][0]['qty'], '10')
        self.assertEqual(self.e.read(self.run_id)['ledger'], ledger)
        self.assertEqual(self.request('execute',key='skip')['code'], 'DOC_CONFIRM_REQUIRED')
        self.assertEqual(self.e.read(self.run_id)['ledger'], ledger)
        exact = dict(invoice=e['invoice'], revision=e['revision'], address=e['address'])
        self.assertEqual(self.request('execute', **exact)['after'], 142000000)
        self.assertEqual(self.request('execute', **exact)['code'], 'IDEMPOTENT_REPLAY')
        self.assertEqual(self.request(key='again')['code'], 'DOC_MISSING')
        self.assertEqual(len(self.e.read(self.run_id)['ledger']), len(ledger)+1)

    def test_match_scope_ambiguity_and_document_version(self):
        self.live()
        def add(r):
            docs = r.s['invoices']
            d = docs['INV-P001']
            for name, changes in [('foreign',dict(owner='OTHER')), ('next',dict(time=self.end)),
                                  ('bad',dict(address='wrong')), ('second',dict(version=3))]:
                docs[name] = dict(d, id=name, **changes)
        self.e.run(self.run_id, add)
        self.assertEqual(self.request(amount='12345')['code'], 'DOC_MISSING')
        self.assertEqual(self.request(amount='252000')['code'], 'DOC_MISSING')
        self.assertEqual(self.request(inn='123')['code'], 'RECIPIENT_MISMATCH')
        self.assertEqual(self.request(address='another')['code'], 'RECIPIENT_MISMATCH')
        e = self.request()
        self.assertEqual(e['code'], 'DOC_AMBIGUOUS')
        self.assertEqual(set(e['matches']), {'INV-P001', 'second'})
        self.assertEqual(self.request(invoice='second',revision=3,address='DEMO-D01')['code'],'OK')
        self.e.run(self.run_id, lambda r: r.s['invoices']['second'].update(version=4))
        stale = self.request('execute', invoice='second', revision=3, address='DEMO-D01')
        self.assertEqual(stale['code'],'INVOICE_MISMATCH')
        self.assertFalse(self.e.read(self.run_id)['paid'])

    def test_match_rechecks_before_execution(self):
        self.live()
        e = self.request()
        self.assertEqual(e['code'], 'OK')
        self.e.execute(self.run_id, dict(kind='REVOKE_SUPPLIER',seller='D01',note='Аудит'),'bank')
        declined = self.request('execute',invoice=e['invoice'], revision=e['revision'],address=e['address'])
        self.assertEqual(declined['code'],'SUPPLIER_REVOKED')
        self.assertFalse(declined['postings'])

    def test_future_request_and_foreign_document(self):
        self.live()
        future = self.request('execute', kind='REQUEST', invoice='INV-P002', note='Изменить лимит')
        self.assertEqual(future['code'], 'INVOICE_FUTURE')
        self.assertIsNone(future['document'])
        self.assertFalse(self.e.read(self.run_id)['tasks'])
        self.e.run(self.run_id, lambda r: r.s['invoices']['INV-P001'].update(owner='OTHER'))
        self.assertEqual(self.request(key='manual')['code'], 'DOC_MISSING')
        explicit = self.request(key='explicit',invoice='INV-P001',address='DEMO-D01')
        self.assertEqual(explicit['code'], 'INVOICE_MISMATCH')
        self.assertIsNone(explicit['document'])
