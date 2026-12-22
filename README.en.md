# <img src="web/public/mark.svg" width="34" alt=""> CueSky · Four seasons in your browser

[简体中文](README.md) · **English**　｜　**[Explore Jiangnan](https://cuesky.pages.dev/#preview-jiangnan)** · [Alpine Lake](https://cuesky.pages.dev/#preview-alpine) · [Try the desktop](https://cuesky.pages.dev/) · [Install with Docker](#install-with-docker) · [Download Beta 2](https://github.com/CliangL/CueSky/releases/tag/v0.1.0-beta.2)

CueSky is a **self-hosted browser start page** for your computer or NAS. Open a new tab to search, launch a bookmark or check your calendar. As night falls in your chosen city, stars begin to appear above the landscape.

[![Open the interactive Jiangnan preview. The controls show a cloudy summer sunset in Chengdu at 20:08, with sliders for time and wind speed](docs/screenshots/preview.webp)](https://cuesky.pages.dev/#preview-jiangnan)

**Click the image to open the preview.** Drag the timeline or press ▶ to watch a day unfold. Try heavy rain (大雨), then switch to winter (冬季). Press `Esc` to return to the desktop.

## One river bend, four seasons

| Spring · 07:59 Clear | Summer · 04:59 Clear |
| :---: | :---: |
| [![Blossoms by the village and new growth in the fields](docs/screenshots/jiangnan-spring.webp)](https://cuesky.pages.dev/#preview-jiangnan) | [![A pink summer sky reflected in the river at dawn](docs/screenshots/jiangnan-dawn.webp)](https://cuesky.pages.dev/#preview-jiangnan) |
| **Autumn · 07:59 Cloudy** | **Winter · 07:59 Clear** |
| [![Gold and orange trees around the harvested fields](docs/screenshots/jiangnan-autumn.webp)](https://cuesky.pages.dev/#preview-jiangnan) | [![The Sun above the snowy hills and village rooftops](docs/screenshots/jiangnan-winter.webp)](https://cuesky.pages.dev/#preview-jiangnan) |

**The seasons change automatically.** Follow the trees on the right bank and the fields on the left. CueSky estimates seasonal progress from the date and latitude, then uses recent temperatures to adjust when blossoms and autumn colors appear. At Alpine Lake, runs of cold or warm days also influence how the lake freezes and thaws.

## From rainfall to the Milky Way

| [Jiangnan · 10:23 Heavy rain](https://cuesky.pages.dev/#preview-jiangnan) | [Alpine Lake · 22:45 Clear night](https://cuesky.pages.dev/#preview-alpine) |
| :---: | :---: |
| [![Low clouds veil the hills as drops run down the glass and rain rings spread across the river](docs/screenshots/jiangnan-rain.webp)](https://cuesky.pages.dev/#preview-jiangnan) | [![The Milky Way above a snowy peak, with the forest and sky reflected in the lake](docs/screenshots/alpine-night.webp)](https://cuesky.pages.dev/#preview-alpine) |

- **Local weather.** Click the weather beside the clock to choose a city or allow location access. CueSky fetches the local forecast automatically. Wind moves clouds and treetops. Rain intensity changes the drops on the glass and the ripples on the water.
- **Sunrise and sunset.** The browser calculates the Sun’s direction and elevation from the city’s coordinates, date and time. Dawn and dusk shift with location and season, changing the colors of the hills, clouds and reflections together.
- **The night sky.** The Moon moves across the sky as its phase and the angle of its bright side change. CueSky uses local sidereal time to project the stars and Milky Way. Clouds, mist, moonlight and ridges affect visibility. Check the Galactic Center’s direction and altitude under Wallpaper & Weather → Weather & Sky (壁纸与天气 → 天气与星空).

## How the landscape comes together

```mermaid
flowchart TD
    city["City coordinates"] --> weather["Server fetches and caches weather"]
    city --> sky["Sun, Moon and Milky Way positions"]
    time["Date and time"] --> sky
    time --> seasons["Seasons and lake ice"]
    weather -->|Recent temperatures| seasons
    weather -->|Clouds, wind and precipitation| render["Browser renders in real time with WebGL 2"]
    sky -->|Lighting and stars| render
    seasons --> render
    scene["Ridges, vegetation and shoreline"] --> render
    render --> desktop["Live desktop"]
```

[Weather](preview/full/weather.js) · [Seasons](web/landscape/growth.js) · [Sun, Moon and lake ice](web/landscape/climate.js) · [Milky Way](web/landscape/galactic.js) · [MET Norway](https://api.met.no/) (CC BY 4.0) · [NASA POWER](https://power.larc.nasa.gov/)

## Your browser desktop

[![A Jiangnan desktop layout with search, grouped bookmarks, music, a calendar and news](docs/screenshots/desktop.webp)](https://cuesky.pages.dev/#preview-jiangnan)

Switch search engines, group bookmarks and give a service separate LAN and external addresses. Arrange your calendar, local music, Weibo trends, headlines and RSS feeds alongside your shortcuts. Back up your layout or connect your own monitoring and network topology dashboards. Double-click an empty space to hide the desktop, then double-click again to bring it back.

## Install with Docker

```sh
git clone --depth 1 --branch v0.1.0-beta.2 https://github.com/CliangL/CueSky.git
cd CueSky
docker compose -f community/compose.release.yaml up -d
```

Open [http://127.0.0.1:8080/](http://127.0.0.1:8080/) in a desktop browser with WebGL 2. On a NAS, [set a password over SSH](community/SERVER.md#在电脑上通过-ssh-打开-nas) before enabling [HTTPS on your LAN](community/SERVER.md#局域网-https).

[Docker image](https://github.com/users/CliangL/packages/container/package/cuesky) · [Installation and ports](community/SERVER.md) · [Access settings](community/SERVER.md#访问与管理) · [Wallpaper management](community/gallery/README.md) · [Upgrades and rollback](community/UPGRADE.md)

## License and feedback

The runtime is licensed under [MPL 2.0](LICENSE). [Official wallpapers](CONTENT.md) are for personal use and self-hosting only.

[License scope](NOTICE.txt) · [Third-party notices](community/rights/README.md) · [Data and artwork credits](community/rights/credits.txt) · [Report an issue](https://github.com/CliangL/CueSky/issues)
