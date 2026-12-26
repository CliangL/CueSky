#!/bin/sh
# Manage one existing release installation. Never evaluate a dotenv file.
set -eu
umask 077
unset CDPATH
cd -P "${CUESKY_INSTALL_DIR:-$(dirname "$0")/..}"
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
[ "$#" = 1 ] || fail '用法：sh community/upgrade.sh 版本号或镜像摘要 | up'
action=$1
case "$action" in
  up) ;;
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
config=$PWD/community/compose.config.yaml
folders=$PWD/community/compose.folders.yaml
selected=$PWD/community/compose.selected.yaml
lock=$PWD/community/.cuesky-upgrade.lock
for file in "$base" "$lan" "$folders" "$config" "$selected" .env community/.env; do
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
version=
stopped=no
# Keep the original data volume mounted only while the app is stopped.
# No network, host path or Docker socket is available to these helper jobs.
own_snapshot() {
  [ "$(docker volume inspect --format '{{index .Labels "cuesky.backup"}}' "$snapshot")" = "$current" ]
}
cold_backup() {
  [ "$(docker ps -q --no-trunc --filter volume=cuesky_cuesky-data)" = "$container" ] || return 1
  snapshot=$(docker volume create --label cuesky.backup="$current") || return 1
  hex "$snapshot" && own_snapshot || return 1
  stopped=yes
  docker stop "$container" >/dev/null || return 1
  docker run --rm --network none --read-only --user 0 \
    -v cuesky_cuesky-data:/original:ro -v "$snapshot:/snapshot" \
    --entrypoint sh "cuesky-kept:$current" -ec '
      cp -a /original/. /snapshot/
      diff -qr /original /snapshot
    ' || return 1
  printf '已核验冷备卷 %s，保留至手动清理。\n' "$snapshot"
}
recover_data() {
  failed=$(container_id) || return 1
  if [ -n "$failed" ]; then
    hex "$failed" && docker stop "$failed" >/dev/null || return 1
  fi
  [ -z "$(docker ps -q --filter volume=cuesky_cuesky-data)" ] || return 1
  own_snapshot || return 1
  docker run --rm --network none --read-only --user 0 \
    -v cuesky_cuesky-data:/original -v "$snapshot:/snapshot:ro" \
    --entrypoint sh "cuesky-kept:$current" -ec '
      cd /original
      failed=$(mktemp -d .failed-XXXXXXXX)
      for item in * .[!.]* ..?*; do
        [ "$item" != "$failed" ] || continue
        if [ -e "$item" ] || [ -L "$item" ]; then mv -- "$item" "$failed/"; fi
      done
      cp -a /snapshot/. /original/
      diff -qr --exclude="$failed" /snapshot /original
    '
}
cleanup() {
  trap - EXIT HUP INT TERM
  if [ "$switching" = yes ]; then
    printf '未能切换版本，正在恢复原镜像。\n' >&2
    if recover_data && cp "$lock/restore" "$lock/next" && mv "$lock/next" "$selected" &&
      start "$current" "$restore_hash"; then
      printf '已恢复 %s，健康检查通过。\n' "$source" >&2
    else
      printf '自动恢复失败。已保留本地镜像和升级锁，请按 UPGRADE.md 检查。\n' >&2
      exit 2
    fi
  elif [ "$stopped" = yes ]; then
    docker start "$container" >/dev/null || exit 2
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
    config) set -- -f "$config" "$@" ;;
    lan-folders) set -- -f "$lan" -f "$folders" "$@" ;;
    lan-config) set -- -f "$lan" -f "$config" "$@" ;;
    folders-lan) set -- -f "$folders" -f "$lan" "$@" ;;
    folders-config) set -- -f "$folders" -f "$config" "$@" ;;
    config-lan) set -- -f "$config" -f "$lan" "$@" ;;
    config-folders) set -- -f "$config" -f "$folders" "$@" ;;
    lan-folders-config) set -- -f "$lan" -f "$folders" -f "$config" "$@" ;;
    lan-config-folders) set -- -f "$lan" -f "$config" -f "$folders" "$@" ;;
    folders-lan-config) set -- -f "$folders" -f "$lan" -f "$config" "$@" ;;
    folders-config-lan) set -- -f "$folders" -f "$config" -f "$lan" "$@" ;;
    config-lan-folders) set -- -f "$config" -f "$lan" -f "$folders" "$@" ;;
    config-folders-lan) set -- -f "$config" -f "$folders" -f "$lan" "$@" ;;
    *) exit 1 ;;
  esac
  if [ -n "$env_file" ]; then set -- --env-file "$env_file" "$@"; fi
  docker compose -p cuesky -f "$base" "$@"
)
config_hash() {
  image=$1
  shift
  result=$(compose "$image" "$@" config --hash cuesky) || return 1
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
    [ "$(config_hash "cuesky-kept:$1" -f "$selected")" = "$2" ] &&
    compose "cuesky-kept:$1" -f "$selected" up -d --no-build --pull never --wait --wait-timeout 120 cuesky &&
    container=$(container_id) && hex "$container" &&
    [ "$(inspect '{{.Image}}')" = "sha256:$1" ] &&
    [ "$(live_hash)" = "$2" ] &&
    [ "$(data_volume)" = cuesky_cuesky-data ] &&
    [ "$(inspect '{{.State.Health.Status}}')" = healthy ]
}
selection() {
  printf '# %s %s %s %s %s %s %s\n' "$format" "$layout" "$1" "$2" "$3" "$4" "$5"
  printf 'services:\n  cuesky:\n    image: cuesky-kept:%s\n    pull_policy: never\n' "$1"
  if [ "$format" = CueSky-v2 ]; then
    # Let Compose preserve explicit choices, including an intentional zero.
    cat <<'YAML'
    environment:
      CUESKY_UPDATE_HOURS: "${CUESKY_UPDATE_HOURS:-6}"
      CUESKY_CENTER_URL: "${CUESKY_CENTER_URL:-}"
YAML
  fi
}
format=CueSky-v1
previous=-
prior_source=-
if [ -f "$selected" ]; then
  IFS=' ' read -r marker format layout current source previous prior_source saved_hash <"$selected"
  [ "$marker" = '#' ] && { [ "$format" = CueSky-v1 ] || [ "$format" = CueSky-v2 ]; } &&
    hex "$current" && release "$source" && hex "$saved_hash" &&
    { { [ "$previous" = - ] && [ "$prior_source" = - ]; } || { hex "$previous" && release "$prior_source"; }; } &&
    selection "$current" "$source" "$previous" "$prior_source" "$saved_hash" | cmp -s - "$selected" ||
    fail '版本记录不完整，已保留原文件。'
  [ "$(config_hash "cuesky-kept:$current" -f "$selected")" = "$saved_hash" ] || fail '配置已变化，请检查原有 .env、端口和挂载。'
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
    "$base,$config") found=config ;;
    "$base,$lan,$folders") found=lan-folders ;;
    "$base,$lan,$config") found=lan-config ;;
    "$base,$folders,$lan") found=folders-lan ;;
    "$base,$folders,$config") found=folders-config ;;
    "$base,$config,$lan") found=config-lan ;;
    "$base,$config,$folders") found=config-folders ;;
    "$base,$lan,$folders,$config") found=lan-folders-config ;;
    "$base,$lan,$config,$folders") found=lan-config-folders ;;
    "$base,$folders,$lan,$config") found=folders-lan-config ;;
    "$base,$folders,$config,$lan") found=folders-config-lan ;;
    "$base,$config,$lan,$folders") found=config-lan-folders ;;
    "$base,$config,$folders,$lan") found=config-folders-lan ;;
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
  if [ -f "$selected" ]; then
    expected=$(config_hash "$ref" -f "$selected")
  else
    expected=$(config_hash "$ref")
  fi
  hex "$actual_hash" && [ "$expected" = "$actual_hash" ] ||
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
  upgrade)
    [ "$(inspect '{{.State.Health.Status}}')" = healthy ] || fail '原服务尚未健康，请先检查。' ;;
esac
if [ -n "${CUESKY_EXPECT_CONTAINER:-}" ] && [ "$container" != "$CUESKY_EXPECT_CONTAINER" ]; then
  fail '服务已发生变化，刷新后再试。'
fi
if [ "${CUESKY_MIGRATE:-}" = 1 ]; then
  installed=$(docker exec "$container" node -p 'require("./package.json").version')
  case "$installed" in
    0.1.0-beta.[123]|0.2.0-beta.1) ;;
    "${target##*:}") printf '当前版本已安装。\n'; exit 0 ;;
    *) fail '仅迁移已支持的旧版，拒绝降级。' ;;
  esac
fi
keep "$current"
if [ "$action" = upgrade ]; then
  if [ -n "${CUESKY_OFFLINE_IMAGE_ID:-}" ]; then
    hex "${CUESKY_OFFLINE_IMAGE_ID#sha256:}" &&
      [ "$(image_id "$target")" = "$CUESKY_OFFLINE_IMAGE_ID" ] || fail '离线镜像 ID 不一致。'
  else
    docker pull "$target" || fail '镜像拉取失败，原容器保持运行。'
  fi
  pulled=$(image_id "$target")
  next=${pulled#sha256:}
  [ -z "${CUESKY_OFFLINE_IMAGE_ID:-}" ] || [ "$pulled" = "$CUESKY_OFFLINE_IMAGE_ID" ] || exit 1
  hex "$next" || fail '无法验证新镜像。'
  version=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.version"}}' "$pulled")
  case "$target" in
    *@sha256:*) ;;
    *) tag=${target##*:}; [ "$version" = "${tag#v}" ] || fail '发行版本与镜像标签不一致。' ;;
  esac
  if [ "$current" != "$next" ]; then
    docker exec "$container" node -e '
      const parse = v => {
        // The five public 0.2 previews followed 0.1 beta 3 and precede 0.1 stable.
        if (/^0\.2\.0-beta\.[1-5]$/.test(v)) return [0, 1, 0, 3 + Number(v.at(-1))];
        const m = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/.exec(v);
        if (!m) process.exit(1);
        return m.slice(1).map(n => n === undefined ? Infinity : Number(n));
      };
      const a = parse(process.argv[1]), b = parse(require("./package.json").version);
      const i = a.findIndex((n,i) => n !== b[i]);
      if (i < 0 || a[i] < b[i]) process.exit(1);
    ' -- "$version" || fail '只允许升级到更高版本，未切换服务。'
  fi
fi
if [ "$current" = "$next" ]; then printf '已是同一镜像，无需切换。\n'; exit 0; fi
keep "$next"
# Resolve each configuration independently so a failed migration restores
# the original check interval and never rewrites the base or the dotenv file.
selection "$current" "$source" "$previous" "$prior_source" pending >"$lock/restore"
restore_hash=$(config_hash "cuesky-kept:$current" -f "$lock/restore")
selection "$current" "$source" "$previous" "$prior_source" "$restore_hash" >"$lock/restore"
if [ "${CUESKY_MIGRATE:-}" = 1 ]; then format=CueSky-v2; fi
selection "$next" "$target" - - pending >"$lock/next"
next_hash=$(config_hash "cuesky-kept:$next" -f "$lock/next")
selection "$next" "$target" - - "$next_hash" >"$lock/next"
[ "$(container_id)" = "$container" ] && [ "$(live_hash)" = "$actual_hash" ] &&
  [ "$(inspect '{{.State.Health.Status}}')" = healthy ] || fail '运行状态已改变，未切换。'
# Compose records the actual file list on the container. Include the stable
# override path so NAS restarts and re-creations can reuse the same image.
cold_backup || fail '冷备失败，取消切换。请检查数据卷、其他写入者和剩余空间。'
switching=yes
mv "$lock/next" "$selected" && start "$next" "$next_hash" || exit 1
if [ -n "${version:-}" ]; then
  [ "$(docker exec "$container" node -p 'require("./package.json").version')" = "$version" ] ||
    fail '实际运行版本不符。'
fi
# Earlier targets (including the five 0.2 previews) still use multiple
# accounts. For a single-user target, sanitize only this run's verified
# rollback volume after the new service passes all checks. Keep its schema.
case "$version" in
  0.1.0|0.1.0-beta.*|0.2.0-beta.[1-5]) ;;
  *)
    own_snapshot &&
      docker run --rm --pull never --network none --read-only --cap-drop ALL \
        --mount "type=volume,source=$snapshot,target=/snapshot,volume-nocopy" \
        --entrypoint node "sha256:$next" --input-type=module -e '
          import {purgeLegacyProfiles} from "./community/profiles.mjs";
          purgeLegacyProfiles("/snapshot");
        ' || fail '冷备清理失败，取消切换。' ;;
esac
stopped=no
switching=no
printf '已切换至 %s，健康检查通过。下次可用 sh community/upgrade.sh up 启动。\n' "$target"
