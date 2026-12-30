"""Offline unit tests for the submission gate. These are not device evidence."""
from datetime import datetime, timedelta, timezone
import os
import re
import shutil
import socket
import subprocess
import tarfile
import unittest
from unittest.mock import patch
import runpy
from tempfile import TemporaryDirectory
import json
import music_acl
from pathlib import Path
from acceptance import CHECKS, check_desktop, desktop_entry, digest, fields, inventory, verify_record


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
                helper = stage / 'app/music_acl.py'
                self.assertEqual(digest(helper), digest(BASE / 'music_acl.py'))
                self.assertEqual(helper.stat().st_mode & 0o777, 0o644)
            file.write_text('stale')
            with self.assertRaisesRegex(ValueError, 'SHA-256'):
                native['stage_runtime']('arm', root, base / 'mixed', expected)

    def test_desktop_entry_survives_private_checkout_permissions(self):
        with TemporaryDirectory() as directory:
            base = Path(directory)
            source = base / 'fnos'
            shutil.copytree(BASE, source)
            for item in (source / 'app').rglob('*'):
                item.chmod(0o700 if item.is_dir() else 0o600)
            runtime = base / 'input'
            runtime.mkdir()
            file = runtime / 'server.mjs'
            file.write_text('current')
            stage_runtime = native['stage_runtime']
            with patch.dict(stage_runtime.__globals__, BASE=source):
                for platform in ('x86', 'arm'):
                    stage = base / platform
                    stage_runtime(platform, runtime, stage, {'server.mjs': digest(file)})
                    ui = stage / 'app/ui'
                    archive = base / 'fixture.tgz'
                    with tarfile.open(archive, 'w:gz') as inner:
                        inner.add(ui, arcname='ui')
                    modes = {}
                    with tarfile.open(archive, 'r|gz') as inner:
                        contents = inventory(inner, modes)
                    manifest = fields((stage / 'manifest').read_text())
                    icons = {name: digest(stage / name) for name in ('ICON.PNG', 'ICON_256.PNG')}
                    check_desktop(manifest, icons, contents, modes)
                    with self.assertRaisesRegex(ValueError, 'directory permissions'):
                        check_desktop(manifest, icons, contents, {**modes, 'ui': 0o700})
                    with self.assertRaisesRegex(ValueError, 'icon permissions'):
                        check_desktop(manifest, icons, contents, {**modes, 'ui/images/icon_64.png': 0o600})
                    config = json.loads((ui / 'config').read_text())
                    config['.url'][manifest['desktop_applaunchname']]['noDisplay'] = True
                    with self.assertRaisesRegex(ValueError, 'must be visible'):
                        desktop_entry(manifest, config)
                    with self.assertRaisesRegex(ValueError, 'launch entry'):
                        desktop_entry({**manifest, 'desktop_applaunchname': 'old.main'}, config)
            self.assertEqual((source / 'app/ui/config').stat().st_mode & 0o777, 0o600)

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


class MusicAclTest(unittest.TestCase):
    def test_root_authorization_and_read_only_profile(self):
        uid = 123
        grant = '<allow> uid:123 permset:rxaec inherit:self,file,dir'
        self.assertTrue(music_acl.authorized([grant], uid))
        for entries in ([], [grant.replace('123', '1234')], [grant.replace('rx', 'r')],
                        [grant.replace(',file', '')], [grant, '<deny> everyone permset:r']):
            self.assertFalse(music_acl.authorized(entries, uid))
        self.assertEqual([rule for rule, _ in music_acl.profile(uid, True)],
                         ['a:u:123:rxaec:sd', 'a:u:123:raec:f'])
        self.assertEqual(music_acl.profile(uid, False)[0][0], 'a:u:123:raec:s')

    def test_parser_rejects_deny_and_unexpected_format(self):
        def parsed(text):
            body = 'Type: Trim-ACL\n\x1b[1mTrimACL Aces:\x1b[0m\n' + text
            with patch.object(music_acl, 'command', return_value=body.encode()):
                return music_acl.rules(10)
        rows = music_acl.expected(123, True, 0)
        self.assertEqual(parsed('1 ' + rows[0] + '\n2 ' + rows[1]), rows)
        self.assertFalse(music_acl.authorized(parsed('1 <allow> uid:123 permset:rx inherit:self,file,dir\n'
                                                   '* <deny> everyone permset:r'), 123))
        with self.assertRaises(ValueError):
            parsed('2 <unknown>')

    def test_recursive_import_conflicts_and_undo(self):
        # Use real directories and descriptors. Model only the fnOS kernel/CLI boundary.
        with TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            album = root / 'album'
            denied = root / 'blocked'
            hidden = root / '.hidden'
            other = root / 'other'
            for folder in (album, denied, hidden, other):
                folder.mkdir()
            (denied / 'private.mp3').touch()
            (hidden / 'hidden.wav').touch()
            (other / 'readme.txt').touch()
            (other / 'link').symlink_to(denied)
            os.link(denied / 'private.mp3', other / 'duplicate.mp3')
            uid = 123
            rows = {p: music_acl.expected(uid, True, 0) for p in (album, denied, hidden, other)}
            rows[denied].insert(0, '<deny> everyone permset:rx')
            rows[root] = ['<allow> uid:123 permset:rx inherit:self,file,dir']
            data = dict(uid=uid, root=str(root), managed={})
            writes = []

            def run(undo=False):
                paths = {p.lstat().st_ino: p for p in [root, *root.rglob('*')]}
                def path(fd):
                    return paths[os.fstat(fd).st_ino]
                def command(fd, cli, action, *args):
                    self.assertEqual(cli, music_acl.TRIM)
                    p = path(fd)
                    writes.append(p)
                    if action == '-m':
                        rows[p].insert(-1, dict(music_acl.profile(uid, p.is_dir()))[args[0]])
                    else:
                        self.assertRegex(action, r'^-x[23]$')
                        rows[p].pop(int(action[-1])-1)
                def acl(fd):
                    return str(rows[path(fd)]) if path(fd) in rows else None
                with patch.object(os, 'O_PATH', getattr(os, 'O_PATH', 0), create=True), \
                     patch.object(os, 'readlink', lambda name: str(path(int(name.split('/')[-1])))), \
                     patch.multiple(music_acl, mount=lambda fd: 1, digest=acl, save=lambda _: None,
                                    rules=lambda fd: rows[path(fd)], command=command), \
                     music_acl.opened(root, True) as fd:
                    job = music_acl.Library(data, fd, undo)
                    job.visit(fd, str(root), 0)
                    self.assertEqual(job.counts['errors'], 0)
                    return job.counts

            self.assertEqual(run()['added'], 0)
            (album / 'track.FLAC').touch()
            self.assertEqual(run()['added'], 1)
            self.assertEqual(run()['added'], 0)
            lyric = album / 'track.lrc'
            lyric.touch()
            rows[lyric] = music_acl.expected(uid, False, 0)
            self.assertEqual(run()['added'], 1)
            self.assertEqual(writes, [album, album, lyric])
            # An owner withdrawing a child grant must never trigger a re-grant.
            rows[lyric] = music_acl.expected(uid, False, 0)
            self.assertEqual(run()['added'], 0)
            self.assertEqual(run(True)['restored'], 1)
            self.assertEqual(rows[album], music_acl.expected(uid, True, 0))
            self.assertEqual(writes, [album, album, lyric, album, album])


class AcceptanceTest(unittest.TestCase):
    def setUp(self):
        self.now = datetime.now(timezone.utc)
        self.meta = {'sha256': 'fixture', 'commit': 'fixture'}
        self.record = {'candidate': self.meta, 'built_at': self.now.isoformat(),
                       'fnos_version': 'fixture', 'checks': {
                           key: {'status': 'passed', 'at': self.now.isoformat(), 'evidence': 'fixture'}
                           for key in CHECKS}}

    def test_optional_port_checks_do_not_start_a_stopped_app(self):
        with TemporaryDirectory() as directory, socket.socket() as busy:
            root = Path(directory)
            (root / 'bin').mkdir()
            (root / 'bin/node').symlink_to(shutil.which('node'))
            busy.bind(('0.0.0.0', 0))
            (root / 'server/community').mkdir(parents=True)
            (root / 'server/community/server.mjs').touch()
            def configure(toggle, port, start=False):
                env = dict(PATH=os.environ['PATH'], TRIM_APPDEST=directory, TRIM_PKGVAR=directory,
                           TRIM_TEMP_LOGFILE=str(root / 'notice'), wizard_lan=toggle, wizard_port=port)
                cmd = [BASE / 'cmd/main', 'start'] if start else [BASE / 'cmd/config_callback']
                return subprocess.run(cmd, env=env).returncode
            port = str(busy.getsockname()[1])
            self.assertEqual(configure('off', port), 0)
            self.assertEqual(configure('on', '65536'), 1)
            self.assertIn('无效', (root / 'notice').read_text())
            self.assertEqual(configure('on', port), 1)
            self.assertIn('占用', (root / 'notice').read_text())
            self.assertEqual(configure('on', '507', start=True), 1)
            self.assertIn('无效', (root / 'notice').read_text())
            self.assertEqual(configure('on', port, start=True), 1)
            self.assertIn(port, (root / 'notice').read_text())
            self.assertFalse((root / 'cuesky.port').exists())
            busy.close()
            self.assertEqual(configure('on', port), 0)
            self.assertFalse((root / 'cuesky.pid').exists())

            # Capture precisely what the launcher passes to the server, then
            # exit before creating a socket. No user files or live instance.
            node = root / 'bin/node'
            node.unlink()
            node.write_text("""#!/bin/bash
printf '%s\n' "$CUESKY_MUSIC_DIRS" "$CUESKY_PHOTO_DIRS" "$CUESKY_FNOS_MUSIC_SELECTED" "$CUESKY_FNOS_PHOTO_SELECTED" "$CUESKY_FNOS_MUSIC_PENDING" "$CUESKY_FNOS_PHOTO_PENDING" > "$TRIM_PKGVAR/seen"
exit 1
""")
            node.chmod(0o700)
            parent = root.resolve() / 'media'
            music = parent / 'My Music'
            photo = root.resolve() / 'media2'
            music.mkdir(parents=True)
            photo.mkdir()
            (parent / 'link').symlink_to(photo)
            def check_media(grants, audio, images, expected):
                env = dict(PATH=os.environ['PATH'], TRIM_APPDEST=directory, TRIM_PKGVAR=directory,
                           TRIM_TEMP_LOGFILE=str(root / 'notice'), TRIM_DATA_ACCESSIBLE_PATHS=grants,
                           wizard_music_dir=str(audio), wizard_photo_dir=str(images))
                self.assertEqual(subprocess.run([BASE / 'cmd/main', 'start'], env=env).returncode, 1)
                self.assertEqual((root / 'seen').read_text().splitlines(), list(map(str, expected)))
                (root / 'seen').unlink()
            grants = f'{photo}:{parent}/'
            check_media(grants, '', '', [grants, grants, '', '', '', ''])
            check_media(grants, music, photo, [music, photo, 1, 1, '', ''])
            check_media(grants, music, '', [music, '', 1, '', '', ''])
            check_media(str(parent), music, photo, [music, '', 1, '', '', 1])
            check_media('', music, photo, ['', '', '', '', 1, 1])
            check_media(str(parent), parent / 'link', parent / '..' / 'media2', ['', '', '', '', 1, 1])
            check_media(str(parent), grants, '/', ['', '', '', '', 1, 1])
            check_media(str(parent / 'link'), parent / 'link', '', ['', '', '', '', 1, ''])
            check_media(str(parent / 'absent'), parent / 'absent', '', ['', '', '', '', 1, ''])
            music.chmod(0)
            try:
                check_media(str(music), music, '', [music, '', 1, '', '', ''])
                check_media(str(photo), music, '', ['', '', '', '', 1, ''])
            finally:
                music.chmod(0o700)

    def test_upgrade_notices_and_data_retention(self):
        root = Path(__file__).resolve().parent
        def wizard(name):
            steps = json.loads((root / 'wizard' / name).read_text())
            self.assertTrue(steps and all(step['stepTitle'] and step['items'] for step in steps))
            return [item for step in steps for item in step['items']]
        settings = wizard('config')
        toggle, port, notice, grants, music, photos, media = settings
        self.assertEqual([music['field'], photos['field']], ['wizard_music_dir', 'wizard_photo_dir'])
        self.assertIn('只读', grants['helpText'])
        self.assertIn('留空', media['helpText'])
        for field in [music, photos]:
            self.assertEqual((field['type'], field['initValue']), ('text', ''))
            pattern = re.compile(field['rules'][0]['pattern'])
            for value in ['', '/vol1/My Music', '/vol2/照片/']:
                self.assertTrue(pattern.fullmatch(value))
            for value in ['/', '音乐', '/vol1/Music:/vol2', '/vol1/Music\n']:
                self.assertFalse(pattern.fullmatch(value))
        self.assertEqual((toggle['type'], toggle['field'], toggle['initValue']), ('radio', 'wizard_lan', 'off'))
        self.assertEqual([item['value'] for item in toggle['options']], ['off', 'on'])
        self.assertEqual((port['type'], port['field'], port['initValue']), ('text', 'wizard_port', '18888'))
        self.assertTrue(port['rules'][0]['required'])
        self.assertIn('未加密', notice['helpText'])
        pattern = re.compile(port['rules'][1]['pattern'])
        for value in ['1023', '1024', '18888', '65535', '65536', '00808', '1+2345', '']:
            self.assertEqual(bool(pattern.fullmatch(value)), value in ('1024', '18888', '65535'))
        for name in ('install', 'upgrade'):
            rows = wizard(name)
            self.assertEqual(rows[-4:], [grants, music, photos, media])
            self.assertEqual(rows[-7:-5], [toggle, port])
            tips = rows[:-7] + rows[-5:-3] + rows[-1:]
            self.assertTrue(all(item['type'] == 'tips' and item['helpText'] for item in tips))
            text = ''.join(item['helpText'] for item in tips)
            self.assertIn('默认用户', text)
            self.assertIn('飞牛管理员', text)
            for term in (('隐私', '自动同步', '访客') if name == 'install' else ('备份', '原浏览器', '回退', '仅本机', '自动同步', '重新登录', '永久删除', '子账户', '清理相关本机数据')):
                self.assertIn(term, text)
        choices = [row for row in wizard('uninstall') if row.get('field') == 'wizard_data']
        self.assertEqual([item['initValue'] for item in choices], ['keep'])
        manifest = dict(line.split('=', 1) for line in (root / 'manifest').read_text().splitlines() if '=' in line)
        self.assertEqual(manifest['appname'], 'com.cliang.cuesky')
        self.assertEqual(manifest['desc'].split('<br>')[0], '把常用网站和 NAS 服务放在一个会随天气变化的导航主页上。动态壁纸随四季更替实时变化：春有新绿，夏有浓荫，秋叶渐染，冬有积雪；晴、雨、雪、雾、云量、风力与昼夜光影都取自你所在城市的实时天气，雨丝、飘雪、云雾和湖面反光跟着天气动起来。你可以分组收藏、一键搜索，还能在桌面添加日历、待办、音乐、照片、时钟和资讯热榜等小组件。收藏与设置保存在自己的 NAS 上，通过飞牛统一网关访问，不占用独立端口。')
        self.assertEqual(manifest['maintainer_url'], 'https://github.com/CliangL/CueSky')
        url = manifest['maintainer_url']
        # fnOS may strip markup when it shows a plain-text summary.
        self.assertEqual(manifest['desc'].split('<br>')[1],
                         f'GitHub：<a href="{url}" target="_blank" rel="noopener noreferrer">{url}</a>')
        sections = manifest['desc'].split('<br>')
        self.assertEqual(sections[2:4], ['QQ 交流群：1141538275', '更新说明'])
        notes = manifest['changelog'].strip().split('　')
        self.assertEqual(sections[4:], [line.replace('&', '&amp;') for line in notes])
        for index, note in enumerate(notes, 1):
            self.assertRegex(note, rf'^{index}\. .+')
        # Keep destructive migration warnings in the upgrade wizard, before consent.
        text = wizard('upgrade')[0]['helpText']
        self.assertIn('升级前请备份', text)
        self.assertIn('永久删除所有子账户', text)

    def test_single_desktop_requires_new_relogin_evidence(self):
        checks = self.record['checks']
        self.assertEqual(len(checks), 14)
        self.assertIn('desktop_icon', checks)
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
