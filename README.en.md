# <img src="web/public/mark.svg" width="34" alt=""> CueSky · Four seasons in your browser

[简体中文](README.md) · **English**　｜　**[Try the desktop](https://cuesky.pages.dev/)** · [Explore Jiangnan](https://cuesky.pages.dev/#preview-jiangnan) · [Alpine Lake](https://cuesky.pages.dev/#preview-alpine) · [Install with Docker](#install-with-docker) · [Download stable](https://github.com/CliangL/CueSky/releases/latest) · [Changelog](#changelog) · [Telegram](https://t.me/+oIwRaWavrcQ3ZTM9)

> CueSky 0.1.1. For downloads and images, use the stable release.

CueSky is a **self-hosted browser start page** for your computer or NAS. Keep bookmarks, home services and today's tasks in one place. Choose a city and the landscape follows its daylight, weather and night sky. Watch the riverbanks change with the seasons.

**[▶ Watch the film in 4K](https://cliangl.github.io/CueSky/?lang=en)**　37.5 seconds · Click the cover to play

[![Watch CueSky in 4K, from spring rain in Jiangnan to the Milky Way over Alpine Lake](docs/screenshots/film.webp)](https://cliangl.github.io/CueSky/?lang=en)

## At a glance

| Explore | What you can do |
| --- | --- |
| [Live wallpapers](#live-wallpapers) | Scrub through a day, switch between four seasons and 10 weather presets, and adjust wind speed |
| [Weather and sky](#from-rainfall-to-the-milky-way) | Follow local weather, the Sun, lunar phases and the Milky Way. See the effects on raindrops, reflections and lake ice |
| [Desktop layout](#your-browser-desktop) | Search and import bookmarks, switch between LAN and external addresses, and arrange shortcuts and cards |
| [Widgets](#desktop-widgets) | Read news and RSS feeds, play local music, track tasks and compare cities side by side |
| [Family access](#using-cuesky-on-a-nas) | Manage shared wallpapers, control access and connect your own monitoring and network dashboards |
| [Installation](#install-with-docker) | Choose an image or offline bundle, change the port, back up your desktop, [upgrade or migrate](community/UPGRADE.md) |

[Seasonal gallery](#one-river-bend-four-seasons) · [How it works](#how-the-landscape-comes-together) · [FAQ](#faq) · [License and feedback](#license-and-feedback)

## Live wallpapers

[![Open the interactive Jiangnan preview. The controls show a cloudy summer sunset in Chengdu at 20:08, with sliders for time and wind speed](docs/screenshots/preview.webp)](https://cuesky.pages.dev/#preview-jiangnan)

**Click the image** or open Settings → Background preview (背景预览) on the desktop. Expand the bottom panel and try these three scenes.

1. **Catch the sunset.** Select Sunset (日落) and drag the timeline toward Dusk (暮色). Watch the ridges, clouds and reflections change color together. Press ▶ to play a full day.
2. **Compare rainfall.** Select Light rain (小雨), set the wind to 10 km/h and switch to Heavy rain (大雨). Look for ripples on the river and drops merging on the glass.
3. **Find the Milky Way.** Open [Alpine Lake](https://cuesky.pages.dev/#preview-alpine), choose Summer (夏季), Clear (晴天) and Late night (深夜), then drag the timeline to watch the stars move. Press `Esc` to return to local weather.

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

## Your browser desktop

[![Open the CueSky desktop with search, grouped bookmarks, music, a calendar and news over the Jiangnan countryside](docs/screenshots/desktop.webp)](https://cuesky.pages.dev/)

### Search and bookmarks

- **Find a shortcut.** Press `Ctrl + K` or `⌘ + K` to focus search. Use `↑` and `↓` to select a bookmark. In local search (站内), Enter opens the first match. You can also enter a full URL or search with Google, Baidu or Bing.
- **Bring your bookmarks.** In Settings → Navigation & groups (导航与分组), import an HTML bookmarks file from your browser. CueSky skips duplicate URLs. Add favorites to the quick access group or combine related icons into folders.
- **One shortcut, two addresses.** Save both a regular URL and a LAN address for your NAS. In General → Connection mode (通用 → 访问方式), choose Auto, LAN or External for each browser.

### Layout and appearance

Choose Edit layout (编辑布局) in the top right to move shortcuts and widgets. Select a card to resize it or lock it in place. Under Icon appearance (图标外观), adjust glass transparency, blur and icon colors.

Double-click an empty area to hide the desktop and double-click again to bring it back. Set an idle delay under General to reveal the landscape automatically. Move the mouse to bring the desktop back.

### One desktop across devices

Each CueSky instance has one default user. Sign in with the management password on both devices to sync automatically. Move a bookmark or resize a widget on one screen and the layout follows you. Guests and the demo use browser storage only. Use Backup & restore to download a desktop backup. Save local media separately.

- **Organize** bookmarks by folder, preview an import, add a custom search engine and adjust spacing for each group. Undo layout changes or restore a named snapshot.
- **Choose a scene** by time and weather, save a preview or pick an installed wallpaper manually.
- **Monitor devices** with optional [read-only monitoring](community/SERVER.md#运行状态). [Container controls](community/SERVER.md#独立-docker-管理扩展) require a separate broker.

## Desktop widgets

Open Settings → Add widget (添加小组件). Try placing your hometown and work city side by side. Each weather card can follow its own city while the landscape follows the desktop's selection.

| Cards | What you can do |
| --- | --- |
| Weather and clocks | See a three-day forecast for a city and set a time zone for each clock |
| Calendar, day counters and countdowns | Browse the monthly and lunar calendars, count days since an anniversary or track a deadline |
| Tasks, notes and calculator | Check off tasks, see progress, jot down notes or run a quick calculation |
| News and feeds | Switch between Weibo trends, headlines and RSS. Add up to 20 public HTTPS feeds in RSS subscriptions (RSS 订阅). RSS and Atom are supported |
| Photos and IP address | Rotate a local album or check the masked address seen by the server |
| Music | Search and play imported audio and authorized NAS tracks from the desktop, with favorites and listening history |
| Bookmark folders, embedded pages and custom HTML | Display a group of links, embed pages that allow it or build a static card with HTML and CSS |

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

[Weather](web/openForecast.js) · [Seasons](web/landscape/growth.js) · [Sun, Moon and lake ice](web/landscape/climate.js) · [Milky Way](web/landscape/galactic.js) · [Open-Meteo](https://open-meteo.com/) (CC BY 4.0) · [MET Norway](https://api.met.no/) (CC BY 4.0) · [NASA POWER](https://power.larc.nasa.gov/)

[React desktop](web/main.jsx) · [Widgets](web/Widgets.jsx) · [Browser storage](preview/full/runtime.js) · [Node.js server](community/server.mjs) · [Wallpaper Center](community/gallery/README.md)

## Install with Docker

[Release Compose](community/compose.release.yaml) · [Build from source](community/compose.yaml) · [Optional configuration mount](community/compose.config.yaml) · [Persistent storage](community/SERVER.md#桌面配置目录与账号数据库)

These commands install CueSky 0.1.1 on Linux `amd64` or `arm64`.

```sh
release=v0.1.1
git clone --depth 1 --branch "$release" https://github.com/CliangL/CueSky.git
cd CueSky
docker compose -f community/compose.release.yaml up -d
```

On the host computer, open [http://127.0.0.1:8080/](http://127.0.0.1:8080/) in a desktop browser with WebGL 2. Set it as your browser's home page to see your desktop at startup.

[Docker image](https://github.com/users/CliangL/packages/container/package/cuesky) · [Offline bundles and checksums](https://github.com/CliangL/CueSky/releases/latest) · [Installation and ports](community/SERVER.md) · [Node.js 24](community/SERVER.md#直接使用-nodejs-24)

## Using CueSky on a NAS

1. **First connection.** Docker and Node listen on the host's loopback address by default. [Connect over SSH and set a password](community/SERVER.md#在电脑上通过-ssh-打开-nas) before enabling [HTTPS on your LAN](community/SERVER.md#局域网-https). For the [native fnOS app](fnos/README.md), use an fnOS administrator session to set the first password and sign in.
2. **Family access.** In Settings → Access & password (访问与密码), choose [public or password access](community/SERVER.md#访问与管理). Public access lets family members open the desktop without signing in. **Signing in grants full administrative rights**, including changing the password and deleting shared wallpapers.
3. **Wallpapers.** The release image includes Alpine Lake. In Wallpaper & Weather (壁纸与天气), administrators can download Jiangnan, import `.cuesky` files and manage updates. Select a wallpaper and click Apply to desktop (应用到桌面).
4. **Devices.** Add your own monitoring and network topology URLs under Monitoring & devices (监控与设备). Both connections are off by default and saved in this browser only.

## FAQ

**Will my bookmarks and layout follow me to another computer?**

Set a password in Settings → Access & password (访问与密码). Sign in to the same CueSky instance on both devices. Your bookmarks, groups, widgets, layout, city and wallpaper selection sync automatically. For a guest desktop or Beta 2, use Backup & restore (备份与恢复) to transfer a JSON file. Back up the data volume separately when moving servers.

**What if port 8080 is busy?**

For a new installation, put `CUESKY_PORT=9080` in `community/.env`, run the Compose command above again, then use the new port.

**Why is the Jiangnan download missing?**

Check your [release image version](community/UPGRADE.md) and look for updates in Wallpaper & Weather. The host downloads the wallpaper. If your NAS cannot reach the source, you can import an official wallpaper file through [Wallpaper Center](community/gallery/README.md).

## Changelog

### fnOS package candidate 1.0.19 · 2026-12-26

Thin clouds and ripples along the far shore of the alpine lake are easier to see. Back up before upgrading. The upgrade permanently deletes subaccounts and their data.

### fnOS package candidate 1.0.18 · 2026-12-26

Opening water and the full scene now share one clock to avoid drift after slow frames. Back up before upgrading. The upgrade permanently deletes subaccounts and their data.

### fnOS package candidate 1.0.17 · 2026-12-26

This candidate keeps one default user, the existing management password and the owner desktop. **Upgrading permanently deletes legacy subaccounts, their desktops, shared links, sessions and music folder permissions.** Each browser clears the associated local data when it opens the new version. On fnOS, sign in again from an fnOS administrator session. Earlier entries describe features as they worked at the time.

The app stays at 0.1.1. Desktop editing, subscriptions and managed updates now share the same controls. Native packaging checks the gateway image against the relative-path build file by file. See the fnOS App Center for store availability.

Weather defaults to [Open-Meteo](https://open-meteo.com/en/terms). Personal non-commercial use requires no API key. See the [server guide](community/SERVER.md) for limits.

### CueSky 0.1.1 · Source update · 2026-12-25

This snapshot corresponds to fnOS package candidate **1.0.16**. It does not announce a store release or a new container image.

- **Weather:** Partly cloudy periods no longer default to clear skies. The desktop and scene use the same cloud cover and forecast time. That build used MET Norway by default.
- **Wallpaper downloads:** Follow byte progress on the desktop after closing settings. Reopening settings reconnects to the same task. Installed covers are visible again.
- **Accounts:** Bookmarks, layouts and icons sync automatically across devices using the same account on the same server. Guest data stays in the browser.
- **Backups:** Export the desktop, settings and icons separately. The primary administrator also gets the subaccount roster, without passwords, other users’ desktops, wallpaper files or music.
- **Controls:** Double-click to rename groups, manage bookmarks and built-in RSS feeds, and drag settings. The app description and settings show the full GitHub link and QQ group number.
- **Sky:** Alpine Lake, Jiangnan and compatible new scenes share procedural high clouds and retain weather progression across scene changes.

**Before upgrading**, back up application data and keep the original browser’s site data. Upgrade fnOS in place, then check the desktop at the original address with the same account. See [upgrade notes](community/UPGRADE.md).

### v0.1.0 · First stable release · 2026-12-24

The first stable follows 0.2.0 Beta 5. It adds account roles and reset, separate desktops, nested administration, network addresses, local and NAS music search, three default feeds and wallpaper fixes. The native fnOS x86/ARM builds use package number 1.0.11. Older clients may not detect the numbering change. [Back up and migrate](community/UPGRADE.md) using the new scripts.

### App prereleases · December 23, 2026

| Version and commit | Changes | CI |
| --- | --- | --- |
| [0.2.0 Beta 5](https://github.com/CliangL/CueSky/commit/f1361f1071ed8e9146908373b0ca6c2a3d990343) | **Faster startup** · Load 4K artwork and scene textures in parallel. Fade the preview only when the live scene is ready. Jiangnan links avoid loading the wrong scene, and the demo reuses verified Alpine Lake artwork. | [Passed](https://github.com/CliangL/CueSky/actions/runs/51260234915) |
| [0.2.0 Beta 4](https://github.com/CliangL/CueSky/commit/5f34eefd4cfda1e62fcc699cd096ef9d290ae03b) | **Weather in both landscapes** · Clouds and mist now move in depth and behind terrain. Wind and rainfall drive rain streaks and ripples on both landscapes. Installed 4K artwork is reused. | [Passed](https://github.com/CliangL/CueSky/actions/runs/51252405634) |
| [0.2.0 Beta 3](https://github.com/CliangL/CueSky/commit/8ce45f0ed1c0d83475c825b45a43e0713e6946d6) | **Touch editing** · Tap a tile in edit mode to edit it. Dragging a tile no longer accidentally triggers the remove button. | [Passed](https://github.com/CliangL/CueSky/actions/runs/51230510998) |
| [0.2.0 Beta 2](https://github.com/CliangL/CueSky/commit/82b26bb793d250b6e0f68d3b6457f6e095f044dd) | **Editing, backups and updates** · Added a blurred 1080p first frame, hold-to-edit shortcuts, drag-to-group, named backup downloads and local restore. The demo gained news, trends and public HTTPS feeds. Single-instance Compose installs can migrate and use an optional host updater with automatic recovery on failure. | [Passed](https://github.com/CliangL/CueSky/actions/runs/51226724753) |
| [0.2.0 Beta 1](https://github.com/CliangL/CueSky/commit/dcdb4d33d7e8912aa081b56eeab2fea46198eb24) | **Phones and foldables** · Icons reflow on rotation and unfolding. Fixed sidebar drift and black gaps during scrolling. Added a LAN/public shortcut switch, a hover animation and optional app and wallpaper update notifications. | [Passed](https://github.com/CliangL/CueSky/actions/runs/51210118038) |

### fnOS package history · December 23–24, 2026

The table below records earlier fnOS builds. The stable runtime also includes the shared changes. Store availability depends on review.

| Package | Changes |
| --- | --- |
| 1.0.10 | Moved administration into General settings with nested navigation and a persistent desktop sidebar. Shows detected LAN and public links. Admin and member passwords can be six digits. |
| 1.0.9 | Updated the store name and description, keeping the original icon and CueSky desktop label. |
| 1.0.8 | Removed online track lookup. Search imported audio and authorized NAS music by title, artist, album and folder. |
| 1.0.7 | Added search, playlists, favorites and history to the music card. Included Solidot, SSPAI and BBC Chinese feeds with restore support and independent timeouts. |
| 1.0.6 | Fixed thumbnails and simplified settings. Added admin and user roles, password resets, separate desktops, per-account NAS music folders and streaming. Tested online track lookup. |
| 1.0.5 | Restored live wallpapers over HTTP and LAN access. The desktop icon can open CueSky in a separate browser tab. |
| 1.0.4 | Fixed the missing page when launching from App Center. |
| 1.0.3 | Switched to a native package with Node.js and Alpine Lake included. No Docker or extra image download required. |
| 1.0.2 | Reused matching local images. Fresh installs still required an image download. |
| 1.0.1 | Fixed asset loading and gateway availability after upgrades. Added a keep-data option on uninstall and delegated app updates to fnOS. |
| 1.0.0 | Initial Docker-based package with unified gateway access, first-time setup by a NAS administrator and storage on the NAS. |

Back up the default desktop and configuration before upgrading. Data does not migrate automatically from the original `cuesky` package to `com.cliang.cuesky`. Public links appear only when detected or configured; the app does not open ports.

[App commits](https://github.com/CliangL/CueSky/compare/d08f8daa669a9923a813c476433d5bf630f036a7...f1361f1071ed8e9146908373b0ca6c2a3d990343) · [Early fnOS commits through 1.0.1](https://github.com/CliangL/CueSky/compare/f1361f1071ed8e9146908373b0ca6c2a3d990343...a925a74614a552b07566525390c5c9221f196ae0) · [All releases](https://github.com/CliangL/CueSky/releases)

## Join the CueSky community

**What would you like to see outside your window next?**

[CueSky on GitHub](https://github.com/CliangL/CueSky) · QQ group: **1141538275**. Copy the group number in Settings under System Update or About & Privacy.

[Join us on Telegram](https://t.me/+oIwRaWavrcQ3ZTM9) to show us your desktop, swap setup tips, or suggest a new landscape. If something feels awkward to use or you’re missing a feature, I’d love to hear about it.

[<img src="docs/telegram.jpg" width="160" alt="Scan to join the CueSky Telegram group">](https://t.me/+oIwRaWavrcQ3ZTM9)

## License and feedback

The runtime is licensed under [MPL 2.0](LICENSE). [Official wallpapers](CONTENT.md) are for personal use and self-hosting only.

[License scope](NOTICE.txt) · [Third-party notices](community/rights/README.md) · [Data and artwork credits](community/rights/credits.txt) · [Report an issue](https://github.com/CliangL/CueSky/issues)
