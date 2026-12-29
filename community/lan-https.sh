#!/bin/sh
# Generate a server leaf only. Never create a CA, a client credential or a
# trust entry. The operator can inspect the certificate before enabling LAN.
set -eu
umask 077
unset CDPATH
fail() { printf '%s\n' "$*" >&2; exit 1; }
[ "$#" -le 1 ] || fail "用法：sh community/lan-https.sh [局域网 IPv4]"
if [ "$#" = 1 ]; then
  ip=$1
else
  printf '请输入 NAS 固定的局域网 IPv4 地址：'
  read -r ip
fi
case "$ip" in ''|*[!0-9.]*) fail "请输入单个私有 IPv4 地址。" ;; esac
printf '%s\n' "$ip" | awk -F. '
  NF!=4 {exit 1}
  {for(i=1;i<=4;i++) if($i!~/^(0|[1-9][0-9]?[0-9]?)$/ || $i>255) exit 1}
  !($1==10 || ($1==172 && $2>=16 && $2<=31) || ($1==192 && $2==168)) {exit 1}
' || fail "请输入 NAS 的私有 IPv4 地址。"
port=${CUESKY_LAN_PORT:-18443}
case "$port" in ''|0*|*[!0-9]*|??????*) fail "请检查 CUESKY_LAN_PORT。" ;; esac
[ "$port" -le 65535 ] || fail "请检查 CUESKY_LAN_PORT。"
command -v openssl >/dev/null || fail "请先安装 OpenSSL。"
case "${HOME:-}" in /*) ;; *) fail "需要用户的家目录。" ;; esac
base=$(cd -P "$HOME" && pwd)
package=$(cd -P "$(dirname "$0")/.." && pwd)
case "$base/" in "$package/"*) fail "请将证书保存在安装目录之外。" ;; esac
dir="$base/.cuesky-tls-$ip"
mkdir "$dir" || fail "无法新建专用目录，已有文件保持不变。"
cd "$dir"
openssl req -new -x509 -newkey rsa:2048 -sha256 -nodes -days 365 \
  -keyout server.key -out server.crt -config /dev/stdin 2>/dev/null <<EOF || fail "证书生成失败，请检查 OpenSSL 和新建的证书目录。"
[req]
prompt=no
distinguished_name=subject
x509_extensions=server
[subject]
CN=CueSky
[server]
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=IP:$ip
EOF
chmod 600 server.key server.crt
printf '\n只复制 server.crt 到访问设备，核对以下指纹后再信任。请保管好 server.key。\n'
openssl x509 -in server.crt -noout -sha256 -fingerprint -enddate
printf '证书目录为 %s\n' "$dir"
printf '\n在当前终端执行以下两行配置。\n'
printf 'export CUESKY_LAN_IP=%s CUESKY_LAN_PORT=%s\n' "$ip" "$port"
printf 'export CUESKY_TLS_DIR="$HOME/.cuesky-tls-%s"\n' "$ip"
if [ "$(uname -s)" = Linux ] && [ "$(id -u)" != 1000 ]; then
  printf '\n使用 Docker 前，请按 SERVER.md 确认容器用户 UID 1000 有权读取这两个文件。\n'
fi
printf '\n镜像版启用局域网可执行以下命令。\n'
printf 'docker compose -f community/compose.release.yaml -f community/compose.lan.yaml up -d\n'
printf '确认浏览器信任服务器证书后，打开 %s%s:%s/\n' 'https://' "$ip" "$port"
