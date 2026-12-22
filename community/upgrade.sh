#!/bin/sh
# Manage one existing release installation. Never evaluate a dotenv file.
set -eu
umask 077
unset CDPATH
cd -P "$(dirname "$0")/.."
fail() { printf '%s\n' "$*" >&2; exit 1; }
hex() { case "$1" in *[!0-9a-f]*) return 1 ;; esac; [ "${#1}" = 64 ]; }
repo=ghcr.io/cliangl/cuesky
release() {
  case "$1" in
    "$repo"@sha256:*) hex "${1#*@sha256:}" ;;
    "$repo":*)
      tag=${1#"$repo":}
      case "$tag" in *[!A-Za-z0-9.-]*) return 1 ;; esac
      [ "${#tag}" -le 128 ] && printf '%s\n' "$tag" | grep -Eq '^v?[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9]+([.-][A-Za-z0-9]+)*)?$' ;;
    *) return 1 ;;
  esac
}
[ "$#" = 1 ] || fail '用法：sh community/upgrade.sh 版本号或镜像摘要 | rollback | up'
action=$1
case "$action" in
  up|rollback) ;;
  *)
    case "$action" in
      "$repo"[:@]*) target=$action ;;
      sha256:*) target="$repo@$action" ;;
      *) target="$repo:$action" ;;
    esac
    release "$target" || fail '只接受 CueSky 官方版本号或 sha256 摘要。'
    action=upgrade ;;
esac

base=$PWD/community/compose.release.yaml
lan=$PWD/community/compose.lan.yaml
folders=$PWD/community/compose.folders.yaml
selected=$PWD/community/compose.selected.yaml
lock=$PWD/community/.cuesky-upgrade.lock
for file in "$base" "$lan" "$folders" "$selected" .env community/.env; do
  [ ! -L "$file" ] && { [ ! -e "$file" ] || [ -f "$file" ]; } || fail '请使用普通配置文件。'
done
[ -f "$base" ] || fail '请在原发行版安装目录运行。'
env_file=
for file in .env community/.env; do
  if [ -f "$file" ]; then
    [ -z "$env_file" ] || fail '检测到两份 .env，请确认原安装使用的文件。'
    env_file="$PWD/$file"
  fi
done
mkdir "$lock" || fail '升级锁已存在，或安装目录不可写。请先检查是否有其他升级进程。'
switching=no
cleanup() {
  trap - EXIT HUP INT TERM
  if [ "$switching" = yes ]; then
    printf '未能切换版本，正在恢复原镜像。\n' >&2
    if cp "$lock/restore" "$lock/next" && mv "$lock/next" "$selected" &&
      start "$current" "$restore_hash"; then
      printf '已恢复 %s，健康检查通过。\n' "$source" >&2
    else
      printf '自动恢复失败。已保留本地镜像和升级锁，请按 UPGRADE.md 检查。\n' >&2
      exit 2
    fi
  fi
  for file in "$lock/next" "$lock/restore"; do
    if [ -f "$file" ]; then rm "$file"; fi
  done
  rmdir "$lock"
}
trap cleanup EXIT
trap 'exit 130' HUP INT TERM

# Preserve both the set and the order of the original overlays.
compose() (
  export CUESKY_IMAGE="$1"
  shift
  case "$layout" in
    base) ;;
    lan) set -- -f "$lan" "$@" ;;
    folders) set -- -f "$folders" "$@" ;;
    lan-folders) set -- -f "$lan" -f "$folders" "$@" ;;
    folders-lan) set -- -f "$folders" -f "$lan" "$@" ;;
    *) exit 1 ;;
  esac
  if [ -n "$env_file" ]; then set -- --env-file "$env_file" "$@"; fi
  docker compose -p cuesky -f "$base" "$@"
)
config_hash() {
  result=$(compose "$1" config --hash cuesky) || return 1
  value=${result#cuesky }
  hex "$value" || return 1
  printf '%s' "$value"
}
container_id() {
  docker ps -aq --no-trunc --filter label=com.docker.compose.project=cuesky --filter label=com.docker.compose.service=cuesky
}
inspect() { docker container inspect --format "$1" "$container"; }
live_hash() { inspect '{{index .Config.Labels "com.docker.compose.config-hash"}}'; }
data_volume() { inspect '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}'; }
image_id() { docker image inspect --format '{{.Id}}' "$1"; }
keep() {
  kept="cuesky-kept:$1"
  if ! image_id "$kept" >/dev/null 2>&1; then docker image tag "sha256:$1" "$kept"; fi
  [ "$(image_id "$kept")" = "sha256:$1" ] || fail '保留镜像标签发生冲突，未切换服务。'
}
start() {
  [ "$(image_id "cuesky-kept:$1")" = "sha256:$1" ] &&
    [ "$(config_hash "cuesky-kept:$1")" = "$2" ] &&
    compose "cuesky-kept:$1" -f "$selected" up -d --no-build --pull never --wait --wait-timeout 120 cuesky &&
    container=$(container_id) && hex "$container" &&
    [ "$(inspect '{{.Image}}')" = "sha256:$1" ] &&
    [ "$(live_hash)" = "$2" ] &&
    [ "$(data_volume)" = cuesky_cuesky-data ] &&
    [ "$(inspect '{{.State.Health.Status}}')" = healthy ]
}
selection() {
  printf '# CueSky-v1 %s %s %s %s %s %s\n' "$layout" "$1" "$2" "$3" "$4" "$5"
  printf 'services:\n  cuesky:\n    image: cuesky-kept:%s\n    pull_policy: never\n' "$1"
}
previous=-
prior_source=-
if [ -f "$selected" ]; then
  IFS=' ' read -r marker version layout current source previous prior_source saved_hash <"$selected"
  [ "$marker" = '#' ] && [ "$version" = CueSky-v1 ] &&
    hex "$current" && release "$source" && hex "$saved_hash" &&
    { { [ "$previous" = - ] && [ "$prior_source" = - ]; } || { hex "$previous" && release "$prior_source"; }; } &&
    selection "$current" "$source" "$previous" "$prior_source" "$saved_hash" | cmp -s - "$selected" ||
    fail '版本记录不完整，已保留原文件。'
  [ "$(config_hash "cuesky-kept:$current")" = "$saved_hash" ] || fail '配置已变化，请检查原有 .env、端口和挂载。'
fi

docker volume inspect cuesky_cuesky-data >/dev/null || fail '未找到原数据卷，已停止。'
container=$(container_id)
if [ -n "$container" ]; then
  hex "$container" || fail '请确认只有一个 CueSky 服务实例。'
  paths=$(inspect '{{index .Config.Labels "com.docker.compose.project.config_files"}}')
  case "${paths%,"$selected"}" in
    "$base") found=base ;;
    "$base,$lan") found=lan ;;
    "$base,$folders") found=folders ;;
    "$base,$lan,$folders") found=lan-folders ;;
    "$base,$folders,$lan") found=folders-lan ;;
    *) fail '请从原安装目录升级，仅支持发行版及原有 LAN 和目录挂载配置。' ;;
  esac
  live=$(inspect '{{.Image}}')
  ref=$(inspect '{{.Config.Image}}')
  hex "${live#sha256:}" && [ "$(data_volume)" = cuesky_cuesky-data ] || fail '原镜像或卷不匹配。'
  if [ -f "$selected" ]; then
    [ "$layout" = "$found" ] && [ "$live" = "sha256:$current" ] || fail '运行版本或挂载组合与记录不一致。'
  else
    release "$ref" || fail '只支持从 CueSky 官方发行镜像升级。'
    layout=$found current=${live#sha256:} source=$ref
  fi
  actual_hash=$(live_hash)
  hex "$actual_hash" && [ "$(config_hash "$ref")" = "$actual_hash" ] ||
    fail '运行配置与当前文件不一致。请恢复原安装时的环境变量和配置。'
elif [ ! -f "$selected" ] || [ "$action" = upgrade ]; then
  fail '升级前请先启动原有发行版。'
fi

case "$action" in
  up)
    [ -f "$selected" ] || fail '尚无升级记录，请按首次安装命令启动。'
    start "$current" "$saved_hash" || fail '当前版本未通过启动检查。'
    printf '已启动 %s。\n' "$source"
    exit 0 ;;
  rollback)
    hex "$previous" || fail '尚无可回退的版本。'
    target=$prior_source next=$previous ;;
  upgrade)
    [ "$(inspect '{{.State.Health.Status}}')" = healthy ] || fail '原服务尚未健康，请先检查。' ;;
esac
keep "$current"
if [ "$action" = upgrade ]; then
  docker pull "$target" || fail '镜像拉取失败，原容器保持运行。'
  pulled=$(image_id "$target")
  next=${pulled#sha256:}
  hex "$next" || fail '无法验证新镜像。'
fi
if [ "$current" = "$next" ]; then printf '已是同一镜像，无需切换。\n'; exit 0; fi
keep "$next"
restore_hash=$(config_hash "cuesky-kept:$current")
next_hash=$(config_hash "cuesky-kept:$next")
selection "$current" "$source" "$previous" "$prior_source" "$restore_hash" >"$lock/restore"
selection "$next" "$target" "$current" "$source" "$next_hash" >"$lock/next"
# Compose records the actual file list on the container. Include the stable
# override path so NAS restarts and re-creations can reuse the same image.
switching=yes
mv "$lock/next" "$selected" && start "$next" "$next_hash" || exit 1
switching=no
printf '已切换至 %s，健康检查通过。下次可用 sh community/upgrade.sh up 启动。\n' "$target"
