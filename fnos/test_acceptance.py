"""Offline unit tests for the submission gate. These are not device evidence."""
from datetime import datetime, timedelta, timezone
import unittest
import runpy
from tempfile import TemporaryDirectory
import json
from pathlib import Path
from acceptance import CHECKS, digest, verify_record


BASE = Path(__file__).resolve().parent
native = runpy.run_path(str(BASE / 'build-native.py'))


class RuntimeTest(unittest.TestCase):
    def test_runtime_refuses_mixed_or_unlisted_assets(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            file = root / 'server.mjs'
            file.write_text('current')
            expected = {'server.mjs': digest(file)}
            check = native['check_runtime']
            check(root, expected)
            file.write_text('older')
            with self.assertRaisesRegex(ValueError, 'SHA-256'):
                check(root, expected)
            file.unlink()
            with self.assertRaisesRegex(ValueError, 'inventory'):
                check(root, expected)
            file.write_text('current')
            extra = root / 'old'
            extra.write_text('unused')
            with self.assertRaisesRegex(ValueError, 'inventory'):
                check(root, expected)
            extra.unlink()
            extra.symlink_to(file)
            with self.assertRaisesRegex(ValueError, 'Linked'):
                check(root, expected)
            extra.unlink()
            extra.hardlink_to(file)
            with self.assertRaisesRegex(ValueError, 'Special'):
                check(root, expected)

    def test_gateway_inventory_tracks_the_actual_image_recipe(self):
        with TemporaryDirectory() as directory:
            src = Path(directory).resolve()
            (src / 'fnos').mkdir()
            recipe = src / 'fnos/Dockerfile'
            text = (BASE / 'Dockerfile').read_text()
            recipe.write_text(text)
            for row in text.splitlines():
                if row.startswith('COPY --from=build /app/'):
                    for name in row.split()[2:-1]:
                        target = src / name.removeprefix('/app/')
                        if target.name in ('sky', 'dist'):
                            target.mkdir()
                        else:
                            target.parent.mkdir(exist_ok=True, parents=True)
                            target.write_text(name)
            for name in ['dist/index.html', 'dist/_worker.js', 'sky/scene.js']:
                (src / name).write_text(name)
            inventory = native['expected_runtime']
            expected = inventory(src)
            self.assertEqual(expected['community/server.mjs'], digest(src / 'community/server.mjs'))
            self.assertEqual(expected['sky/scene.js'], digest(src / 'sky/scene.js'))
            self.assertEqual(expected['bundled/alpine.cuesky'], native['ALPINE'])
            for bad in [text.replace('/app/dist ./dist', '/app/dist ./other'),
                        text.replace('COPY --from=build /delivery/ ./', ''),
                        text.replace('/app/community/server.mjs ', ''),
                        text.replace('/app/sky ', '/app/../sky ')]:
                with self.subTest(change=bad[:12]):
                    recipe.write_text(bad)
                    with self.assertRaises(ValueError):
                        inventory(src)

    def test_native_staging_uses_the_requested_platform_and_exact_files(self):
        with TemporaryDirectory() as directory:
            base = Path(directory)
            root = base / 'input'
            root.mkdir()
            file = root / 'server.mjs'
            file.write_text('current')
            expected = {'server.mjs': digest(file)}
            for platform in ('x86', 'arm'):
                stage = base / platform
                dest, app, version = native['stage_runtime'](platform, root, stage, expected)
                manifest = (stage / 'manifest').read_text().splitlines()
                self.assertEqual(app, 'com.cliang.cuesky')
                self.assertIn('version=' + version, manifest)
                self.assertEqual([s for s in manifest if s.startswith('platform=')], ['platform=' + platform])
                self.assertEqual((dest / 'server.mjs').read_bytes(), file.read_bytes())
            file.write_text('stale')
            with self.assertRaisesRegex(ValueError, 'SHA-256'):
                native['stage_runtime']('arm', root, base / 'mixed', expected)

    def test_installer_number_and_both_examples(self):
        versions = [line[8:] for line in (BASE / 'manifest').read_text().splitlines()
                    if line.startswith('version=')]
        self.assertEqual(len(versions), 1)
        number = versions[0]
        self.assertRegex(number, r'^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$')
        guide = (BASE / 'README.md').read_text()
        self.assertIn('候选升级序号 ' + number, guide)
        for platform in native['RUNTIMES']:
            self.assertIn(f'CueSky-{number}-{platform}.fpk', guide)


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
            self.assertIn('默认用户', text)
            self.assertIn('飞牛管理员', text)
            for term in (('隐私', '自动同步', '访客') if name == 'install' else ('备份', '原浏览器', '回退', '仅本机', '自动同步', '重新登录', '永久删除', '子账户', '清理相关本机数据')):
                self.assertIn(term, text)
        choices = [row for row in wizard('uninstall') if row.get('field') == 'wizard_data']
        self.assertEqual([item['initValue'] for item in choices], ['keep'])
        manifest = dict(line.split('=', 1) for line in (root / 'manifest').read_text().splitlines() if '=' in line)
        self.assertEqual(manifest['appname'], 'com.cliang.cuesky')
        self.assertEqual(manifest['desc'].split('<br>')[0], '把常用网站和 NAS 服务放在一个会随天气变化的导航主页上。动态壁纸随四季更替实时变化：春有新绿，夏有浓荫，秋叶渐染，冬有积雪；晴、雨、雪、雾、云量、风力与昼夜光影都取自你所在城市的实时天气，雨丝、飘雪、云雾和湖面反光跟着天气动起来。你可以分组收藏、一键搜索，还能在桌面添加日历、待办、音乐、照片、时钟和资讯热榜等小组件。收藏与设置保存在自己的 NAS 上，通过飞牛统一网关访问，不占用独立端口。基于 CueSky 0.1.2。')
        self.assertEqual(manifest['maintainer_url'], 'https://github.com/CliangL/CueSky')
        url = manifest['maintainer_url']
        # fnOS may strip markup when it shows a plain-text summary.
        self.assertEqual(manifest['desc'].split('<br>')[1],
                         f'GitHub：<a href="{url}" target="_blank" rel="noopener noreferrer">{url}</a>')
        self.assertIn('QQ 交流群：1141538275', manifest['desc'])
        self.assertIn('备份', manifest['changelog'])
        self.assertIn('升级前', manifest['changelog'])
        self.assertIn('永久删除子账户', manifest['changelog'])

    def test_single_desktop_requires_new_relogin_evidence(self):
        checks = self.record['checks']
        self.assertEqual(len(checks), 13)
        checks['member_desktop_relogin'] = checks.pop('default_desktop_relogin')
        with self.assertRaisesRegex(ValueError, 'default_desktop_relogin'):
            verify_record(self.record, self.meta, self.now)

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
