# CueSky 飞牛 fnOS 版

飞牛应用商店包源码。基于 CueSky 0.2.0-beta.5，飞牛版版本 1.0.0。

与原 Docker 镜像隔离：

- 原镜像 `ghcr.io/cliangl/cuesky`、它的标签、Compose 和发布流水线都不动。
- 飞牛版使用独立镜像 `ghcr.io/cliangl/cuesky-fnos:1.0.0` 和独立
  `fnos/Dockerfile`（构建配方与 `community/Dockerfile` 相同，仅镜像标签不同）。
- 网关代码在 `fnos-gateway` 分支，未设置飞牛环境变量时行为与原版一致；
  是否合并回主线由维护者决定。

## 运行方式

- Docker 型应用，统一网关入口 `/app/cuesky`，不发布任何宿主机端口。
- Compose 设置 `CUESKY_FNOS_SOCKET=/fnos/app.sock` 与
  `CUESKY_FNOS_PREFIX=/app/cuesky`；服务在 Unix Socket 上监听，飞牛校验
  登录态后转发请求并附带 `X-Trim-*` 身份头。
- 首次设密只允许飞牛管理员（`X-Trim-Isadmin=true` 且经网关 Socket 到达）；
  TCP 请求携带的同名头一律不信任。容器内 TCP 8080 仅供健康检查，
  Compose 不映射端口。
- 数据目录为飞牛应用数据目录（`TRIM_PKGVAR` 挂载为 `/data`），
  应用目录（`TRIM_APPDEST` 挂载为 `/fnos`）存放网关 Socket。
- 容器以飞牛包用户运行（Compose `user: ${TRIM_UID}:${TRIM_GID}`，
  变量未传入时回退镜像内的 1000 用户），避免放宽数据目录权限。
- 最低系统版本 1.2.1200（统一网关本身需要 1.1.3100，
  `TRIM_SYS_TIMEZONE` 需要 1.2.1200）。

## 发布飞牛镜像（维护者手动执行）

镜像尚不存在，`.fpk` 在真实飞牛上安装前必须先发布。只推送到
`cuesky-fnos` 仓库，不触碰原 `cuesky` 镜像：

```sh
git checkout fnos-gateway
docker buildx build --platform linux/amd64,linux/arm64 \
  -f fnos/Dockerfile \
  -t ghcr.io/cliangl/cuesky-fnos:1.0.0 \
  --push .
```

说明：

- 与原发布一致，如需官方天气 User-Agent 可加
  `--build-arg CUESKY_PUBLIC_RELEASE=1`。
- 原发布包内置签名壁纸（`bundled/`）；从纯源码构建时使用样例场景。
  如需与原镜像一致的内置壁纸，请在带 `bundled/` 的发行源码包上构建，
  步骤与原流水线相同。
- 推送后确认 GHCR 包为公开，并核对 amd64 与 arm64 两个架构都在。

## 打包 .fpk

官方工具 fnpack 见 developer.fnnas.com/docs/cli/fnpack/ 。
本地测试包（无签名，不能提交上架）：

```sh
fnpack build --nosign --directory fnos
```

正式提交必须用开发者中心签发的证书签名（私钥只保存在维护者本地，
不要放进仓库或包内）：

```sh
fnpack cert import -key ./developer.key -crt ./developer.crt
fnpack cert status
fnpack build --directory fnos
```

然后在开发者中心创建应用、上传签名 `.fpk`、补截图与审核说明、
提交审核，审核通过后执行发布上线。流程见
developer.fnnas.com/docs/quick-started/publish-application/ 。

商店截图在 `fnos/screenshots/`（源自仓库真实界面图 `docs/screenshots/`）：`desktop.webp`、
`jiangnan-spring.webp`、
`alpine-night.webp`、`preview.webp`；如商店要求 PNG/JPG，
上传前转换格式，不要用占位图。

## 真机测试清单

在飞牛测试设备上逐项确认（本地模拟不能替代）：

1. 安装：镜像能拉取，容器启动，应用中心状态为运行中。
2. 容器用户与数据目录：`docker inspect cuesky` 的用户为包用户，
   `/data` 可写，重启后数据保留。
3. 入口：飞牛桌面点击 CueSky，iframe 内正常打开，无空白或 CSP 拦截。
4. 首次设密：飞牛管理员能设置 CueSky 管理密码；普通飞牛用户不能。
5. 登录与 Cookie：HTTP 与 HTTPS 两种飞牛访问方式下都能登录、
   刷新保持登录、退出后失效。
6. 功能：壁纸、天气、收藏、成员同步、壁纸中心下载可用。
7. 启停与升级：应用中心停止/启动状态正确；升级后数据与密码保留。
8. 卸载：按预期处理应用数据。
9. 双架构：x86 与 ARM 设备各验证一次（`platform=all`）。
