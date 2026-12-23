# 更新或回退 CueSky 发行镜像

适用于通过 `community/compose.release.yaml` 安装的单机 Docker Compose 项目，项目名和服务名均为 `cuesky`。首次安装请看[运行指南](SERVER.md)。源码构建、离线专包、改名的项目和自行增加的覆盖文件请沿用各自的安装流程。

## 更新前

- 在原安装目录下操作，保留 `community/` 中的 Compose 文件。需要 POSIX Shell 和支持 `config --hash`、`up --wait` 的 Docker Compose。仅操作当前 Docker 环境中的一个实例。
- 先阅读目标版本的升级说明。确认兼容后备份命名卷 `cuesky_cuesky-data`、配置和证书。升级和回退都复用该卷，**回退镜像无法撤销数据格式变更或恢复误删文件**。旧版无法读取新格式时需要恢复相应版本的数据备份。
- 沿用原来的端口、证书目录和环境变量。脚本识别 `community/.env` 或安装根目录下的 `.env`，只允许一份。原来通过终端临时设置的变量也要在当前终端提供。脚本会核对运行配置，并按原顺序复用 `compose.lan.yaml` 和 `compose.folders.yaml`。
- 保持原实例运行且健康。升级期间避免同时执行其他 Compose、换卷、镜像清理或手动改配置操作。升级会短暂中断访问。

## 选择目标版本

从可信的发行说明中取得版本号或镜像摘要。将下面的版本号替换为目标版本。在同一镜像上重复执行不会重建容器。

```sh
sh community/upgrade.sh 0.2.0-beta.2
```

可直接传入 `ghcr.io/cliangl/cuesky:0.2.0-beta.2`。按摘要安装时，传入 `sha256:` 加 64 位小写十六进制数，或对应的完整 `ghcr.io/cliangl/cuesky@sha256:…` 引用。脚本只从该官方仓库拉取，拒绝其他仓库和 `latest`。

脚本按本地镜像 ID 保留新旧镜像，给它们加上 `cuesky-kept` 本地标签。拉取失败时原容器继续运行。切换后等待健康检查，最长 120 秒，并核对镜像 ID、服务配置和数据卷。新版本未通过检查时自动尝试恢复原镜像。即使恢复成功，未完成的升级仍返回非零状态。

## 启动与回退

成功切换后，保留自动生成的 `community/compose.selected.yaml`。它记录当前和上一个版本、镜像 ID、挂载组合与配置摘要，不改写原有 `.env`。Docker 或 NAS 正常重启会沿用当前容器。需要重新启动或重建已选版本时，用下面的命令读取记录并使用已保留的本地镜像。

```sh
sh community/upgrade.sh up
```

**升级后不要单独用首次安装的 `compose.release.yaml up` 命令重建。** 它会重新选择初始文件或环境变量中的镜像。不要删除保留的镜像和版本记录，也不要执行 `docker compose down -v`。

回到上一次成功运行的版本时执行以下命令。回退不需要联网。再次回退可切回刚才的版本。

```sh
sh community/upgrade.sh rollback
```

完成后打开原地址，确认桌面、访问方式、已安装壁纸和原有端口。若浏览器中的收藏不同，请确认使用了相同的浏览器、协议、主机和端口。

## 处理失败

- 配置核对失败时，检查项目路径、所用 Compose 版本、环境变量、挂载和数据卷。先恢复与原安装相同的配置，再运行脚本。不要用新卷代替丢失的原卷。
- 自动恢复失败会退出并返回 2，保留 `community/.cuesky-upgrade.lock/`。意外断电也可能留下该目录。先确认没有升级进程，检查容器日志、证书权限、磁盘空间和备份，保留该目录及现有版本记录。
- 如果锁目录内有 `restore`，它是切换前版本的 Compose 覆盖文件。核对内容、镜像及卷后，保留旧记录副本，将 `restore` 复制为 `community/compose.selected.yaml`。在原启动命令的所有配置参数之后、`up` 之前追加 `-f community/compose.selected.yaml`，用 `up -d --no-build --pull never --wait --wait-timeout 120` 恢复。确认服务、数据和原访问范围正常后，移走升级锁目录，再用上面的 `up` 命令复核。

## v0.2.0-beta.2 本机升级保护

脚本支持叠加 compose.config.yaml。切换前会停服，将数据冷备至单独的 Docker 卷并逐文件比较。备份失败则取消切换并尝试重启旧容器。备份卷有 cuesky.backup 标签，含私人数据，须自行管理空间与保留周期。外部只读配置、证书和挂载目录仍需单独保管。已导入官方镜像且独立核验完整镜像 ID 后，可将 CUESKY_OFFLINE_IMAGE_ID 设为该 ID（含 sha256 前缀）进行离线切换。

新容器检查失败会尝试恢复冷备与旧镜像。失败写入保留在数据卷的 .failed- 前缀隔离目录。手动 rollback 仅切换相容镜像，沿用当前数据。不可逆数据库升级请先在独立卷验证。不要在维护窗口内同时写入或启动其他实例。

## Linux Node.js 24 独立安装

将校验过的发行包分别解压到不同只读目录，给 CUESKY_HOME 指定全新的独立私有目录（权限 0700），使用同一套外部配置。用 v0.2.0-beta.2 的脚本管理全部版本。首次 select 创建空数据目录，不自动接管已有的 CUESKY_DATA。

~~~sh
export CUESKY_HOME="$HOME/.cuesky-managed"
node community/native.mjs select /opt/cuesky/verified
node community/native.mjs status
node community/native.mjs run
~~~

升级前停止 run，再对新目录执行 select。脚本复制上一份数据并在回环地址验收新版本，通过后原子切换记录。失败保留原选择。停止后执行 node community/native.mjs rollback 切回上一版和当时的数据，再执行 run。后续写入仍在另一独立目录。异常断电留下 busy 目录时，先确认没有任何实例使用数据。此流程不下载程序，不自动清理历史数据。

## 从旧版一次迁移

适用官方单实例 Compose 的 0.1.0 Beta 1–3 和 0.2.0 Beta 1。在原服务健康时先导出浏览器备份，备份卷和外部配置，并确认有足够空间保存冷备。把新版发行文件解压到单独的受信目录。在该目录运行以下命令，参数为原安装根目录，包含原 community 子目录。

```sh
sh community/migrate.sh /opt/cuesky
```

原安装的端口、环境、证书和只读挂载需要保持有效。脚本先按原配置核对运行容器，随后拉取官方版本并留存旧镜像。停止服务后逐文件核对冷备，启动失败时尝试同时恢复数据和旧镜像。安装后继续用原地址和浏览器访问。重复执行同版迁移不会重建。脚本不会接管自定义 docker run 或其他项目。

原 YAML 与 .env 保持不变。迁移生成的 community/compose.selected.yaml 记录版本并为未指定间隔的旧安装恢复每 6 小时查新。显式 CUESKY_UPDATE_HOURS=0 继续关闭自动检查，CUESKY_CENTER_URL=off 继续关闭中心。后续使用新工具目录的脚本，例如 `CUESKY_INSTALL_DIR=/opt/cuesky sh community/upgrade.sh up`。请保留选版文件，旧脚本无法识别新的记录格式。
