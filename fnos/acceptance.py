"""Validate candidate integrity and require per-architecture fnOS acceptance before staging."""
import argparse
import base64
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import shutil
import ssl
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
CHECKS = (
    'isolated_socket', 'signature_install', 'desktop_icon', 'gateway_http', 'gateway_https',
    'admin_setup_login', 'nonadmin_denied', 'default_desktop_relogin',
    'music_grant_revoke', 'wallpaper_check', 'stop_restart',
    'upgrade_preserves_data', 'backup_restore', 'uninstall_keep_and_remove',
)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def revision():
    def git(*args):
        return subprocess.check_output(['git', *args], cwd=ROOT, text=True).strip()
    require(not git('status', '--porcelain', '--untracked-files=all'), 'Use a clean, reviewed Git checkout')
    return git('rev-parse', 'HEAD')


def fields(text):
    return {k.strip(): v.strip() for line in text.splitlines() if '=' in line
            for k, v in [line.split('=', 1)]}


def identity(platform):
    manifest = fields((ROOT / 'fnos/manifest').read_text())
    return {'appname': 'com.cliang.cuesky', 'version': manifest['version'], 'platform': platform}


def desktop_entry(manifest, ui):
    entry = manifest['appname'] + '.main'
    require(manifest.get('desktop_uidir') == 'ui' and manifest.get('desktop_applaunchname') == entry,
            'Invalid desktop launch entry')
    config = ui['.url'][entry]
    require(config.get('title') == 'CueSky' and config.get('icon') == 'images/icon_{0}.png' and
            config.get('type') == 'url' and config.get('allUsers') is True and
            config.get('noDisplay') is False and config.get('control', {}).get('accessPerm') == 'editable',
            'Desktop icon must be visible and configurable')
    return config


def check_desktop(manifest, outer, contents, modes):
    # Recheck the final app.tgz. A valid checksum alone does not guarantee the
    # NAS launcher can traverse ui/ or read the entry and its icon renditions.
    source = ROOT / 'fnos'
    config = source / 'app/ui/config'
    for path in ('ui', 'ui/images'):
        require(modes.get(path) == 0o755, 'Desktop directory permissions: ' + path)
    require(modes.get('ui/config') == 0o644 and contents.get('ui/config') == digest(config),
            'Desktop config permissions or content mismatch')
    desktop_entry(manifest, json.loads(config.read_text()))
    for size, name in ((64, 'ICON.PNG'), (256, 'ICON_256.PNG')):
        path = f'ui/images/icon_{size}.png'
        icon = source / 'app' / path
        data = icon.read_bytes()
        require(len(data) <= 1024 * 1024 and data.startswith(b'\x89PNG\r\n\x1a\n\0\0\0\rIHDR') and
                data[16:24] == size.to_bytes(4, 'big') * 2, 'Invalid desktop icon: ' + path)
        require(modes.get(path) == 0o644 and outer.get(name) == contents.get(path) == digest(icon),
                'Desktop icon permissions or content mismatch: ' + path)


def inventory(archive, modes=None):
    items = {}
    for entry in archive:
        require(entry.isdir() or entry.isfile(), 'Unexpected archive entry')
        if modes is not None:
            require(entry.name not in modes, 'Duplicate package entry')
            modes[entry.name] = entry.mode
        if entry.isfile():
            require(entry.name not in items, 'Duplicate package entry')
            items[entry.name] = hashlib.file_digest(archive.extractfile(entry), 'sha256').hexdigest()
    return items


def inspect_package(path, platform, stage=None):
    # Integrity and certificate metadata only. fnOS must validate the signature.
    with tarfile.open(path, 'r:gz') as package:
        actual = inventory(package)
        def read(name):
            return package.extractfile(name).read()
        meta = {'META-INF/' + name for name in ('checksums.json', 'signature.json', 'developer.crt')}
        checks = json.loads(read('META-INF/checksums.json'))
        listed = {row['path']: row['sha256'] for row in checks['files']}
        require(checks['hash'] == 'sha256' and len(listed) == len(checks['files']) and
                not listed.keys() & meta and {**listed, **{k: actual[k] for k in meta}} == actual,
                'Package checksum list mismatch')
        signature = json.loads(read('META-INF/signature.json'))
        cert = ssl.PEM_cert_to_DER_cert(read('META-INF/developer.crt').decode())
        fingerprint = hashlib.sha256(cert).hexdigest()
        require(signature['algorithm'] == 'RSA-SHA256' and
                base64.b64decode(signature['signature'], validate=True) and
                signature['certificate_sha256'] == fingerprint, 'Invalid signing metadata')
        fields_in_pack = fields(read('manifest').decode())
        require(identity(platform).items() <= fields_in_pack.items(), 'Wrong app, version or architecture')
        modes = {}
        with tarfile.open(fileobj=package.extractfile('app.tgz'), mode='r|gz') as inner:
            contents = inventory(inner, modes)
        check_desktop(fields_in_pack, actual, contents, modes)
        if stage:
            expected = {p.relative_to(stage / 'app').as_posix(): digest(p)
                        for p in (stage / 'app').rglob('*') if p.is_file()}
            # fnpack also copies the application's two configuration files into app.tgz.
            for name in ('config/privilege', 'config/resource'):
                expected[name] = digest(stage / name)
            require(contents == expected, 'Packaged runtime differs from staging')
            require(not any('cueskyqa' in k or 'qa-' in k or k.endswith(('.test.mjs', '/smoke.mjs'))
                            for k in contents), 'Test payload in candidate')
    return fingerprint


def metadata(path, platform, commit, fingerprint):
    return {**identity(platform), 'program': json.loads((ROOT / 'package.json').read_text())['version'],
            'commit': commit, 'sha256': digest(path), 'certificate_sha256': fingerprint}


def write_record(path, platform, commit, fingerprint):
    record = {'candidate': metadata(path, platform, commit, fingerprint),
              'built_at': datetime.now(timezone.utc).isoformat(), 'fnos_version': '',
              'checks': {name: {'status': 'pending', 'at': '', 'evidence': ''} for name in CHECKS}}
    path.with_suffix('.json').write_text(json.dumps(record, indent=2) + '\n')


def verify_record(record, expected, now):
    require(record['candidate'] == expected, 'Candidate changed; re-test the exact signed file')
    built = datetime.fromisoformat(record['built_at'])
    require(now - timedelta(days=30) <= built <= now, 'Stale or future build date')
    pending = []
    for key in CHECKS:
        row = record['checks'].get(key, {})
        if row.get('status') != 'passed' or not isinstance(row.get('evidence'), str) or not row['evidence'].strip():
            pending.append(key)
        else:
            require(built <= datetime.fromisoformat(row['at']) <= now, 'Invalid acceptance date: ' + key)
    require(not pending, 'Pending: ' + ', '.join(pending))
    require(record['fnos_version'].strip(), 'Missing target fnOS version')


def check(directory, prepare):
    commit = revision()
    files, certificates = {}, set()
    for platform in ('x86', 'arm'):
        path = directory / ('CueSky-' + identity(platform)['version'] + '-' + platform + '.fpk')
        record = json.loads(path.with_suffix('.json').read_text())
        fingerprint = inspect_package(path, platform)
        certificates.add(fingerprint)
        expected = metadata(path, platform, commit, fingerprint)
        verify_record(record, expected, datetime.now(timezone.utc))
        files[path] = expected['sha256']
    require(len(certificates) == 1, 'Developer certificates differ')
    if prepare:
        require(not prepare.exists(), 'Use a new submission directory')
        with tempfile.TemporaryDirectory(dir=prepare.parent) as temp:
            out = Path(temp) / 'verified'
            out.mkdir()
            for path, expected in files.items():
                shutil.copyfile(path, out / path.name)
                require(digest(out / path.name) == expected, 'Package changed during staging')
            out.rename(prepare)
    print('Both acceptance records passed. Nothing was uploaded.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    parser.add_argument('--prepare', type=Path, help='New directory for the two verified submission files')
    args = parser.parse_args()
    try:
        check(args.directory, args.prepare)
    except (OSError, ValueError, KeyError, TypeError, AttributeError, tarfile.TarError) as error:
        raise SystemExit(f'BLOCKED: {error}') from None
