# <img src="web/public/mark.svg" width="34" alt=""> CueSky · 把四季放进浏览器

**简体中文** · [English](README.en.md)　｜　**[拖动时间看江南](https://cuesky.pages.dev/#preview-jiangnan)** · [雪山湖泊](https://cuesky.pages.dev/#preview-alpine) · [体验桌面](https://cuesky.pages.dev/) · [Docker 安装](#docker-安装) · [下载 Beta 2](https://github.com/CliangL/CueSky/releases/tag/v0.1.0-beta.2)

CueSky 是一款可以部署在电脑或 NAS 上的**浏览器导航主页**。打开新标签页，搜索、收藏和日历都在手边。窗外的城市入夜时，桌面上的山河也渐渐亮起星光。

[![点击进入江南田园互动预览。成都夏季 20:08，多云日落，面板可调时间、天气、季节和风速](docs/screenshots/preview.webp)](https://cuesky.pages.dev/#preview-jiangnan)

**点图进入预览**，拖动时间轴，或按 ▶ 看一天的光影。试着把多云换成大雨，再把夏季切到冬季。按 `Esc` 回到桌面。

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

[天气](preview/full/weather.js) · [四季](web/landscape/growth.js) · [日月和湖冰](web/landscape/climate.js) · [银河](web/landscape/galactic.js) · [MET Norway](https://api.met.no/)（CC BY 4.0） · [NASA POWER](https://power.larc.nasa.gov/)

## 你的浏览器桌面

[![江南田园上的桌面布局，包含搜索、分类收藏、音乐、日历和资讯](docs/screenshots/desktop.webp)](https://cuesky.pages.dev/#preview-jiangnan)

切换搜索引擎，按组整理收藏，为同一服务设置内外网地址。拖动图标和小组件，搭配日历、本地音乐、微博热榜、新闻和 RSS。可备份桌面设置，也可接入自己的监控与网络拓扑页面。双击空白处隐藏桌面，再双击即可恢复。

## Docker 安装

```sh
git clone --depth 1 --branch v0.1.0-beta.2 https://github.com/CliangL/CueSky.git
cd CueSky
docker compose -f community/compose.release.yaml up -d
```

用支持 WebGL 2 的桌面浏览器打开 [http://127.0.0.1:8080/](http://127.0.0.1:8080/)。NAS 用户请先[通过 SSH 设密](community/SERVER.md#在电脑上通过-ssh-打开-nas)，再开启[局域网 HTTPS](community/SERVER.md#局域网-https)。

[Docker 镜像](https://github.com/users/CliangL/packages/container/package/cuesky) · [安装与端口设置](community/SERVER.md) · [访问与管理](community/SERVER.md#访问与管理) · [壁纸管理](community/gallery/README.md) · [升级与回退](community/UPGRADE.md)

## 许可与反馈

运行端采用 [MPL 2.0](LICENSE)。[官方壁纸](CONTENT.md) 仅供个人使用与自托管。

[许可范围](NOTICE.txt) · [第三方声明](community/rights/README.md) · [数据与素材署名](community/rights/credits.txt) · [反馈问题](https://github.com/CliangL/CueSky/issues)
