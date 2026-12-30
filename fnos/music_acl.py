# SPDX-License-Identifier: MPL-2.0
"""Opt-in fnOS music ACL companion. Run a private copy as the library owner."""
import argparse
import contextlib
import errno
import fcntl
import hashlib
import json
import os
from pathlib import Path
import pwd
import re
import stat
import subprocess
import sys
import tempfile
import time

APP = Path('/var/apps/com.cliang.cuesky')
ACCOUNT = 'cliang-cuesky'
TRIM = '/usr/trim/bin/trimacl'
MEDIA = {'.mp3', '.m4a', '.flac', '.ogg', '.opus', '.wav', '.aac', '.lrc'}
EXCLUDE = '<exclude inheritance permissions>'
BASE = '<allow> owner permset:rwxpDaAeEc'
HOME = Path(__file__).resolve().parent
STATE = HOME / 'library.json'


def check(ok):
    if not ok:
        raise ValueError('verification failed')


def save(data):
    with tempfile.NamedTemporaryFile('w', dir=HOME, delete=False) as out:
        json.dump(data, out, separators=(',', ':'))
        out.flush()
        os.fsync(out.fileno())
    os.replace(out.name, STATE)


def proc(fd):
    return f'/proc/self/fd/{fd}'


def command(fd, *args):
    return subprocess.run([*args, proc(fd)], pass_fds=(fd,), check=True, timeout=5,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL).stdout


def mount(fd):
    with open(f'/proc/self/fdinfo/{fd}') as info:
        return next(line.split()[1] for line in info if line.startswith('mnt_id:'))


def digest(fd):
    try:
        return hashlib.sha256(os.getxattr(proc(fd), 'system.trim_acl')).hexdigest()
    except OSError as error:
        if error.errno == errno.ENODATA:
            return None
        raise


def rules(fd):
    text = re.sub(r'\x1b\[[0-9;]*m', '', command(fd, TRIM).decode())
    head, body = text.split('TrimACL Aces:\n')
    check('Type: Trim-ACL' in head)
    rows = []
    for line in body.splitlines():
        if line.startswith('* <allow> '):
            continue
        if line.startswith('* <deny> '):
            return ['<deny>']
        # Only numbered explicit entries. Reject inherited denies and unknown syntax.
        check(line.startswith(f'{len(rows)+1} <'))
        rows.append(line.split(' ', 1)[1])
    return rows


def authorized(rows, uid):
    grant = re.compile(fr'<allow> uid:{uid} permset:(\w+) inherit:self,file,dir')
    return (all(r.startswith('<allow> ') or r == EXCLUDE for r in rows) and
            any(m and set('rx') <= set(m[1]) for m in map(grant.fullmatch, rows)))


def profile(uid, folder):
    if folder:
        # Traverse directories, never add execute to files.
        return [(f'a:u:{uid}:rxaec:sd', f'<allow> uid:{uid} permset:rxaec inherit:self,dir'),
                (f'a:u:{uid}:raec:f', f'<allow> uid:{uid} permset:raec inherit:file')]
    return [(f'a:u:{uid}:raec:s', f'<allow> uid:{uid} permset:raec')]


def expected(uid, folder, count):
    return [BASE + (' inherit:self,file,dir' if folder else ''),
            *(row for _, row in profile(uid, folder)[:count]), EXCLUDE]


def app_uid():
    uid = pwd.getpwnam(ACCOUNT).pw_uid
    check(uid > 0 and uid != os.getuid())
    check(re.search(r'(?m)^appname\s*=\s*com\.cliang\.cuesky\s*$',
                    (APP / 'manifest').read_text()))
    return uid


def running(uid):
    sock = (APP / 'target/app.sock').lstat()
    return stat.S_ISSOCK(sock.st_mode) and sock.st_uid == uid


@contextlib.contextmanager
def opened(path, folder, parent=None):
    flags = os.O_DIRECTORY | os.O_RDONLY if folder else os.O_PATH
    fd = os.open(path, flags | os.O_NOFOLLOW, dir_fd=parent)
    try:
        yield fd
    finally:
        os.close(fd)


def identity(fd, path):
    info = os.fstat(fd)
    check(os.readlink(proc(fd)) == path and info.st_uid == os.getuid())
    check(re.fullmatch(r'/vol\d+/[^/]+/.+', path) and
          not any(part.startswith('.') for part in Path(path).parts))
    # Linux device numbers and mount IDs can change across boots.
    fs = command(fd, '/usr/bin/stat', '-Lf', '-c', '%i').decode().strip()
    check(fs and int(fs, 16))
    return [info.st_uid, fs, info.st_ino]


class Library:
    def __init__(self, data, root, undo):
        self.data, self.root, self.undo = data, root, undo
        self.uid = data['uid']
        self.root_acl = digest(root)
        if not undo:
            check(self.root_acl and authorized(rules(root), self.uid))
        self.mount = mount(root)
        self.device = os.fstat(root).st_dev
        self.cache = {}
        self.counts = dict(visited=0, added=0, restored=0, conflicts=0, errors=0)

    def change(self, fd, path, folder, key, record):
        # Pin the actual object for trimacl, and check it again before each edit.
        entries = profile(self.uid, folder)
        target = 0 if self.undo else len(entries)
        while record['n'] != target:
            n = record['n']
            check(os.readlink(proc(fd)) == path and os.fstat(fd).st_uid == os.getuid())
            check(folder or os.fstat(fd).st_nlink == 1)
            check(os.readlink(proc(self.root)) == self.data['root'])
            check(digest(self.root) == self.root_acl and digest(fd) == record['acl'])
            check(rules(fd) == expected(self.uid, folder, n))
            if self.undo:
                command(fd, TRIM, f'-x{n+1}')
                n -= 1
            else:
                command(fd, TRIM, '-m', entries[n][0])
                n += 1
            check(rules(fd) == expected(self.uid, folder, n))
            record.update(n=n, acl=digest(fd))
            if n == 0:
                check(record['acl'] == record['original'])
                del self.data['managed'][key]
            else:
                self.data['managed'][key] = record
            save(self.data)
        self.counts['restored' if self.undo else 'added'] += 1

    def visit(self, fd, path, depth):
        contains = False
        with os.scandir(fd) as children:
            for child in children:
                self.counts['visited'] += 1
                if self.counts['visited'] > 100000:
                    raise OverflowError
                if child.name.startswith('.') or child.is_symlink():
                    continue
                try:
                    folder = child.is_dir(follow_symlinks=False)
                    if folder and depth >= 20:
                        self.counts['errors'] += 1
                        continue
                    if not folder and Path(child.name).suffix.lower() not in MEDIA:
                        continue
                    with opened(child.name, folder, fd) as item:
                        contains |= self.item(item, os.path.join(path, child.name), folder, depth)
                except (OSError, ValueError, subprocess.SubprocessError):
                    self.counts['errors'] += 1
        return contains

    def item(self, fd, path, folder, depth):
        info = os.fstat(fd)
        if (not folder and (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1)
                or info.st_dev != self.device or mount(fd) != self.mount):
            return False
        acl = digest(fd)
        key = str(info.st_ino)
        record = self.data['managed'].get(key)
        if record and (record['acl'] != acl or info.st_uid != os.getuid()):
            # A deliberate removal or a new policy wins, even if owner-only again.
            self.counts['conflicts'] += 1
            if not self.undo:
                return False
        elif record and self.undo:
            self.change(fd, path, folder, key, record)
        if self.undo:
            if folder:
                self.visit(fd, path, depth + 1)
            return False
        if acl and not record:
            # Only the exact owner-only + inheritance-off import profile is eligible.
            # Never descend through explicit restrictions to grant below them.
            if acl not in self.cache:
                self.cache[acl] = rules(fd)
            rows = self.cache[acl]
            if rows != expected(self.uid, folder, 0):
                if any(row.startswith('<deny>') for row in rows) or (folder and not authorized(rows, self.uid)):
                    self.counts['conflicts'] += 1
                    return False
                return self.visit(fd, path, depth + 1) if folder else True
            if info.st_uid != os.getuid():
                self.counts['conflicts'] += 1
                return False
            record = dict(acl=acl, original=acl, n=0)
        contains = self.visit(fd, path, depth + 1) if folder else True
        if contains and record and record['n'] < len(profile(self.uid, folder)):
            self.change(fd, path, folder, key, record)
        return contains


def main(action, path=None):
    os.umask(0o077)
    check(os.getuid() != 0 and HOME.stat().st_uid == os.getuid() and not HOME.stat().st_mode & 0o077)
    with open(HOME / 'library.lock', 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if action == 'bind':
            check(not STATE.exists())
            uid = app_uid()
            with opened(path, True) as root:
                pin = identity(root, path)
                check(running(uid) and authorized(rules(root), uid))
                save(dict(root=path, identity=pin, uid=uid, managed={}, enabled=True))
            return
        data = json.loads(STATE.read_text())
        if action != 'status' and (data['enabled'] or data['managed']):
            with opened(data['root'], True) as root:
                check(identity(root, data['root']) == data['identity'])
                uid = data['uid']
                if action == 'undo' or not data['enabled'] or not authorized(rules(root), uid):
                    data['enabled'] = False
                    save(data)
                else:
                    check(app_uid() == uid and running(uid))
                job = Library(data, root, not data['enabled'])
                job.visit(root, data['root'], 0)
                data.update(last=int(time.time()), counts=job.counts)
                save(data)
        print(json.dumps(dict(enabled=data['enabled'], managed=len(data['managed']),
                              last=data.get('last'), counts=data.get('counts'))))


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    commands = cli.add_subparsers(dest='action', required=True)
    commands.add_parser('bind').add_argument('path')
    for name in ('run', 'status', 'undo'):
        commands.add_parser(name)
    try:
        main(**vars(cli.parse_args()))
    except (OSError, ValueError, KeyError, OverflowError, StopIteration, subprocess.SubprocessError):
        sys.exit('CueSky 暂停处理。请核对所有者、根目录授权、应用状态、任务锁及扫描范围。')
