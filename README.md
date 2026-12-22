# <img src="web/public/mark.svg" width="34" alt=""> CueSky · 把四季放进浏览器

**简体中文** · [English](README.en.md)　｜　**[在线体验](https://cuesky.pages.dev/)** · [11 秒实录](https://github.com/CliangL/CueSky/releases/download/v0.1.0-beta.1/demo.mp4) · [Docker 安装](#docker-安装) · [下载 Beta 1](https://github.com/CliangL/CueSky/releases/tag/v0.1.0-beta.1)

CueSky 是一款可以部署在电脑或 NAS 上的**浏览器导航主页**。打开新标签页就能搜索、访问收藏、查看日历。桌面背后的风景跟随你选的城市变化。清晨，阳光越过山脊。午后下起雨，河面泛起涟漪。等到夜里，星空转过了雪山。

![江南田园桌面，时钟和上海天气并排显示，下方是搜索、分类收藏、音乐和日历](docs/screenshots/desktop.webp)

*江南田园上的个性化桌面。图中的快捷方式、在线资讯和左上角扩展入口取决于配置与版本。[官方安装版](https://github.com/CliangL/CueSky/releases/download/v0.1.0-beta.1/desktop.png)内置雪山湖泊，江南田园可按需下载。*

## 先试一场雨

1. **[打开体验站](https://cuesky.pages.dev/)**，无需注册。在「设置 → 壁纸与天气」选择「江南田园」，点击「应用到桌面」。
2. 点击右上角的「调节天气与时刻」，选「夏季」，从「晴天」切到「大雨」。看远山如何隐入云雾，再看近处玻璃上的水滴和河里的雨圈。
3. 拖动时间轴，或点播放看一天的光影变化。按 `Esc` 退出模拟，恢复城市天气。双击桌面空白处，可以隐藏图标，单独看风景。

![江南田园夏季大雨，低云遮住山脊，玻璃上有水滴，河面浮起雨圈](docs/screenshots/jiangnan-rain.webp)

*夏季 · 10:23 · 大雨。下方控制条显示模拟时间和天气，预览使用北京时间。*

## 同一个河湾，四个季节

看右岸村口的树和左岸的田。春天花开，盛夏稻田铺满河岸，入秋树冠转黄，冬日积雪勾出了屋檐。对比下排两张同为 **07:59** 的画面，还能看到秋冬清晨的光线差别。

| 春 · 07:59 晴天 | 夏 · 04:59 晴天 |
| :---: | :---: |
| ![春季的江南河湾，白墙前开着粉白色的花](docs/screenshots/jiangnan-spring.webp) | ![夏日晨曦，粉色天空映入河道，田野浓绿](docs/screenshots/jiangnan-dawn.webp) |
| **秋 · 07:59 多云** | **冬 · 07:59 晴天** |
| ![秋季多云，橙黄的树木围绕收割后的田地](docs/screenshots/jiangnan-autumn.webp) | ![冬季晴天，太阳低悬在积雪的山脊和村落上方](docs/screenshots/jiangnan-winter.webp) |

日常使用时，**四季会自动更替**。CueSky 根据一年中的日期和城市纬度估算季节进程。近期气温资料充足时，持续偏暖会让春意提早、秋色推迟。江南田园沿用同一机位，让田地和植被随季节过渡。雪山湖泊还会参考过去最多 14 天的气温，模拟湖面冻结和消融。

上图是用「背景预览」选取的四个时刻。你可以随时看一场冬雪，实际天气模式下的景色则由所选城市和壁纸共同决定。

## 太阳、月亮和银河在哪里

![雪山湖泊夏夜，星群与银河横过山脊，湖面倒映山林和夜空](docs/screenshots/alpine-night.webp)

*雪山湖泊 · 夏季 · 22:45 · 晴天。试着把时间拖回日落，再看暮光褪去后显露的星空。*

- **太阳和月亮**　CueSky 用城市经纬度、日期和时刻估算日月的方位角和高度角，再按壁纸的镜头朝向和视野投影。太阳的高度影响晨昏色彩和地面亮度。月亮的盈亏、亮面朝向也随时间变化。
- **恒星与银河**　浏览器用当地恒星时计算星空相对于地平线的转动，把 HYG 星表和 NASA 银河星图投到同一片天空。山脊会挡住低处的星星，暮光、月光和云雾也会影响银河的可见度。
- **查看银心**　在「设置 → 壁纸与天气 → 天气与星空」展开「银河 · 银心」，可查银河中心的方向和高度角。如果它会穿过当地的地平线，还能查到预计的升起、到达最高点和落下时间。

## 从城市天气到画面

点击时钟旁的天气，可以搜索城市或区县，也可以授权浏览器定位。**定位在浏览器内匹配附近城市**，天气服务使用匹配到的城市坐标。切换城市会改变天气和天象，取景仍由你选择。比如，你可以在同一个江南河湾看成都与上海此刻的天空。

| 数据 | 画面如何响应 |
| --- | --- |
| 当前时段的模型预报 | 服务端自动获取并缓存天气。高、中、低层云量和风影响云层的厚薄、移动和透光，湿度与天气状况影响山间雾气。 |
| 降水与风 | 雨势改变雨丝、玻璃上的水滴和落在水面的雨圈。风会改变雨丝方向和水面波纹，江南的河道与雪山的湖面各有自己的水流和倒影。 |
| 天空、地形与水面 | 浏览器用 WebGL 2 分层渲染。山脊遮挡天体，云影改变地面受光，水面随光线和风雨更新。不同机位各自保留原有的山形和岸线。 |

官方安装版默认联网，向 [MET Norway](https://api.met.no/) 查询所选城市的预报（CC BY 4.0），向 [NASA POWER](https://power.larc.nasa.gov/) 查询历史气温。天气数据来自模型，和窗外的局部天气可能有差异。可设置 `CUESKY_WEATHER=off` 关闭查询，已安装的壁纸和手动预览仍可用。

[天气数据处理](preview/full/weather.js) · [季节计算](web/landscape/growth.js) · [日月与湖冰](web/landscape/climate.js) · [银河定位](web/landscape/galactic.js) · [数据与素材署名](community/rights/credits.txt)

## 日常导航

- **搜索与收藏**　搜索常用网站、直接输入网址或切换搜索引擎。用侧栏按分类整理入口，为同一服务设置内外网地址。
- **桌面布局**　拖动快捷方式、调整卡片大小，搭配日历、天气、本地音乐和照片。可让闲置时的图标和卡片淡出，移动鼠标即可唤回。
- **数据保存**　每个浏览器保留自己的导航、媒体和布局。访问设置与选装壁纸由自托管服务统一管理。

## Docker 安装

推荐使用支持 WebGL 2 的桌面浏览器。官方 [Docker 镜像](https://github.com/users/CliangL/packages/container/package/cuesky) 和离线包均内置完整动态版**雪山湖泊**。**江南田园 · 徽村河湾**可在安装后选装，约 533 MiB。GitHub 自动打包的源码只附几何样例。

使用 Git 和带 Compose 的 Docker，选择 Linux 容器。在没有 `CueSky` 子目录的位置执行，镜像会自动匹配 amd64 或 arm64，无需登录。

```sh
git clone --depth 1 --branch v0.1.0-beta.1 https://github.com/CliangL/CueSky.git
cd CueSky
docker compose -f community/compose.release.yaml up -d
```

在同一台电脑打开 [http://127.0.0.1:8080/](http://127.0.0.1:8080/)。自定义端口可在首次启动前将 `CUESKY_PORT=18080` 写入 `community/.env`。每个浏览器首次打开时会从主机加载壁纸，之后可复用缓存。

**NAS 用户**请先[通过 SSH 进入并设密](community/SERVER.md#在电脑上通过-ssh-打开-nas)，再配置[局域网 HTTPS](community/SERVER.md#局域网-https)。默认仅监听本机，请勿把管理端口直接暴露到公网。已有安装请先备份，再按[升级与回退指南](community/UPGRADE.md)操作。

<details>
<summary><b>无法拉取镜像时，用离线包新装</b></summary>

1. 从[发行页](https://github.com/CliangL/CueSky/releases/tag/v0.1.0-beta.1)下载一个 `.tar` 文件。Intel 或 AMD 选 amd64，Apple 芯片或 64 位 ARM 选 arm64。对照 `SHA256SUMS` 核实文件。
2. 准备 Docker、Compose 与 POSIX Shell。解压到空目录，进入含 `install.sh` 的文件夹，执行 `sh install.sh`。需要更换端口可改用 `CUESKY_PORT=18080 sh install.sh`。
3. 打开上面的本机地址，按需替换端口。离线安装无需拉取镜像。自动天气和在线选装仍需网络。

</details>

<details>
<summary><b>访问密码与壁纸管理</b></summary>

首次在受信任的管理设备打开时可设密码或选「暂不设置」。在「设置 → 通用」可切换公开访问和密码访问。公开访问允许能连接到此地址的人直接使用桌面，管理页仍需登录。密码访问支持「记住密码」，最长保持登录 30 天。

**桌面和管理共用一个密码，登录后拥有全部管理权限。** 只想让家人用桌面时，可保留公开访问，由自己保管管理密码。[访问与管理](community/SERVER.md#访问与管理)

管理员可在「设置 → 壁纸与天气」按需下载、导入或删除选装壁纸。删除会影响同一服务的所有用户。可用 `CUESKY_FEED` 指定选装源或设为 `off`。也可在启动前把成品放入只读的 `wallpapers/`，使用目录挂载时一并加载 `community/compose.folders.yaml`。[目录挂载](community/SERVER.md#可选的目录挂载) · [订阅与回退](community/gallery/README.md)

`.cuesky` 是免口令的成品文件。程序用内置公钥验证签名，文件内含播放所需的密钥与数据，接收者能读取播放内容。请勿放入机密信息。

</details>

## 源码与内容许可

CueSky 自有运行端代码采用 [MPL 2.0](LICENSE)。分发程序或压缩网页代码时，请告知接收者如何取得对应的受许可源码。[官方壁纸](CONTENT.md)含 AI 辅助制作素材，仅供个人使用与自托管。品牌、壁纸与制作工具另行管理。

[从源码运行](community/SERVER.md#直接使用-nodejs-24) · [许可范围](NOTICE.txt) · [第三方声明](community/rights/README.md) · [反馈问题](https://github.com/CliangL/CueSky/issues/new?title=%5BBeta%201%5D%20&body=%E8%AE%BE%E5%A4%87%E4%B8%8E%E6%9E%B6%E6%9E%84%0A%0A%E5%AE%89%E8%A3%85%E6%96%B9%E5%BC%8F%E5%92%8C%E7%89%88%E6%9C%AC%0A%0A%E6%B5%8F%E8%A7%88%E5%99%A8%E4%B8%8E%E7%89%88%E6%9C%AC%0A%0A%E5%A4%8D%E7%8E%B0%E6%AD%A5%E9%AA%A4%0A%0A%E9%A2%84%E6%9C%9F%E6%95%88%E6%9E%9C%0A%0A%E5%AE%9E%E9%99%85%E8%A1%A8%E7%8E%B0%0A%0A%E8%AF%B7%E9%9A%90%E8%97%8F%E5%9C%B0%E5%9D%80%E3%80%81%E8%B4%A6%E5%8F%B7%E5%92%8C%E5%87%AD%E6%8D%AE%E3%80%82)

反馈时请附版本、平台、浏览器和复现步骤，隐去个人地址、导航、密码和令牌。
