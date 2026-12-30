"""Build signed per-architecture fnOS packages outside the source tree."""
import argparse
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile

sys.dont_write_bytecode = True
from acceptance import desktop_entry, digest, fields, inspect_package, revision, write_record

BASE = Path(__file__).resolve().parent
RUNTIMES = {
    'x86': ('x64', 'e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17'),
    'arm': ('arm64', '1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31'),
}
ALPINE = 'f2b34ea08e42178cca06273cb4596fe2823ba150310fade248b218bf1777275a'


def verify(path, expected):
    if digest(path) != expected:
        raise ValueError(f'Unexpected SHA-256 for {path.name}')


def runtime_files(root):
    if root.is_symlink() or not root.is_dir():
        raise ValueError('Expected a standalone runtime directory')
    for path in root.iterdir():
        if path.is_symlink():
            raise ValueError('Linked runtime entry')
        if path.is_dir():
            if not any(path.iterdir()):
                raise ValueError('Empty runtime directory')
            yield from runtime_files(path)
        elif path.is_file() and path.stat().st_nlink == 1:
            yield path
        else:
            raise ValueError('Special runtime entry')


def expected_runtime(source):
    source = source.resolve()
    # The final image copies the public build without renaming any inputs.
    # Accept only that layout. Old images with the same product version can
    # have different modules or a different gateway frontend.
    expected = {}
    recipe = (source / 'fnos/Dockerfile').read_text().split('\nFROM ')[-1]
    for line in recipe.splitlines():
        if not line.startswith('COPY '):
            continue
        if line == 'COPY --from=build /delivery/ ./':
            expected['bundled/alpine.cuesky'] = ALPINE
            expected['bundled/feed.json'] = '53b1040106e5b9b78df3a800b43d390c9617e1df3187ffa985787a3b1dd2be59'
            continue
        if not line.startswith('COPY --from=build /app/'):
            raise ValueError('Unexpected image input')
        *inputs, dest = line.split()[2:]
        for name in inputs:
            if not re.fullmatch(r'/app/([a-zA-Z0-9_-][a-zA-Z0-9_.-]*/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*', name):
                raise ValueError('Unexpected source path')
            rel = name.removeprefix('/app/')
            item = source / rel
            if item.is_symlink() or item.resolve() != item:
                raise ValueError('Linked build input')
            if rel in ('dist', 'sky'):
                if dest != './' + rel:
                    raise ValueError('Unexpected directory mapping')
                files = runtime_files(item)
            else:
                parent = rel.rpartition('/')[0]
                if ((parent not in ('', 'web', 'community', 'community/gallery')
                     and rel != 'web/landscape/numeric.js')
                        or dest != ('./' + parent + '/' if parent else './') or not item.is_file()):
                    raise ValueError('Unexpected module mapping')
                files = [item]
            for path in files:
                key = path.relative_to(source).as_posix()
                if key in expected:
                    raise ValueError('Repeated image input')
                expected[key] = digest(path)
    required = {'package.json', 'dist/index.html', 'dist/_worker.js', 'community/server.mjs',
                'web/landscape/numeric.js', 'community/music.mjs', 'community/startup.mjs', 'bundled/alpine.cuesky', 'bundled/feed.json'}
    if not required <= expected.keys():
        raise ValueError('Incomplete runtime inputs')
    return expected


def check_runtime(root, expected):
    files = {p.relative_to(root).as_posix(): p for p in runtime_files(root)}
    if files.keys() != expected.keys():
        raise ValueError('Unexpected or incomplete image inventory')
    for name, path in files.items():
        verify(path, expected[name])


def stage_runtime(platform, release, stage, expected):
    if platform not in RUNTIMES:
        raise ValueError('Unknown platform')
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
    ui = desktop_entry(fields(manifest), json.loads((stage / 'app/ui/config').read_text()))
    if ui['gatewaySocket'] != 'app.sock' or ui['gatewayPrefix'] != prefix or ui['url'] != prefix or ('CUESKY_FNOS_PREFIX=' + prefix + '\n') not in (stage / 'cmd/main').read_text():
        raise ValueError('Gateway prefix must match the UI and native server')
    (stage / 'manifest').write_text(re.sub(r'^platform=.+$', 'platform=' + platform, manifest, flags=re.M))
    # Git archives and private build worktrees can supply modes 0700/0600.
    # Set public package metadata explicitly; never chmod the NAS data tree.
    (stage / 'app').chmod(0o755)
    for rel in ('app/ui', 'cmd', 'config', 'wizard'):
        folder = stage / rel
        folder.chmod(0o755)
        for item in folder.rglob('*'):
            item.chmod(0o755 if item.is_dir() or rel == 'cmd' else 0o644)
    for name in ('manifest', 'ICON.PNG', 'ICON_256.PNG'):
        (stage / name).chmod(0o644)
    app = stage / 'app'
    # Optional, source-only owner tool. Never start it as the web service or at install.
    helper = app / 'music_acl.py'
    shutil.copyfile(BASE / helper.name, helper)
    helper.chmod(0o644)
    dest = app / 'server'
    # Copy exactly the reviewed image and check again before executing or signing.
    shutil.copytree(release, dest, symlinks=True)
    check_runtime(dest, expected)
    return dest, app_id, version


def build(platform, release, cache, output, commit, expected):
    arch, checksum = RUNTIMES[platform]
    name = 'node-v24.24.0-linux-' + arch
    archive = cache / ('node-' + arch + '.tar.xz')
    if not archive.exists():
        subprocess.run(['curl', '-fsSL', '--retry', '2', '-o', str(archive),
                        'https://nodejs.org/dist/v24.24.0/' + name + '.tar.xz'], check=True)
    verify(archive, checksum)
    with tempfile.TemporaryDirectory() as temp:
        stage = Path(temp) / 'package'
        dest, app_id, version = stage_runtime(platform, release, stage, expected)
        app = stage / 'app'
        subprocess.run(['node', '--input-type=module', '-e', 'await import("./community/server.mjs")'],
                       cwd=dest, check=True)
        (app / 'bin').mkdir()
        with tarfile.open(archive, 'r:xz') as tar:
            for part, target in [('bin/node', 'bin/node'), ('LICENSE', 'NODE-LICENSE.txt')]:
                with tar.extractfile(name + '/' + part) as src, (app / target).open('wb') as dst:
                    shutil.copyfileobj(src, dst)
        (app / 'bin/node').chmod(0o755)
        if revision() != commit:
            raise ValueError('Source revision changed before signing')
        check_runtime(dest, expected)
        subprocess.run(['fnpack', 'build', '--directory', str(stage)], cwd=temp, check=True, umask=0o022)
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
    expected = expected_runtime(BASE.parent)
    check_runtime(args.release, expected)
    with tempfile.TemporaryDirectory(dir=args.output) as temp:
        staged = Path(temp)
        for platform in ([args.platform] if args.platform else RUNTIMES):
            build(platform, args.release, args.cache, staged, commit, expected)
        for file in staged.iterdir():
            if (args.output / file.name).exists():
                raise FileExistsError('Use a new candidate directory; do not overwrite acceptance records')
        for file in staged.iterdir():
            file.rename(args.output / file.name)
