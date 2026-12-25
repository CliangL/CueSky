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
            for term in (('隐私', '自动同步', '访客') if name == 'install' else ('备份', '原浏览器', '回退', '仅本机', '自动同步')):
                self.assertIn(term, text)
        choices = [row for row in wizard('uninstall') if row.get('field') == 'wizard_data']
        self.assertEqual([item['initValue'] for item in choices], ['keep'])
        manifest = dict(line.split('=', 1) for line in (root / 'manifest').read_text().splitlines() if '=' in line)
        self.assertEqual(manifest['appname'], 'com.cliang.cuesky')
        self.assertEqual(manifest['desc'].split('<br>')[0], '把常用网站和 NAS 服务放在一个会随天气变化的导航主页上。动态壁纸随四季更替实时变化：春有新绿，夏有浓荫，秋叶渐染，冬有积雪；晴、雨、雪、雾、云量、风力与昼夜光影都取自你所在城市的实时天气，雨丝、飘雪、云雾和湖面反光跟着天气动起来。你可以分组收藏、一键搜索，还能在桌面添加日历、待办、音乐、照片、时钟和资讯热榜等小组件。收藏与设置保存在自己的 NAS 上，通过飞牛统一网关访问，不占用独立端口。基于 CueSky 0.1.1。')
        self.assertEqual(manifest['maintainer_url'], 'https://github.com/CliangL/CueSky')
        url = manifest['maintainer_url']
        # fnOS may strip markup when it shows a plain-text summary.
        self.assertEqual(manifest['desc'].split('<br>')[1],
                         f'GitHub：<a href="{url}" target="_blank" rel="noopener noreferrer">{url}</a>')
        self.assertIn('QQ 交流群：1141538275', manifest['desc'])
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
