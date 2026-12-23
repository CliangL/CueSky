#!/bin/sh
# Run from the new distribution. Never replace the original installation files.
set -eu
unset CDPATH
[ "$#" = 1 ] && [ -d "$1" ] || { echo '用法: sh community/migrate.sh 原安装目录' >&2; exit 1; }
CUESKY_INSTALL_DIR=$(cd -P "$1" && pwd)
export CUESKY_INSTALL_DIR
kit=$(cd -P "$(dirname "$0")/.." && pwd)
target=$(sed -n 's/^  "version": "\([0-9.]*\(-beta\.[0-9]*\)\{0,1\}\)",$/\1/p' "$kit/package.json")
[ -n "$target" ] || { echo '无法读取发行版本。' >&2; exit 1; }
export CUESKY_MIGRATE=1
exec sh "$kit/community/upgrade.sh" "$target"
