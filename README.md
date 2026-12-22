# CueSky · 让天气住进主页

打开新标签页，看雪山上的云、湖面的雨和此刻的光线。把常用网站、日历、音乐和搜索放在一起，部署在自己的电脑或 NAS 上。无需注册 CueSky 账号。

[下载 0.1.0 Beta 1](https://github.com/CliangL/CueSky/releases/tag/v0.1.0-beta.1) · [看 11 秒实录](https://github.com/CliangL/CueSky/releases/download/v0.1.0-beta.1/demo.mp4) · [NAS 设置](community/SERVER.md) · [反馈问题](https://github.com/CliangL/CueSky/issues)

![雪山湖泊动态主页的实际桌面](https://github.com/CliangL/CueSky/releases/download/v0.1.0-beta.1/desktop.png)

演示使用模拟天气。官方安装包带完整的动态雪山湖泊，默认启用联网天气。江南田园可在壁纸中心单独下载，约 533 MiB。纯源码只含几何样例。

## Docker 在线安装

使用带 Compose 的 Docker（Linux 容器）。[官方镜像](https://github.com/users/CliangL/packages/container/package/cuesky) 已开放匿名拉取，固定版本 `ghcr.io/cliangl/cuesky:0.1.0-beta.1` 会自动选择 amd64 或 arm64。请在尚无 CueSky 子目录的位置执行以下命令。

```sh
git clone --depth 1 --branch v0.1.0-beta.1 https://github.com/CliangL/CueSky.git
cd CueSky
docker compose -f community/compose.release.yaml up -d
```

在同一台电脑上打开 [本机主页（端口 8080）](http://127.0.0.1:8080/)。想更换端口，可以在启动前将 `CUESKY_PORT=18080` 写入 `community/.env`。NAS 安装后请先按 [SSH 指南](https://github.com/CliangL/CueSky/blob/v0.1.0-beta.1/community/SERVER.md#在电脑上通过-ssh-打开-nas) 从电脑访问。已有安装请先备份，按[升级与回退指南](https://github.com/CliangL/CueSky/blob/v0.1.0-beta.1/community/UPGRADE.md)操作。

如果无法访问镜像仓库，可选择下方离线安装。两种方式只选一种。实况天气和江南选装仍需要容器能访问对应的网络服务。

## 离线安装

1. 安装带 Compose 的 Docker，使用 Linux 容器。下载发行页中与主机对应的 `.tar` 文件。Intel 和 AMD 选 amd64，Apple 芯片和 64 位 ARM 选 arm64。对照随附的 SHA256SUMS 核实文件。
2. 解压到空目录，进入含 `install.sh` 的文件夹，执行 `sh install.sh`。这是新装命令。首次运行无需从镜像仓库拉取。修改本机端口可改用 `CUESKY_PORT=18080 sh install.sh`。
3. 在同一台电脑用支持 WebGL 2 的桌面浏览器打开 [主页](http://127.0.0.1:8080/)，自定义端口时相应替换。首次从本机读取壁纸需要一些时间。

在 NAS 安装后，先从电脑[通过 SSH 打开并设密](community/SERVER.md#在电脑上通过-ssh-打开-nas)。家人直接访问请配置[局域网 HTTPS](community/SERVER.md#局域网-https)，不要把管理端口直接暴露到公网。镜像仓库可用状态以发行页为准。[在线升级与回退](community/UPGRADE.md)仅用于按发行版 Compose 方式部署的实例。

## 访问与管理

新装后，在运行服务的电脑上打开 [CueSky](http://127.0.0.1:8080/) 即可进入桌面。默认仅监听本机，设置 `CUESKY_PORT` 可更换本机端口。首次在受信任的管理设备上打开时，可以设置访问密码。选择「暂不设置」后，这个浏览器不会再提醒。

在「设置 → 通用」可切换访问方式。默认「公开访问」，所有能连接到该地址的人都可直接打开桌面，仅进入管理页时需要登录。选择「密码访问」后，打开桌面只需输入密码，勾选「记住密码」可在本设备保持登录 30 天。

**桌面和管理页共用一个密码。** 任何持有密码的人登录后都拥有全部管理权限。只想让家人使用桌面时，可保留公开访问，并由自己保管密码。详见[访问与管理](community/SERVER.md#访问与管理)。

浏览器各自保存个人导航、媒体和偏好。首次构建、真实天气和在线检查需要网络，从源码自建需另行设置天气联系信息，详见[运行与部署](community/SERVER.md)。

## 使用壁纸

- 在桌面打开「设置 → 壁纸与天气」。点击卡片预览，点「应用到桌面」保存。雪山湖泊保留在安装目录。
- 管理员可以在壁纸中心查看来源中的可选作品。可配置自己的 `CUESKY_FEED` 或本地签名目录，设为 `off` 关闭选装源。点击云下载卡片查看大小，确认后才下载。断网后仍可使用已下载的作品。
- 管理员将指针移到已下载的卡片上，点左上角的删除图标并确认。删除对该服务的所有使用者生效。清理当前壁纸时，本页回到雪山湖泊。
- 管理员点文件夹图标可导入单份 .cuesky。也可在启动前把额外成品放入只读的 `wallpapers/`，此时网页只选用，不增删。使用旧版目录挂载的用户升级时请同时加载 `community/compose.folders.yaml`，见[目录挂载](community/SERVER.md#可选的目录挂载)。

## 文件边界

.cuesky 是免口令的成品容器，包含播放数据和播放所需的密钥，解码后保持交付文件的原始字节。应用用内置公钥检验签名。签名用于发现冒用和改动。拥有文件的人可以读取播放数据，浏览器也能看到请求的图像。不要装入需要保密的原图、制作工程或个人信息。

- [单独安装、增量订阅和回退](community/gallery/README.md)
- [许可状态与第三方声明](community/rights/README.md)

独立版的自有程序代码采用 [MPL 2.0](LICENSE)。[适用范围](NOTICE.txt)列出第三方作品与独立素材的边界。官方壁纸、品牌、云兜和制作工坊单独管理。分发程序或压缩后的网页代码时，应向接收人说明如何取得对应版本的受许可源码。

[内容许可与数据说明](CONTENT.md) · [从源码运行](community/SERVER.md#直接使用-nodejs-24)

[按模板反馈问题](https://github.com/CliangL/CueSky/issues/new?title=%5BBeta%201%5D%20&body=%E8%AE%BE%E5%A4%87%E4%B8%8E%E6%9E%B6%E6%9E%84%0A%0A%E5%AE%89%E8%A3%85%E6%96%B9%E5%BC%8F%E5%92%8C%E7%89%88%E6%9C%AC%0A%0A%E6%B5%8F%E8%A7%88%E5%99%A8%E4%B8%8E%E7%89%88%E6%9C%AC%0A%0A%E5%A4%8D%E7%8E%B0%E6%AD%A5%E9%AA%A4%0A%0A%E9%A2%84%E6%9C%9F%E6%95%88%E6%9E%9C%0A%0A%E5%AE%9E%E9%99%85%E8%A1%A8%E7%8E%B0%0A%0A%E8%AF%B7%E9%9A%90%E8%97%8F%E5%9C%B0%E5%9D%80%E3%80%81%E8%B4%A6%E5%8F%B7%E5%92%8C%E5%87%AD%E6%8D%AE%E3%80%82)时请附版本、平台、浏览器、现象和复现步骤。请先隐去个人地址、密码、令牌和私人导航信息。
