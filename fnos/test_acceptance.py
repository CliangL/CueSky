"""Offline unit tests for the submission gate. These are not device evidence."""
from datetime import datetime, timedelta, timezone
import unittest
import json
from pathlib import Path
from acceptance import CHECKS, verify_record


class AcceptanceTest(unittest.TestCase):
    def setUp(self):
        self.now = datetime.now(timezone.utc)
        self.meta = {'sha256': 'fixture', 'commit': 'fixture'}
        self.record = {'candidate': self.meta, 'built_at': self.now.isoformat(),
                       'fnos_version': 'fixture', 'checks': {
                           key: {'status': 'passed', 'at': self.now.isoformat(), 'evidence': 'fixture'}
                           for key in CHECKS}}

    def test_upgrade_notices_and_data_retention(self):
        root = Path(__file__).resolve().parent
        def wizard(name):
            steps = json.loads((root / 'wizard' / name).read_text())
            self.assertTrue(steps and all(step['stepTitle'] and step['items'] for step in steps))
            return [item for step in steps for item in step['items']]
        for name in ('install', 'upgrade'):
            rows = wizard(name)
            self.assertTrue(all(item['type'] == 'tips' and item['helpText'] for item in rows))
            text = ''.join(item['helpText'] for item in rows)
            for term in (('隐私', '同步') if name == 'install' else ('备份', '原浏览器', '回退', '仅本机')):
                self.assertIn(term, text)
        choices = [row for row in wizard('uninstall') if row.get('field') == 'wizard_data']
        self.assertEqual([item['initValue'] for item in choices], ['keep'])
        manifest = dict(line.split('=', 1) for line in (root / 'manifest').read_text().splitlines() if '=' in line)
        self.assertEqual(manifest['appname'], 'com.cliang.cuesky')
        self.assertIn('访客', manifest['desc'])
        self.assertIn('备份', manifest['changelog'])
        self.assertIn('升级前', manifest['changelog'])

    def test_exact_candidate(self):
        verify_record(self.record, self.meta, self.now)
        for key in self.meta:
            with self.assertRaises(ValueError):
                verify_record(self.record, {**self.meta, key: 'changed'}, self.now)

    def test_expired(self):
        with self.assertRaises(ValueError):
            verify_record(self.record, self.meta, self.now + timedelta(days=31))

    def test_incomplete(self):
        for key in CHECKS:
            with self.subTest(key=key):
                item = self.record['checks'].pop(key)
                with self.assertRaises(ValueError):
                    verify_record(self.record, self.meta, self.now)
                self.record['checks'][key] = item
        for change in ({'status': 'pending'}, {'status': 'failed'}, {'evidence': ''},
                       {'at': (self.now - timedelta(hours=1)).isoformat()}):
            self.record['checks']['signature_install'] = {**item, **change}
            with self.assertRaises(ValueError):
                verify_record(self.record, self.meta, self.now)


if __name__ == '__main__':
    unittest.main()
