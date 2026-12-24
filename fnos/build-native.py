"""Build signed per-architecture fnOS packages outside the source tree."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile

sys.dont_write_bytecode = True
from acceptance import inspect_package, revision, write_record

BASE = Path(__file__).resolve().parent
RUNTIMES = {
    'x86': ('x64', 'e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17'),
    'arm': ('arm64', '1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31'),
}
ALPINE = 'a0dc1d2cc037fbc0efdc491277e00b09e361ac637df4a833f725b4b2fe097f96'


def verify(path, expected):
    with path.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != expected:
            raise ValueError(f'Unexpected SHA-256 for {path.name}')


def build(platform, release, cache, output, commit):
    arch, checksum = RUNTIMES[platform]
    name = 'node-v24.24.0-linux-' + arch
    archive = cache / ('node-' + arch + '.tar.xz')
    if not archive.exists():
        subprocess.run(['curl', '-fsSL', '--retry', '2', '-o', str(archive),
                        'https://nodejs.org/dist/v24.24.0/' + name + '.tar.xz'], check=True)
    verify(archive, checksum)
    verify(release / 'bundled/alpine.cuesky', ALPINE)
    bundled = {p.name for p in (release / 'bundled').iterdir()}
    if bundled not in ({'alpine.cuesky'}, {'alpine.cuesky', 'feed.json'}):
        raise ValueError('Unapproved bundled file')
    if 'feed.json' in bundled:
        verify(release / 'bundled/feed.json', '53b1040106e5b9b78df3a800b43d390c9617e1df3187ffa985787a3b1dd2be59')
    package = json.loads((release / 'package.json').read_text())
    if package['name'] != 'cuesky' or package['version'] != json.loads((BASE.parent / 'package.json').read_text())['version']:
        raise ValueError('Source and release versions differ')
    with tempfile.TemporaryDirectory() as temp:
        stage = Path(temp) / 'package'
        stage.mkdir()
        for item in ['app', 'cmd', 'config', 'wizard']:
            shutil.copytree(BASE / item, stage / item, ignore=shutil.ignore_patterns('.DS_Store'))
        for icon in ['ICON.PNG', 'ICON_256.PNG']:
            shutil.copyfile(BASE / icon, stage / icon)
        manifest = (BASE / 'manifest').read_text()
        version = re.search(r'^version=(.+)$', manifest, re.M)[1]
        app_id = re.search(r'^appname=(.+)$', manifest, re.M)[1]
        if app_id != 'com.cliang.cuesky':
            raise ValueError('Package ID does not match the developer console')
        prefix = '/app/' + app_id.replace('.', '-')
        ui = json.loads((stage / 'app/ui/config').read_text())['.url'][app_id + '.main']
        if ui['gatewaySocket'] != 'app.sock' or ui['gatewayPrefix'] != prefix or ui['url'] != prefix or ('CUESKY_FNOS_PREFIX=' + prefix + '\n') not in (stage / 'cmd/main').read_text():
            raise ValueError('Gateway prefix must match the UI and native server')
        (stage / 'manifest').write_text(re.sub(r'^platform=.+$', 'platform=' + platform, manifest, flags=re.M))
        app = stage / 'app'
        dest = app / 'server'
        dest.mkdir()
        for item in ['dist', 'bundled', 'community', 'sky', 'web']:
            folder = (BASE.parent if item == 'dist' else release) / item
            if folder.is_symlink() or any(p.is_symlink() for p in folder.rglob('*')):
                raise ValueError(f'Unexpected link in {item}')
            shutil.copytree(folder, dest / item)
        for item in ['package.json', 'CONTENT.md', 'LICENSE', 'NOTICE.txt']:
            shutil.copyfile(BASE.parent / item, dest / item)
        # Keep every runtime module in sync with the shared client and Docker build.
        for folder in ['community', 'sky', 'web']:
            for target in (dest / folder).rglob('*'):
                if target.is_file():
                    shutil.copyfile(BASE.parent / target.relative_to(dest), target)
        # Older approved payloads predate these required modules. Resolve the
        # complete staged import graph before invoking the signing tool.
        for module in ['music.mjs', 'startup.mjs']:
            shutil.copyfile(BASE.parent / 'community' / module, dest / 'community' / module)
        subprocess.run(['node', '--input-type=module', '-e', 'await import("./community/server.mjs")'],
                       cwd=dest, check=True)
        (app / 'bin').mkdir()
        with tarfile.open(archive, 'r:xz') as tar:
            for part, target in [('bin/node', 'bin/node'), ('LICENSE', 'NODE-LICENSE.txt')]:
                with tar.extractfile(name + '/' + part) as src, (app / target).open('wb') as dst:
                    shutil.copyfileobj(src, dst)
        (app / 'bin/node').chmod(0o755)
        subprocess.run(['fnpack', 'build', '--directory', str(stage)], cwd=temp, check=True)
        result = output / f'CueSky-{version}-{platform}.fpk'
        candidate = Path(temp) / (app_id + '.fpk')
        fingerprint = inspect_package(candidate, platform, stage)
        if revision() != commit:
            raise ValueError('Source revision changed during build')
        shutil.move(str(candidate), result)
        write_record(result, platform, commit, fingerprint)
        print(result, result.stat().st_size, flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('release', type=Path, help='Clean /app payload from the matching fnOS release')
    parser.add_argument('cache', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--platform', choices=RUNTIMES)
    args = parser.parse_args()
    for directory in (args.cache, args.output):
        directory.mkdir(parents=True, exist_ok=True)
    # No skip switch. Verify both the production client and the complete source tree
    # before touching the signing tool. Never publish a partial pair on failure.
    commit = revision()
    subprocess.run(['npm', 'run', 'verify:fnos'], cwd=BASE.parent, check=True)
    if revision() != commit:
        raise ValueError('Source revision changed during verification')
    with tempfile.TemporaryDirectory(dir=args.output) as temp:
        staged = Path(temp)
        for platform in ([args.platform] if args.platform else RUNTIMES):
            build(platform, args.release, args.cache, staged, commit)
        for file in staged.iterdir():
            if (args.output / file.name).exists():
                raise FileExistsError('Use a new candidate directory; do not overwrite acceptance records')
        for file in staged.iterdir():
            file.rename(args.output / file.name)
