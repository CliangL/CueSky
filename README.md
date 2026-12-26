# <img src="web/public/mark.svg" width="34" alt=""> CueSky · 把四季放进浏览器

**简体中文** · [English](README.en.md)　｜　**[体验桌面](https://cuesky.pages.dev/)** · [拖动时间看江南](https://cuesky.pages.dev/#preview-jiangnan) · [雪山湖泊](https://cuesky.pages.dev/#preview-alpine) · [Docker 安装](#docker-安装) · [下载正式版](https://github.com/CliangL/CueSky/releases/latest) · [更新日志](#更新日志) · [Telegram 交流群](https://t.me/+oIwRaWavrcQ3ZTM9)

> CueSky 0.1.1。安装包和镜像请以正式发行页为准。

CueSky 是一款可以自托管在电脑或 NAS 上的**浏览器起始页**。把常用网站、家里的服务和今天的待办放在一起。选一座城市，桌面上的日出、雨雪和星空就跟着当地的时间与天气变化，河湾两岸也会随季节换色。

**[▶ 播放 4K 宣传片](https://cliangl.github.io/CueSky/)**　37.5 秒 · 点击封面即可观看

[![播放 CueSky 四季宣传片，从江南春雨到雪山星空。久居城市，推开即是四季。](docs/screenshots/film.webp)](https://cliangl.github.io/CueSky/)

## 功能一览

| 从这里开始 | 可以做什么 |
| --- | --- |
| [动态壁纸](#动态壁纸) | 拖动一天的时间轴，切换四季和 10 种天气，调节风速 |
| [天气与星空](#看一场雨等银河升起) | 自动获取天气，查看日月运行、月相与银河方位，观察雨滴、倒影和湖冰 |
| [导航与布局](#你的浏览器桌面) | 搜索收藏、导入书签、切换内外网地址，自由排列图标和卡片 |
| [小组件](#桌面小组件) | 读新闻和 RSS、播放本地音乐、记录待办、并排查看不同城市的天气 |
| [家庭使用](#在-nas-上使用) | 管理共享壁纸、设置访问密码、接入自己的监控和网络拓扑 |
| [安装与迁移](#docker-安装) | 选择镜像或离线包，设置端口，备份桌面，[升级与迁移](community/UPGRADE.md) |

[四季实景](#同一个河湾四个季节) · [渲染原理](#从城市到画面) · [常见问题](#常见问题) · [许可与反馈](#许可与反馈)

## 动态壁纸

[![点击进入江南田园互动预览。成都夏季 20:08，多云日落，面板可调时间、天气、季节和风速](docs/screenshots/preview.webp)](https://cuesky.pages.dev/#preview-jiangnan)

**点图进入预览**，或在桌面打开「设置 → 背景预览」。展开底部面板，试试这三组对比。

1. **看日落**　点「日落」，再慢慢拖到「暮色」，看山脊、云底和水面怎样一起变色。按 ▶ 可以播放一整天。
2. **比较雨势**　选「小雨」，把风速调到 10 km/h，再换成「大雨」。留意河面的雨圈和玻璃上汇成水流的雨滴。
3. **找银河**　打开[雪山湖泊](https://cuesky.pages.dev/#preview-alpine)，选「夏季、晴天、深夜」，拖动时间看星空转动。按 `Esc` 退出模拟，恢复城市天气。

## 同一个河湾，四个季节

| 春 · 07:59 晴 | 夏 · 04:59 晴 |
| :---: | :---: |
| [![春花点缀村口，田地返青](docs/screenshots/jiangnan-spring.webp)](https://cuesky.pages.dev/#preview-jiangnan) | [![夏日晨曦，粉色天空映入河道](docs/screenshots/jiangnan-dawn.webp)](https://cuesky.pages.dev/#preview-jiangnan) |
| **秋 · 07:59 多云** | **冬 · 07:59 晴** |
| [![橙黄的树木围绕收割后的田地](docs/screenshots/jiangnan-autumn.webp)](https://cuesky.pages.dev/#preview-jiangnan) | [![积雪覆盖山林和屋檐，太阳刚越过山脊](docs/screenshots/jiangnan-winter.webp)](https://cuesky.pages.dev/#preview-jiangnan) |

**四季自动更替。** 看右岸村口的树，再看左岸的田。CueSky 按日期和城市纬度推算季节进程，再用近期气温调整花期和秋色。到了冬天，连续多日的冷暖还会影响雪山湖泊的冻结和消融。

## 看一场雨，等银河升起

| [江南田园 · 10:23 大雨](https://cuesky.pages.dev/#preview-jiangnan) | [雪山湖泊 · 22:45 晴夜](https://cuesky.pages.dev/#preview-alpine) |
| :---: | :---: |
| [![低云遮住山脊，雨滴沿玻璃落下，河面泛起雨圈](docs/screenshots/jiangnan-rain.webp)](https://cuesky.pages.dev/#preview-jiangnan) | [![银河横过雪山，湖面倒映山林和夜空](docs/screenshots/alpine-night.webp)](https://cuesky.pages.dev/#preview-alpine) |

- **天气跟随城市**　点时钟旁的天气选择城市，或允许浏览器定位。CueSky 自动获取当地天气。风吹动云层和树梢，雨势改变玻璃上的水滴和水面的波纹。
- **晨昏跟随太阳**　浏览器根据经纬度、日期和时刻计算太阳的方位和高度。日出与日落随地点和季节变化，山坡、云层和倒影一起变色。
- **夜空随时间转动**　月亮的方位、月相和亮面方向随时间变化。星空和银河按当地恒星时投影，云雾、月光和山脊影响能见度。在「壁纸与天气 → 天气与星空」可查看银心的方位和高度。

## 你的浏览器桌面

[![打开 CueSky 桌面，体验江南山水前的搜索框、分组收藏、音乐、日历和资讯卡片](docs/screenshots/desktop.webp)](https://cuesky.pages.dev/)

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
- **自动选景**　按时段和天气切换已安装的壁纸，保存喜欢的预览组合，随时改回手动选择。
- **管理设备**　可选[只读监控](community/SERVER.md#运行状态)，[容器管理](community/SERVER.md#独立-docker-管理扩展)需单独启用扩展。

## 桌面小组件

从「设置 → 添加小组件」选择卡片。试着把工作城市的天气和家乡的天气并排放，背景仍跟随桌面选定的城市。

| 卡片 | 用法 |
| --- | --- |
| 天气、时钟 | 为天气卡单独选城市，查看三日预报。为时钟选择时区 |
| 日历、正计时、倒计时 | 翻看月历和农历，记录纪念日或距离目标日期的天数 |
| 待办、备忘录、计算器 | 勾选任务、查看进度、随手记事或算一笔账 |
| 资讯聚合 | 切换微博热榜、新闻头条和 RSS。新桌面内置 Solidot、少数派和 BBC 中文，在「RSS 订阅」可恢复内置订阅或添加自选源，合计最多 20 个公开 HTTPS 订阅源，支持 RSS 和 Atom |
| 照片、IP 信息 | 轮播本机相册，查看服务器收到的直连地址，地址默认遮挡 |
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

以下命令安装 CueSky 0.1.1（Linux `amd64` / `arm64`）。

```sh
release=v0.1.1
git clone --depth 1 --branch "$release" https://github.com/CliangL/CueSky.git
cd CueSky
docker compose -f community/compose.release.yaml up -d
```

在安装主机上用支持 WebGL 2 的桌面浏览器打开 [http://127.0.0.1:8080/](http://127.0.0.1:8080/)。把它设为浏览器主页，启动时就能看到自己的桌面。

[Docker 镜像](https://github.com/users/CliangL/packages/container/package/cuesky) · [离线包与校验文件](https://github.com/CliangL/CueSky/releases/latest) · [安装与端口](community/SERVER.md) · [Node.js 24](community/SERVER.md#直接使用-nodejs-24)

## 在 NAS 上使用

1. **首次管理**　Docker 和 Node 默认只允许安装主机连接。先[通过 SSH 打开桌面并设置密码](community/SERVER.md#在电脑上通过-ssh-打开-nas)，再开启[局域网 HTTPS](community/SERVER.md#局域网-https)。[飞牛原生版](fnos/README.md)从飞牛桌面打开，首次设密和登录均需飞牛管理员身份。
2. **给家人使用**　在「设置 → 访问与密码」选择[公开或密码访问](community/SERVER.md#访问与管理)。公开模式下家人可免密打开桌面。**登录后即有全部管理权限**，包括改密和删除共享壁纸。
3. **更换壁纸**　发行镜像内置雪山湖泊。管理员可在「壁纸与天气」下载江南田园、导入 `.cuesky` 文件或管理更新。选中壁纸，点「应用到桌面」。
4. **接入设备**　在「监控与设备」分别填写自己的监控面板和网络拓扑地址。这两项默认关闭，连接设置仅保存在当前浏览器。

## 常见问题

**换一台电脑，收藏和布局会跟着过来吗？**

在「设置 → 访问与密码」设置管理密码。两台电脑登录同一服务后，收藏、分组、组件、布局、城市和壁纸选择会自动同步。免登录桌面和 Beta 2 用户可通过「备份与恢复」迁移 JSON。迁移服务时还要单独备份数据卷。

**端口 8080 被占用怎么办？**

首次安装时，在 `community/.env` 中写入 `CUESKY_PORT=9080`，重新执行上面的 Compose 启动命令，再用新端口访问。

**看不到江南田园的下载卡片怎么办？**

请核对[发行镜像版本](community/UPGRADE.md)，在「壁纸与天气」检查更新。下载由安装主机发起。若 NAS 连接不上下载源，可通过[壁纸中心](community/gallery/README.md)导入已取得的官方壁纸文件。

## 更新日志

### 飞牛安装候选 1.0.19 · 2026 年 12 月 26 日

稀疏云层更清晰，雪山远岸水波更明显。升级会永久删除子账户及相关数据，请先备份。

### 飞牛安装候选 1.0.18 · 2026 年 12 月 26 日

开场水面和完整画面使用同一时钟，避免在慢帧后出现时间偏差。升级会永久删除子账户及相关数据，请先备份。

### 飞牛安装候选 1.0.17 · 2026 年 12 月 26 日

本候选版仅保留一个默认用户，沿用原管理密码和原管理员桌面。**升级将永久删除旧子账户及其桌面、分享、会话和曲库授权。** 各浏览器在打开新版时清理对应的本机数据。飞牛版请以飞牛管理员身份重新登录。以下历史版本按当时的功能记录。

程序版本沿用 0.1.1，统一桌面编辑、订阅管理和站点托管提示。飞牛打包前会逐件核对相同批次的网关镜像与相对路径前端。安装序号供新包使用，商店状态以应用中心为准。

天气默认使用 [Open-Meteo](https://open-meteo.com/en/terms)，个人非商业使用无需填写密钥。部署范围和配额见[运行指南](community/SERVER.md)。

### CueSky 0.1.1 · 源码更新 · 2026 年 12 月 25 日

本次同步对应飞牛安装候选 **1.0.16**。这是源码记录，不表示飞牛已上架或新镜像已发布。

- **天气**：修正部分多云时段被显示为晴天的问题。桌面与壁纸共用云量和预报时刻。该历史版本默认使用 MET Norway。
- **下载壁纸**：按已传输字节显示进度。关闭设置后仍可查看，重新打开会接回原任务，不重复下载。修复已安装壁纸封面显示。
- **多设备桌面**：同一服务、同一账号自动同步收藏、布局和图标。访客数据留在当前浏览器。
- **备份与恢复**：单独导出桌面、设置和图标。新版仅备份默认桌面，不导出密码、壁纸文件或音乐。
- **日常使用**：支持双击改分组名、管理收藏及内置 RSS，设置窗口可以拖动。应用介绍和设置显示完整 GitHub 链接及 QQ 交流群。
- **动态壁纸**：雪山、江南和兼容的新场景共用程序化高空云。切换壁纸时保留天气演化进度。

**升级前**请先备份应用数据并保留原浏览器的网站数据。飞牛请原地升级，不要先卸载；用原地址和账号核对桌面。详见[升级说明](community/UPGRADE.md)。

### v0.1.0 正式版 · 2026 年 12 月 24 日

本版接续 0.2.0 Beta 5。支持管理员与普通子账号、独立桌面和密码重置；设置内逐级管理，显示可识别的局域网和公网入口。音乐卡片可直接搜索和播放本机及授权 NAS 曲库。内置三条 RSS，修复壁纸预览与局域网动态效果。飞牛提供原生 x86 和 ARM 包，升级序号 1.0.11。

旧版可能无法自动识别这次编号变化，请先备份，再用正式版脚本按[迁移说明](community/UPGRADE.md)操作。

### 程序预发布版 · 2026 年 12 月 23 日

| 版本与提交 | 主要变化 | 运行检查 |
| --- | --- | --- |
| [0.2.0 Beta 5](https://github.com/CliangL/CueSky/commit/f1361f1071ed8e9146908373b0ca6c2a3d990343) | **缩短首屏等待** · 4K 原图和动态贴图可以同时加载，完整动态画面准备好后，预览图再淡出。直达江南田园时只预载当前场景；在线预览再次打开雪山湖泊时，可复用已校验的原图。 | [通过](https://github.com/CliangL/CueSky/actions/runs/51260234915) |
| [0.2.0 Beta 4](https://github.com/CliangL/CueSky/commit/5f34eefd4cfda1e62fcc699cd096ef9d290ae03b) | **云雾、雨丝与水面联动** · 雪山湖泊和江南田园共用一套风场。低云和山雾会向远处飘、向眼前移动，也会被山体遮挡；雨丝和水面波纹随风向、风速和降雨强度变化。原有 4K 素材和已安装的壁纸都能继续使用。 | [通过](https://github.com/CliangL/CueSky/actions/runs/51252405634) |
| [0.2.0 Beta 3](https://github.com/CliangL/CueSky/commit/8ce45f0ed1c0d83475c825b45a43e0713e6946d6) | **修复触屏误删** · 进入「编辑布局」后，点一下图标就能修改卡片。手机上拖动图标和点击减号分开处理，减少整理桌面时误删快捷方式的情况。 | [通过](https://github.com/CliangL/CueSky/actions/runs/51230510998) |
| [0.2.0 Beta 2](https://github.com/CliangL/CueSky/commit/82b26bb793d250b6e0f68d3b6457f6e095f044dd) | **桌面编辑、备份与升级** · 打开主页先看到 1080p 模糊预览，动态画面就绪后渐显。长按网址进入编辑，拖到左侧可换分组，点减号可移除。支持下载、删除指定桌面备份和导入本地备份。在线预览接入微博热榜、新闻头条和公开 HTTPS RSS。旧版单机 Compose 可迁移，启用宿主机更新服务后，管理员能在设置中确认升级；升级失败会自动恢复。 | [通过](https://github.com/CliangL/CueSky/actions/runs/51226724753) |
| [0.2.0 Beta 1](https://github.com/CliangL/CueSky/commit/dcdb4d33d7e8912aa081b56eeab2fea46198eb24) | **手机与折叠屏** · 手机横竖屏切换、折叠屏展开时，图标会按可用宽度重新排列。修复侧栏偏移和滚动露黑，保留四季背景和动态天气。右上角可以一键切换内外网网址，鼠标移入快捷图标时会轻晃一次。新增程序和壁纸更新提醒，由用户决定是否安装。 | [通过](https://github.com/CliangL/CueSky/actions/runs/51210118038) |

### 飞牛安装包 · 2026 年 12 月 23–24 日

以下为飞牛早期适配记录。共用功能已并入正式版；商店上架时间以飞牛审核为准。

| 包版本 | 主要变化 |
| --- | --- |
| 1.0.10 | 管理后台移入「设置 → 通用」，左侧保留分类，右侧逐级进入访问权限、壁纸管理和服务与网络。通用设置显示可识别的局域网及公网入口。管理员和子账号均可使用 6 位纯数字密码。 |
| 1.0.9 | 商店显示名称改为「CueSky 动态壁纸/导航」，更新简介，保留原图标和桌面短名称 CueSky。 |
| 1.0.8 | 移除第三方在线曲目检索。音乐卡片只搜索和播放本机导入的音频及当前账号获授权的 NAS 音乐，支持按歌名、歌手、专辑和文件夹组合搜索。 |
| 1.0.7 | 音乐卡片可直接搜索，新增播放列表、收藏和历史。新桌面内置 Solidot、少数派、BBC 中文；旧桌面可恢复缺少的订阅，单个订阅源超时不再拖住其他来源。 |
| 1.0.6 | 修复壁纸缩略图，精简主页和设置。新增管理员、普通子账号和密码重置，账号间桌面数据隔离。可按账号关联授权的 NAS 音乐目录并播放，也曾试验在线曲目检索。 |
| 1.0.5 | 修复局域网和 HTTP 域名访问时壁纸只显示静态画面的问题。点击飞牛桌面图标可在浏览器独立打开主页。 |
| 1.0.4 | 修复从应用中心打开后找不到页面的问题。 |
| 1.0.3 | 改为飞牛原生安装包，内置 Node.js 运行环境和雪山湖泊壁纸。新用户无需安装 Docker，也无需另拉镜像。 |
| 1.0.2 | 安装时复用本机已有的对应版本镜像，减少重复下载。新设备首次安装仍需联网拉取镜像。 |
| 1.0.1 | 修复网关路径下动态资源加载失败、升级后入口失效等问题。支持卸载时选择保留或删除数据，程序更新交给飞牛应用中心。 |
| 1.0.0 | 首个飞牛测试包。通过飞牛统一网关进入主页，首次设密由飞牛管理员操作，应用数据保存在 NAS。 |

升级前请备份默认用户桌面和配置。早期飞牛测试包 `cuesky` 与原生包 `com.cliang.cuesky` 使用不同包名，数据不会自动迁移。公网地址仅在识别到入口时显示，应用不会自动开启端口映射。

[程序提交对照](https://github.com/CliangL/CueSky/compare/d08f8daa669a9923a813c476433d5bf630f036a7...f1361f1071ed8e9146908373b0ca6c2a3d990343) · [飞牛早期提交（至 1.0.1）](https://github.com/CliangL/CueSky/compare/f1361f1071ed8e9146908373b0ca6c2a3d990343...a925a74614a552b07566525390c5c9221f196ae0) · [全部预发布版](https://github.com/CliangL/CueSky/releases)

## 一起聊聊 CueSky

**下一张壁纸，你想在窗外看到什么风景？**

[GitHub 项目主页](https://github.com/CliangL/CueSky) · QQ 交流群：**1141538275**（可在「设置 → 系统更新」或「关于与隐私」复制群号）。

欢迎大家[加入 CueSky 的 Telegram 交流群](https://t.me/+oIwRaWavrcQ3ZTM9)，晒晒自己的桌面，聊聊部署经验。哪里用着不顺手、希望增加什么功能，都可以来群里告诉我。

[<img src="docs/telegram.jpg" width="160" alt="扫码加入 CueSky Telegram 交流群">](https://t.me/+oIwRaWavrcQ3ZTM9)

## 许可与反馈

运行端采用 [MPL 2.0](LICENSE)。[官方壁纸](CONTENT.md) 仅供个人使用与自托管。

[许可范围](NOTICE.txt) · [第三方声明](community/rights/README.md) · [数据与素材署名](community/rights/credits.txt) · [反馈问题](https://github.com/CliangL/CueSky/issues)
