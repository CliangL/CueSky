# <img src="web/public/mark.svg" width="34" alt=""> CueSky · 把四季放进浏览器

**简体中文** · [English](README.en.md)　｜　**[CueSky 官网](https://cuesky.cliang.fun/)** · [壁纸库](https://cuesky.cliang.fun/wallpapers.html) · [暮色江湾](https://cuesky.cliang.fun/viewer.html#preview-jiangwan) · [拖动时间看江南](https://cuesky.cliang.fun/viewer.html#preview-jiangnan) · [雪山湖泊](https://cuesky.cliang.fun/viewer.html#preview-alpine) · [Docker 安装](#docker-安装) · [下载正式版](https://github.com/CliangL/CueSky/releases/latest) · [更新日志](#更新日志) · [Telegram 交流群](https://t.me/+oIwRaWavrcQ3ZTM9)

> [CueSky 0.1.10](https://github.com/CliangL/CueSky/releases/tag/v0.1.10) · 飞牛安装号 1.0.31 · [升级说明](community/UPGRADE.md)

CueSky 是一款可以自托管在电脑或 NAS 上的**浏览器起始页**。把常用网站、家里的服务和今天的待办放在一起。选一座城市，桌面上的日出、雨雪和星空就跟着当地的时间与天气变化，河湾两岸也会随季节换色。

**[▶ 播放 4K 宣传片](https://cliangl.github.io/CueSky/)**　37.5 秒 · 点击封面即可观看

[![播放 CueSky 四季宣传片，从江南春雨到雪山星空。久居城市，推开即是四季。](docs/screenshots/film.webp)](https://cliangl.github.io/CueSky/)

## 动画演示

点击卡片，在官网观看完整动画。探针和家庭网络使用模拟数据。

| [![雪山雷雨与湖冰、江南飘雪与浓雾、江湾暮色中的灯光](docs/screenshots/demo-weather.webp)](https://cuesky.cliang.fun/#demo-weather)<br>**[动态天气壁纸](https://cuesky.cliang.fun/#demo-weather)** | [![编辑桌面，保存书签并加入日历](docs/screenshots/demo-bookmarks.webp)](https://cuesky.cliang.fun/#demo-bookmarks)<br>**[书签与导航](https://cuesky.cliang.fun/#demo-bookmarks)** | [![小组件在三种尺寸间切换](docs/screenshots/demo-widgets.webp)](https://cuesky.cliang.fun/#demo-widgets)<br>**[桌面小组件](https://cuesky.cliang.fun/#demo-widgets)** |
| :---: | :---: | :---: |
| [![江南四季与夜晚的银河](docs/screenshots/demo-seasons.webp)](https://cuesky.cliang.fun/#demo-seasons)<br>**[四季与星空](https://cuesky.cliang.fun/#demo-seasons)** | [![在电脑和手机之间同步收藏](docs/screenshots/demo-sync.webp)](https://cuesky.cliang.fun/#demo-sync)<br>**[多端同步](https://cuesky.cliang.fun/#demo-sync)** | [![查看支持的设备和运行状态](docs/screenshots/demo-hosting.webp)](https://cuesky.cliang.fun/#demo-hosting)<br>**[轻松自托管](https://cuesky.cliang.fun/#demo-hosting)** |
| [![查看节点负载与上下行流量](docs/screenshots/demo-probe.webp)](https://cuesky.cliang.fun/#demo-probe)<br>**[VPS 探针](https://cuesky.cliang.fun/#demo-probe)** | [![跟随数据流查看家庭设备间的连接](docs/screenshots/demo-network.webp)](https://cuesky.cliang.fun/#demo-network)<br>**[家庭网络拓扑](https://cuesky.cliang.fun/#demo-network)** | [![天气和时间驱动 WebGL 2 实时渲染](docs/screenshots/demo-systems.webp)](https://cuesky.cliang.fun/#demo-systems)<br>**[技术开发](https://cuesky.cliang.fun/#demo-systems)** |

## 功能一览

| 从这里开始 | 可以做什么 |
| --- | --- |
| [动态壁纸](#动态壁纸) | 拖动一天的时间轴，切换四季和 10 种天气，调节风速 |
| [天气与星空](#看一场雨等银河升起) | 自动获取天气，查看日月运行、月相与银河方位，观察雨滴、倒影和湖冰 |
| [导航与布局](#你的浏览器桌面) | 搜索收藏、导入书签、切换内外网地址，自由排列图标和卡片 |
| [小组件](#桌面小组件) | 读新闻和 RSS、播放本地音乐、记录待办、并排查看不同城市的天气 |
| [家庭使用](#在-nas-上使用) | 管理共享壁纸、设置访问密码、接入自己的监控和网络拓扑 |
| [音乐与照片目录](#关联音乐和照片文件夹) | 给 Docker、飞牛或 Node.js 授权，随时关联曲库和照片轮播 |
| [探针与家庭设备](#探针看板与家庭设备监控) | 把已有监控面板和家庭拓扑加入主页，或查看 CueSky 所在环境的读数 |
| [安装与迁移](#docker-安装) | 选择镜像或离线包，设置端口，备份桌面，[升级与迁移](community/UPGRADE.md) |

[四季实景](#同一个河湾四个季节) · [渲染原理](#从城市到画面) · [常见问题](#常见问题) · [许可与反馈](#许可与反馈)

## 动态壁纸

[![点击进入江南田园互动预览。成都夏季 20:08，多云日落，面板可调时间、天气、季节和风速](docs/screenshots/preview.webp)](https://cuesky.cliang.fun/viewer.html#preview-jiangnan)

**点图进入预览**，或在桌面打开「设置 → 背景预览」。展开底部面板，试试这三组对比。

1. **看日落**　点「日落」，再慢慢拖到「暮色」，看山脊、云底和水面怎样一起变色。按 ▶ 可以播放一整天。
2. **比较雨势**　选「小雨」，把风速调到 10 km/h，再换成「大雨」。留意河面的雨圈和玻璃上汇成水流的雨滴。
3. **找银河**　打开[雪山湖泊](https://cuesky.cliang.fun/viewer.html#preview-alpine)，选「夏季、晴天、深夜」，拖动时间看星空转动。在官网按 `Esc` 返回壁纸库。

## 同一个河湾，四个季节

| 春 · 07:59 晴 | 夏 · 04:59 晴 |
| :---: | :---: |
| [![春花点缀村口，田地返青](docs/screenshots/jiangnan-spring.webp)](https://cuesky.cliang.fun/viewer.html#preview-jiangnan) | [![夏日晨曦，粉色天空映入河道](docs/screenshots/jiangnan-dawn.webp)](https://cuesky.cliang.fun/viewer.html#preview-jiangnan) |
| **秋 · 07:59 多云** | **冬 · 07:59 晴** |
| [![橙黄的树木围绕收割后的田地](docs/screenshots/jiangnan-autumn.webp)](https://cuesky.cliang.fun/viewer.html#preview-jiangnan) | [![积雪覆盖山林和屋檐，太阳刚越过山脊](docs/screenshots/jiangnan-winter.webp)](https://cuesky.cliang.fun/viewer.html#preview-jiangnan) |

**四季自动更替。** 看右岸村口的树，再看左岸的田。CueSky 按日期和城市纬度推算季节进程，再用近期气温调整花期和秋色。到了冬天，连续多日的冷暖还会影响雪山湖泊的冻结和消融。

## 看一场雨，等银河升起

| [江南田园 · 10:23 大雨](https://cuesky.cliang.fun/viewer.html#preview-jiangnan) | [雪山湖泊 · 22:45 晴夜](https://cuesky.cliang.fun/viewer.html#preview-alpine) |
| :---: | :---: |
| [![低云遮住山脊，雨滴沿玻璃落下，河面泛起雨圈](docs/screenshots/jiangnan-rain.webp)](https://cuesky.cliang.fun/viewer.html#preview-jiangnan) | [![银河横过雪山，湖面倒映山林和夜空](docs/screenshots/alpine-night.webp)](https://cuesky.cliang.fun/viewer.html#preview-alpine) |

- **天气跟随城市**　点时钟旁的天气选择城市，或允许浏览器定位。CueSky 自动获取当地天气。风吹动云层和树梢，雨势改变玻璃上的水滴和水面的波纹。
- **晨昏跟随太阳**　浏览器根据经纬度、日期和时刻计算太阳的方位和高度。日出与日落随地点和季节变化，山坡、云层和倒影一起变色。
- **夜空随时间转动**　月亮的方位、月相和亮面方向随时间变化。星空和银河按当地恒星时投影，云雾、月光和山脊影响能见度。

## 你的浏览器桌面

[![查看 CueSky 官网的江南桌面，包含搜索框、分组收藏、音乐、日历和资讯卡片](docs/screenshots/desktop.webp)](https://cuesky.cliang.fun/)

### 搜索与收藏

- **快速打开**　按 `Ctrl + K` 或 `⌘ + K` 聚焦搜索框，用 `↑` `↓` 选择收藏。选「站内」后，回车打开首条匹配结果。也可以输入完整网址，或切换 Google、百度和 Bing。
- **导入与整理**　打开「设置 → 导航与分组」，导入浏览器导出的 HTML 书签。CueSky 会跳过重复网址。可以把网站加入「常用」，也可以把相关图标合成文件夹。
- **同一个图标，两个地址**　给 NAS 服务填写普通网址和内网地址，在「设置 → 通用 → 访问方式」选择自动、内网或外网。每个浏览器可以独立选择。

### 布局与外观

点右上角「编辑布局」，拖动图标和小组件。选中卡片可调整尺寸，排好后可以锁定位置。在「图标外观」里调整毛玻璃的透明度、磨砂强度和图案颜色。

双击空白处隐藏桌面，再双击恢复。想让壁纸在闲置时自动显露，可在「通用」设置等待时间，移动鼠标就能恢复桌面。

### 一个桌面，多台设备

每个 CueSky 实例只有一个默认用户。两台电脑连接同一个实例，用管理密码登录后，桌面会自动同步。在书房调整收藏位置和卡片尺寸，回到客厅就能接着用。访客和在线预览只在当前浏览器保存。[迁移个人桌面](community/SERVER.md#迁移个人桌面)时可以导出独立备份，本机媒体文件需另存。

- **整理桌面**　导入前预览书签目录，添加自定义搜索引擎，按分组调整间距。调整布局可以撤销，也可以恢复命名版本。
- **自动选景**　按已有时段和天气规则切换已安装的壁纸，设置页可保存预览组合，暂不提供新建规则的入口。
- **管理设备**　可选[只读监控](community/SERVER.md#运行状态)，[容器管理](community/SERVER.md#独立-docker-管理扩展)需单独启用扩展。

## 桌面小组件

从「设置 → 添加小组件」选择卡片。试着把工作城市的天气和家乡的天气并排放，背景仍跟随桌面选定的城市。

| 卡片 | 用法 |
| --- | --- |
| 天气、时钟 | 为天气卡单独选城市，查看三日预报。为时钟选择时区 |
| 日历、正计时、倒计时 | 翻看月历和农历，记录纪念日或距离目标日期的天数 |
| 待办、备忘录、计算器 | 勾选任务、查看进度、随手记事或算一笔账 |
| 资讯聚合 | 切换微博热榜、新闻头条和 RSS。新桌面内置 Solidot、少数派和 BBC 中文，在「RSS 订阅」可恢复内置订阅或添加自选源，合计最多 20 个公开 HTTPS 订阅源，支持 RSS 和 Atom |
| 照片、IP 信息 | 顺序或随机轮播手选照片及[服务器相册](community/SERVER.md#关联音乐和照片目录)，查看服务器收到的直连地址，地址默认遮挡 |
| 音乐 | 在音乐卡片搜索和播放已关联的 NAS 或本机音频，查看播放列表、收藏和历史 |
| 书签夹、内嵌网页、自定义 HTML | 把一组收藏放到桌面，嵌入允许展示的网页，或用 HTML 和 CSS 制作静态卡片 |

## 从城市到画面

```mermaid
flowchart TD
    city["所选城市的经纬度"] --> weather["服务端获取并缓存天气"]
    city --> sky["日月和银河方位"]
    time["日期和时刻"] --> sky
    time --> seasons["四季与湖冰"]
    weather -->|近期气温| seasons
    weather -->|云量、风和降水| render["浏览器用 WebGL 2 实时渲染"]
    sky -->|光照与星空| render
    seasons --> render
    scene["壁纸中的山脊、植被与水岸"] --> render
    render --> desktop["动态桌面"]
```

[天气](web/openForecast.js) · [四季](web/landscape/growth.js) · [日月和湖冰](web/landscape/climate.js) · [银河](web/landscape/galactic.js) · [Open-Meteo](https://open-meteo.com/)（CC BY 4.0） · [MET Norway](https://api.met.no/)（CC BY 4.0） · [NASA POWER](https://power.larc.nasa.gov/)

[React 桌面](web/main.jsx) · [小组件](web/Widgets.jsx) · [浏览器存储](preview/full/runtime.js) · [Node.js 服务](community/server.mjs) · [壁纸中心](community/gallery/README.md)

## Docker 安装

[发行版 Compose](community/compose.release.yaml) · [源码构建](community/compose.yaml) · [配置目录挂载](community/compose.config.yaml) · [数据持久化](community/SERVER.md#桌面配置目录与账号数据库)

发行版内置雪山，江南可选装。开启官方壁纸更新后，可自动下载与当前版本配套的「暮色江湾」四季版，保留当前桌面。纯源码构建使用几何样例。本页对应 CueSky 0.1.10 源码。以下命令安装已发布的稳定版（Linux `amd64` / `arm64`）。

需要 NAS 曲库或照片轮播时，执行到 `cd CueSky` 后，改用[媒体文件夹指南](#关联音乐和照片文件夹)中的启动命令。

```sh
release=v0.1.10
git clone --depth 1 --branch "$release" https://github.com/CliangL/CueSky.git
cd CueSky
docker compose -f community/compose.release.yaml up -d
```

在安装主机上用支持 WebGL 2 的桌面浏览器打开 [http://127.0.0.1:8080/](http://127.0.0.1:8080/)。把它设为浏览器主页，启动时就能看到自己的桌面。

[Docker 镜像](https://github.com/users/CliangL/packages/container/package/cuesky) · [离线包与校验文件](https://github.com/CliangL/CueSky/releases/latest) · [安装与端口](community/SERVER.md) · [Node.js 24](community/SERVER.md#直接使用-nodejs-24)

## 在 NAS 上使用

1. **首次管理**　Docker 和 Node 默认只允许安装主机连接。先[通过 SSH 打开桌面并设置密码](community/SERVER.md#在电脑上通过-ssh-打开-nas)，再开启[局域网 HTTPS](community/SERVER.md#局域网-https)。[飞牛原生版](fnos/README.md)从飞牛桌面以管理员身份首次设密。网关管理仍需飞牛管理员身份。测试版可在应用设置中选开局域网 HTTP 端口，用 CueSky 密码单独登录。
2. **给家人使用**　在「设置 → 访问与密码」选择[公开或密码访问](community/SERVER.md#访问与管理)。公开模式下家人可免密打开桌面。**登录后即有全部管理权限**，包括改密和删除共享壁纸。
3. **更换壁纸**　发行镜像内置雪山湖泊。管理员可在「壁纸与天气」下载江南田园、导入 `.cuesky` 文件或管理更新。选中壁纸，点「应用到桌面」。
4. **接入设备**　按[探针与家庭设备指南](#探针看板与家庭设备监控)添加自己的监控面板。两个入口默认都关闭，可单独开启。

## 关联音乐和照片文件夹

**安装时可以跳过，之后随时关联。** 先让 CueSky 只读访问安装主机上的目录，再在桌面选择要用的文件夹。访客和在线预览只能使用浏览器导入的媒体。照片文件夹用于小组件轮播。

### Docker 只读挂载

在安装目录的 `community/.env` 里加入这两行，换成 Docker 宿主机上已存在的绝对路径。确保容器用户能进入目录并读取文件。

```dotenv
CUESKY_MUSIC_PATH=/mnt/media/Music
CUESKY_PHOTO_PATH=/mnt/media/Photos
```

首次使用发行镜像时，从项目根目录执行下面的命令。只用一类媒体时，省略另一项变量和对应的 `-f` 参数。

```sh
docker compose --env-file community/.env -f community/compose.release.yaml \
  -f community/compose.music.yaml -f community/compose.photos.yaml up -d
```

普通 Compose 安装后补挂载，在**原启动命令**的 `up -d` 前追加所需的媒体配置文件，保留原项目、端口、其他挂载和数据卷，再执行一次。仅重启容器不会新增挂载。已经由升级脚本管理的实例请先看[已选版本说明](community/UPGRADE.md#启动已选版本)，不要套用首次安装命令。

### 飞牛原生版和 Node.js

- [飞牛原生版](fnos/README.md#默认用户与媒体目录)可在安装、升级或「飞牛应用中心 → CueSky → 设置 → NAS 媒体文件夹」填写原始路径。另需在飞牛授予 CueSky 目录只读权限并重启应用。两项留空可在授权范围内自行选择，只填一项仅启用该类媒体。
- [Node.js](community/SERVER.md#关联音乐和照片目录) 在服务环境中设置 `CUESKY_MUSIC_DIRS=/mnt/media/Music` 和 `CUESKY_PHOTO_DIRS=/mnt/media/Photos`。每类可用冒号分隔多个绝对路径，修改后重启服务。

### 在桌面选择文件夹

1. 管理员打开「设置 → 媒体文件夹」。每行填一个完整路径，点该行的「保存」。用「添加目录」增加行，也可以点「浏览已授权目录」选择。权限不足时按提示在安装设备上授权，然后点「重新检查」。
2. **音乐**　在 `/music` 右侧填入音乐目录，如飞牛上的 `/vol1/media/Music`。可再添加 `/vol2/media/Concerts`。保存后扫描各目录及子目录，合并到曲库。
3. **照片**　在 `/photos` 右侧填入照片目录，如 `/vol1/media/Photos/旅行`。保存到已有轮播组件，或新建一个。还没有组件时，首次保存会自动创建。每个照片组件最多绑定 16 个目录。
4. **Docker**　按上面的挂载示例，分别填写 `/music` 和 `/photos` 或它们的子目录。若希望直接填写宿主机原始路径，请将对应目录只读挂载到容器内相同路径，并把容器内路径加入对应的目录环境变量。

页面使用期间约每 5 分钟检查一次，也可点「重新扫描」。取消关联会保留原文件。更多操作见[目录权限、轮播与排错](community/SERVER.md#关联音乐和照片目录)。

## 探针看板与家庭设备监控

公开版提供两个外部看板入口。**首次使用需要先准备看板**。远程探针由你选用的监控系统安装和管理，家庭设备也在原系统中添加。CueSky 不会自动扫描局域网。

| 主页入口 | 先在原系统完成 | 填入的网页地址示例 |
| --- | --- | --- |
| VPS 监控 | 按监控系统的指引在自己的服务器上安装探针，确认看板里能看到该服务器和最新采样时间 | `https://example.com/monitor/` |
| 家庭拓扑 | 在路由器管理页或家庭监控系统中打开设备列表或拓扑图，确认能看到要查看的设备 | `https://example.com/topology/` |

1. 用访问 CueSky 的浏览器直接打开自己的看板，复制**看板页面**的完整地址，替换上面的示例。使用 HTTPS 或内网 HTTP，地址不能与 CueSky 同源。请勿填写探针上报接口、账号密码或带登录令牌的分享链接。手填地址会随桌面备份，登录后会在同一实例间同步。
2. 进入「设置 → 监控与设备 → 主页导航」，将地址粘贴到对应一栏，点「保存并启用」。看到「已添加到主页导航」后，关闭设置，从主页打开对应入口，核对服务器采样时间或家庭设备列表。
3. **看板空白或要求登录**时，点「新窗口打开」。部分站点禁止嵌入，从 HTTPS 主页访问内网 HTTP 也需另开窗口。换设备后打不开时，先在该设备直接访问看板。`localhost` 指当前浏览器所在设备，手机访问 NAS 时要用手机能连接的 NAS 地址。
4. 点「连接设置」修改地址并「保存」。关闭开关会隐藏入口并保留地址。「清除」会移除地址。停用远程采集请到原监控系统操作。

### 只看 CueSky 运行状态

Docker 和 Node.js 管理员也可以启用内置[只读监控](community/SERVER.md#运行状态)，无需外部看板。默认关闭，读数范围取决于服务或容器能看到的资源。

1. Docker Compose 用户按[配置目录说明](community/SERVER.md#桌面配置目录与账号数据库)准备目录并设置 `CUESKY_CONFIG_PATH`，在 `community/.env` 中加入 `CUESKY_METRICS=on`。保留原启动命令里的项目和所有挂载，在 `up -d` 前加入 `-f community/compose.config.yaml`，重新执行。直接运行 Node.js 时，在服务环境中设置 `CUESKY_METRICS=on` 后重启服务。
2. 先设置管理密码，再登录，进入「设置 → 监控与设备 → 运行状态 · 只读」。点「刷新读数」核对时间、CPU、内存和数据卷可用空间。面板打开时约每 15 秒更新。要停用，把变量改为 `off` 并重新应用配置。

## 常见问题

**换一台电脑，收藏和布局会跟着过来吗？**

在「设置 → 访问与密码」设置管理密码。两台电脑登录同一服务后，收藏、分组、组件、布局、城市和壁纸选择会自动同步。免登录桌面和 Beta 2 用户可通过「备份与恢复」迁移 JSON。迁移服务时还要单独备份数据卷。

**端口 8080 被占用怎么办？**

首次安装时，在 `community/.env` 中写入 `CUESKY_PORT=9080`，重新执行上面的 Compose 启动命令，再用新端口访问。

**看不到江南田园的下载卡片怎么办？**

请核对[发行镜像版本](community/UPGRADE.md)，在「壁纸与天气」检查更新。下载由安装主机发起。若 NAS 连接不上下载源，可通过[壁纸中心](community/gallery/README.md)导入已取得的官方壁纸文件。

## 更新日志

### v0.1.10

1. 壁纸会根据设备负载自动调节画质。优先复用光照计算，负载持续偏高时再减少云层和反射采样，恢复流畅后逐步恢复细节。桌面保留原图和输出分辨率。
2. 加快三张壁纸首次出现动态画面的速度，改善部分 Windows 核显的兼容性、大雨和车流播放的流畅度。
3. 飞牛版会自动复查暂时不可读的音乐子目录。新增供目录所有者选用的权限继承工具，帮助读取新导入的专辑和歌词。详见[飞牛说明](fnos/README.md)。

### v0.1.9

1. 改善雾天远近层次、中低云随风变化、玻璃幕墙反光、室内光影、冰面和日间车流。配套的暮色江湾壁纸更新改善山脚和远楼的分界。
2. 照片卡片默认随机播放，停留时间和切换动画随照片变化。大音乐卡加入曲目列表、搜索和同步歌词。按卡片尺寸调整内容和操作。
3. 飞牛应用恢复桌面图标，可查看内网地址、修改独立端口和设置公网入口。修复已授权音乐目录误报失效，递归扫描可读子目录，并提示受限文件。
4. 改进桌面快捷操作、键盘移动和触屏手势。

### v0.1.8

1. 改善暮色江湾清晨的远楼层次和山脊色调，保留 4K 动画和倒影。
2. 修复背景预览被设置窗口遮挡的问题。退出后回到之前的设置页面。
3. 改进手机和平板设置导航、图标、触控范围与键盘操作，区分不同安装方式的更新状态。
4. 加强发行内容审核和镜像发布校验。

### v0.1.7

1. 优化江湾的车流、光影和倒影绘制，减少 GPU 排队造成的卡顿。
2. 改进三景的多线程计算与动画调度，保留 4K 输出和原有特效。
3. 优化壁纸缓存与加载，升级时保留用户已移除壁纸的选择。

### v0.1.6

1. 加快动态壁纸加载，重复打开时优先使用本地缓存。
2. 改善江湾车流卡顿，让车灯与水面倒影同步移动。
3. 恢复江南四季高清细节，江湾楼灯随当地天色和天气变化。
4. 改善 Windows 浏览器黑屏、闪烁和动画中断问题。
5. 支持滑动调整图标大小并实时预览布局，合并重复的媒体设置。

### v0.1.5

1. 提升三套壁纸在电脑高分屏和手机上的清晰度。
2. 从后台返回时优先显示已渲染的清晰画面，改善动态壁纸加载失败时的持续模糊。
3. 调整江南和江湾白天的河水颜色，保留岸边和深水的层次。
4. 音乐和照片可分别关联多个已授权目录，递归扫描子目录。
5. 简化媒体文件夹设置，补充授权和挂载提示。

### v0.1.4

1. 支持精简版四季壁纸，省去分时备用图，保留旧版壁纸兼容性。打开时先显示模糊背景，动态画面就绪后渐显。
2. 管理员在「设置 → 壁纸与天气」检查更新，点击预览图上的「可更新」即可升级对应壁纸。
3. 优化高分屏下江湾的窗玻璃反射、地板倒影和动态画面流畅度。

### v0.1.3

- 手机按可见范围分配主纹理，回收重复的季节底图。高负载时减少环境光计算，优先保持画面流畅。
- 雨圈大小与疏密随雨量、距离变化，近水强雨可见飞溅。玻璃反射与折射、沿岸楼群倒影和桥面遮挡按场景数据计算。
- 更新「暮色江湾」四季壁纸的播放支持。开启官方壁纸更新后，兼容的壁纸可单独下载，不会自动切换桌面。
- 统一预览面板与删除确认框，修正雪山夜间白边、江南阴天晨光和雨云。新安装默认开启内置 RSS，升级保留原有选择。
- 飞牛可自选局域网端口。飞牛和 Docker 可从已授权的目录关联音乐与照片，修复照片轮播同步冲突。

### v0.1.1 · 2026 年 12 月 26 日

- **桌面同步**　登录同一服务后，收藏、分组、布局和设置自动同步。备份可导出默认桌面、设置和图标。
- **动态天气**　桌面和壁纸共用 [Open-Meteo](https://open-meteo.com/en/terms) 天气数据。少云时能看到稀疏云层，雪山远岸的水波更清晰，无风时湖面也有轻微波纹。
- **壁纸下载**　关闭设置后下载会继续，重新打开即可查看进度。

**升级前请先备份桌面、配置、媒体和完整数据目录。** 本版保留原管理员桌面和密码，只使用一个默认用户。升级会永久删除旧子账户及其桌面、分享、会话和曲库授权。请关闭旧标签页，按[升级说明](community/UPGRADE.md)操作。

飞牛请在应用中心原地升级，用原地址重新登录。早期测试包 `cuesky` 的数据无法自动迁移到原生包 `com.cliang.cuesky`。

### v0.1.0 · 2026 年 12 月 24 日

首个正式版上线，支持动态天气壁纸、收藏管理、RSS 订阅和本地及 NAS 音乐播放，提供 Docker、Node.js 和飞牛原生安装包。

[全部发行包](https://github.com/CliangL/CueSky/releases) · [早期测试版迁移说明](community/UPGRADE.md#从首批预览版进入正式版)

## 一起聊聊 CueSky

**下一张壁纸，你想在窗外看到什么风景？**

[GitHub 项目主页](https://github.com/CliangL/CueSky) · [QQ 交流群 · 1141538275](https://qm.qq.com/q/VMA8IoHxOU)。

欢迎大家[加入 CueSky 的 Telegram 交流群](https://t.me/+oIwRaWavrcQ3ZTM9)，晒晒自己的桌面，聊聊部署经验。哪里用着不顺手、希望增加什么功能，都可以来群里告诉我。

[<img src="docs/telegram.jpg" width="160" alt="扫码加入 CueSky Telegram 交流群">](https://t.me/+oIwRaWavrcQ3ZTM9)

[<img src="docs/qq.png" width="180" alt="扫码加入 CueSky QQ 交流群">](https://qm.qq.com/q/VMA8IoHxOU)

## 许可与反馈

运行端采用 [MPL 2.0](LICENSE)。[官方壁纸](CONTENT.md) 仅供个人使用与自托管。

[许可范围](NOTICE.txt) · [第三方声明](community/rights/README.md) · [数据与素材署名](community/rights/credits.txt) · [反馈问题](https://github.com/CliangL/CueSky/issues)
