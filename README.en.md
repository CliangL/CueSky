# <img src="web/public/mark.svg" width="34" alt=""> CueSky · Four seasons in your browser

[简体中文](README.md) · **English**　｜　**[CueSky website](https://cuesky.cliang.fun/)** · [Wallpapers](https://cuesky.cliang.fun/wallpapers.html) · [River at dusk](https://cuesky.cliang.fun/viewer.html#preview-jiangwan) · [Explore Jiangnan](https://cuesky.cliang.fun/viewer.html#preview-jiangnan) · [Alpine Lake](https://cuesky.cliang.fun/viewer.html#preview-alpine) · [Install with Docker](#install-with-docker) · [Download stable](https://github.com/CliangL/CueSky/releases/latest) · [Changelog](#changelog) · [Telegram](https://t.me/+oIwRaWavrcQ3ZTM9)

> [CueSky 0.1.10](https://github.com/CliangL/CueSky/releases/tag/v0.1.10) · fnOS package 1.0.31 · [Upgrade guide](community/UPGRADE.md)

CueSky is a **self-hosted browser start page** for your computer or NAS. Keep bookmarks, home services and today's tasks in one place. Choose a city and the landscape follows its daylight, weather and night sky. Watch the riverbanks change with the seasons.

**[▶ Watch the film in 4K](https://cliangl.github.io/CueSky/?lang=en)**　37.5 seconds · Click the cover to play

[![Watch CueSky in 4K, from spring rain in Jiangnan to the Milky Way over Alpine Lake](docs/screenshots/film.webp)](https://cliangl.github.io/CueSky/?lang=en)

## See CueSky in action

Select a preview to play the full demo. Monitoring and network demos use simulated data.

| [![Storms and lake ice, snow and fog, then city lights at dusk](docs/screenshots/demo-weather.webp)](https://cuesky.cliang.fun/#demo-weather)<br>**[Live weather](https://cuesky.cliang.fun/#demo-weather)** | [![Add a shortcut and calendar to your desktop](docs/screenshots/demo-bookmarks.webp)](https://cuesky.cliang.fun/#demo-bookmarks)<br>**[Bookmarks](https://cuesky.cliang.fun/#demo-bookmarks)** | [![Preview the widgets at three sizes](docs/screenshots/demo-widgets.webp)](https://cuesky.cliang.fun/#demo-widgets)<br>**[Widgets](https://cuesky.cliang.fun/#demo-widgets)** |
| :---: | :---: | :---: |
| [![Four seasons and the Milky Way over Jiangnan](docs/screenshots/demo-seasons.webp)](https://cuesky.cliang.fun/#demo-seasons)<br>**[Seasons & stars](https://cuesky.cliang.fun/#demo-seasons)** | [![Sync bookmarks between Windows, macOS and mobile](docs/screenshots/demo-sync.webp)](https://cuesky.cliang.fun/#demo-sync)<br>**[Device sync](https://cuesky.cliang.fun/#demo-sync)** | [![Explore supported devices and system status](docs/screenshots/demo-hosting.webp)](https://cuesky.cliang.fun/#demo-hosting)<br>**[Self-hosting](https://cuesky.cliang.fun/#demo-hosting)** |
| [![Track server load and network traffic](docs/screenshots/demo-probe.webp)](https://cuesky.cliang.fun/#demo-probe)<br>**[VPS dashboard](https://cuesky.cliang.fun/#demo-probe)** | [![Follow traffic between connected devices](docs/screenshots/demo-network.webp)](https://cuesky.cliang.fun/#demo-network)<br>**[Home network](https://cuesky.cliang.fun/#demo-network)** | [![See how weather and time drive WebGL 2](docs/screenshots/demo-systems.webp)](https://cuesky.cliang.fun/#demo-systems)<br>**[How it works](https://cuesky.cliang.fun/#demo-systems)** |

## At a glance

| Explore | What you can do |
| --- | --- |
| [Live wallpapers](#live-wallpapers) | Scrub through a day, switch between four seasons and 10 weather presets, and adjust wind speed |
| [Weather and sky](#from-rainfall-to-the-milky-way) | Follow local weather, the Sun, lunar phases and the Milky Way. See the effects on raindrops, reflections and lake ice |
| [Desktop layout](#your-browser-desktop) | Search and import bookmarks, switch between LAN and external addresses, and arrange shortcuts and cards |
| [Widgets](#desktop-widgets) | Read news and RSS feeds, play local music, track tasks and compare cities side by side |
| [Family access](#using-cuesky-on-a-nas) | Manage shared wallpapers, control access and connect your own monitoring and network dashboards |
| [Music and photo folders](#link-music-and-photo-folders) | Grant access in Docker, fnOS or Node.js, then link your music library and slideshows |
| [Monitoring and home devices](#monitoring-dashboards-and-home-devices) | Open existing dashboards or check the resources visible to CueSky |
| [Installation](#install-with-docker) | Choose an image or offline bundle, change the port, back up your desktop, [upgrade or migrate](community/UPGRADE.md) |

[Seasonal gallery](#one-river-bend-four-seasons) · [How it works](#how-the-landscape-comes-together) · [FAQ](#faq) · [License and feedback](#license-and-feedback)

## Live wallpapers

[![Open the interactive Jiangnan preview. The controls show a cloudy summer sunset in Chengdu at 20:08, with sliders for time and wind speed](docs/screenshots/preview.webp)](https://cuesky.cliang.fun/viewer.html#preview-jiangnan)

**Click the image** or open Settings → Background preview (背景预览) on the desktop. Expand the bottom panel and try these three scenes.

1. **Catch the sunset.** Select Sunset (日落) and drag the timeline toward Dusk (暮色). Watch the ridges, clouds and reflections change color together. Press ▶ to play a full day.
2. **Compare rainfall.** Select Light rain (小雨), set the wind to 10 km/h and switch to Heavy rain (大雨). Look for ripples on the river and drops merging on the glass.
3. **Find the Milky Way.** Open [Alpine Lake](https://cuesky.cliang.fun/viewer.html#preview-alpine), choose Summer (夏季), Clear (晴天) and Late night (深夜), then drag the timeline to watch the stars move. On the website, press `Esc` to return to the gallery.

## One river bend, four seasons

| Spring · 07:59 Clear | Summer · 04:59 Clear |
| :---: | :---: |
| [![Blossoms by the village and new growth in the fields](docs/screenshots/jiangnan-spring.webp)](https://cuesky.cliang.fun/viewer.html#preview-jiangnan) | [![A pink summer sky reflected in the river at dawn](docs/screenshots/jiangnan-dawn.webp)](https://cuesky.cliang.fun/viewer.html#preview-jiangnan) |
| **Autumn · 07:59 Cloudy** | **Winter · 07:59 Clear** |
| [![Gold and orange trees around the harvested fields](docs/screenshots/jiangnan-autumn.webp)](https://cuesky.cliang.fun/viewer.html#preview-jiangnan) | [![The Sun above the snowy hills and village rooftops](docs/screenshots/jiangnan-winter.webp)](https://cuesky.cliang.fun/viewer.html#preview-jiangnan) |

**The seasons change automatically.** Follow the trees on the right bank and the fields on the left. CueSky estimates seasonal progress from the date and latitude, then uses recent temperatures to adjust when blossoms and autumn colors appear. At Alpine Lake, runs of cold or warm days also influence how the lake freezes and thaws.

## From rainfall to the Milky Way

| [Jiangnan · 10:23 Heavy rain](https://cuesky.cliang.fun/viewer.html#preview-jiangnan) | [Alpine Lake · 22:45 Clear night](https://cuesky.cliang.fun/viewer.html#preview-alpine) |
| :---: | :---: |
| [![Low clouds veil the hills as drops run down the glass and rain rings spread across the river](docs/screenshots/jiangnan-rain.webp)](https://cuesky.cliang.fun/viewer.html#preview-jiangnan) | [![The Milky Way above a snowy peak, with the forest and sky reflected in the lake](docs/screenshots/alpine-night.webp)](https://cuesky.cliang.fun/viewer.html#preview-alpine) |

- **Local weather.** Click the weather beside the clock to choose a city or allow location access. CueSky fetches the local forecast automatically. Wind moves clouds and treetops. Rain intensity changes the drops on the glass and the ripples on the water.
- **Sunrise and sunset.** The browser calculates the Sun’s direction and elevation from the city’s coordinates, date and time. Dawn and dusk shift with location and season, changing the colors of the hills, clouds and reflections together.
- **The night sky.** The Moon moves across the sky as its phase and the angle of its bright side change. CueSky uses local sidereal time to project the stars and Milky Way. Clouds, mist, moonlight and ridges affect visibility.

## Your browser desktop

[![Visit the CueSky website to see the desktop with search, grouped bookmarks, music, a calendar and news over the Jiangnan countryside](docs/screenshots/desktop.webp)](https://cuesky.cliang.fun/)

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
- **Choose a scene** manually or follow existing time and weather rules. Settings lets you save a preview. Creating new rules is currently unavailable.
- **Monitor devices** with optional [read-only monitoring](community/SERVER.md#运行状态). [Container controls](community/SERVER.md#独立-docker-管理扩展) require a separate broker.

## Desktop widgets

Open Settings → Add widget (添加小组件). Try placing your hometown and work city side by side. Each weather card can follow its own city while the landscape follows the desktop's selection.

| Cards | What you can do |
| --- | --- |
| Weather and clocks | See a three-day forecast for a city and set a time zone for each clock |
| Calendar, day counters and countdowns | Browse the monthly and lunar calendars, count days since an anniversary or track a deadline |
| Tasks, notes and calculator | Check off tasks, see progress, jot down notes or run a quick calculation |
| News and feeds | Switch between Weibo trends, headlines and RSS. Add up to 20 public HTTPS feeds in RSS subscriptions (RSS 订阅). RSS and Atom are supported |
| Photos and IP address | Play local photos or a [server album](community/SERVER.md#关联音乐和照片目录) in order or at random, or check the masked address seen by the server |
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

Release builds include Alpine Lake and offer Jiangnan as an optional download. With official wallpaper updates enabled, CueSky can download the seasonal Jiangwan scene automatically and keep your current wallpaper. Source builds use a geometric sample. This source tree is for CueSky 0.1.10. These commands install the published stable version on Linux `amd64` or `arm64`.

To include a NAS music library or slideshow at install time, stop after `cd CueSky` and use the command in the [media folder guide](#link-music-and-photo-folders).

```sh
release=v0.1.10
git clone --depth 1 --branch "$release" https://github.com/CliangL/CueSky.git
cd CueSky
docker compose -f community/compose.release.yaml up -d
```

On the host computer, open [http://127.0.0.1:8080/](http://127.0.0.1:8080/) in a desktop browser with WebGL 2. Set it as your browser's home page to see your desktop at startup.

[Docker image](https://github.com/users/CliangL/packages/container/package/cuesky) · [Offline bundles and checksums](https://github.com/CliangL/CueSky/releases/latest) · [Installation and ports](community/SERVER.md) · [Node.js 24](community/SERVER.md#直接使用-nodejs-24)

## Using CueSky on a NAS

1. **First connection.** Docker and Node listen on the host's loopback address by default. [Connect over SSH and set a password](community/SERVER.md#在电脑上通过-ssh-打开-nas) before enabling [HTTPS on your LAN](community/SERVER.md#局域网-https). For the [native fnOS app](fnos/README.md), use an fnOS administrator session to set the first password and manage CueSky via the gateway. The test build also offers an optional LAN HTTP port with a separate CueSky password login.
2. **Family access.** In Settings → Access & password (访问与密码), choose [public or password access](community/SERVER.md#访问与管理). Public access lets family members open the desktop without signing in. **Signing in grants full administrative rights**, including changing the password and deleting shared wallpapers.
3. **Wallpapers.** The release image includes Alpine Lake. In Wallpaper & Weather (壁纸与天气), administrators can download Jiangnan, import `.cuesky` files and manage updates. Select a wallpaper and click Apply to desktop (应用到桌面).
4. **Devices.** Follow the [monitoring guide](#monitoring-dashboards-and-home-devices) to add your dashboards. Both shortcuts are off by default and can be enabled separately.

## Link music and photo folders

**You can skip this during installation and link folders later.** Grant CueSky read-only access to folders on the host, then choose which folders to use on your desktop. Guests and the demo can only import media into the browser. Photo folders feed the slideshow widget.

### Read-only Docker mounts

Add these lines to `community/.env` in your installation. Replace the examples with existing absolute paths on the Docker host. The container user needs permission to enter the directories and read the files.

```dotenv
CUESKY_MUSIC_PATH=/mnt/media/Music
CUESKY_PHOTO_PATH=/mnt/media/Photos
```

For a new release image installation, run this from the project root. To use only one media type, omit the other variable and its corresponding `-f` option.

```sh
docker compose --env-file community/.env -f community/compose.release.yaml \
  -f community/compose.music.yaml -f community/compose.photos.yaml up -d
```

For an existing Compose installation, add the required media files before `up -d` in **your original command**. Keep your project, ports, other mounts and data volume. Rerun the command to apply the mounts. A container restart alone cannot add them. If the upgrade script manages this instance, follow the [selected version instructions](community/UPGRADE.md#启动已选版本) and avoid the first-install command.

### Native fnOS and Node.js

- [Native fnOS](fnos/README.md#默认用户与媒体目录) accepts original folder paths during setup, upgrades or later in App Center → CueSky → Settings → NAS media folders (NAS 媒体文件夹). Grant CueSky read-only access in fnOS and restart the app. Leave both fields empty to choose from granted folders later. Filling only one field enables only that type.
- For [Node.js](community/SERVER.md#关联音乐和照片目录), set `CUESKY_MUSIC_DIRS=/mnt/media/Music` and `CUESKY_PHOTO_DIRS=/mnt/media/Photos` in the service environment. Separate multiple absolute paths with colons. Restart the service after changes.

### Choose folders on the desktop

1. Sign in as administrator and open Settings → Media folders (媒体文件夹). Expand 如何授权文件夹 and select your platform. Docker users can choose Copy configuration (复制配置), replace the example paths and merge the snippet into the existing service. Use this snippet or the Compose files above, never both.
2. **Music** — Choose a permitted folder (`/music` in Docker). Select Browse (浏览) to navigate, enter a relative subfolder or leave the field empty for the entire folder. Click Link folder (关联文件夹). The library updates immediately. Search for a track in the music widget and play it.
3. **Photos** — Select an existing photo widget or create one. Choose a folder (`/photos` in Docker). For `/mnt/media/Photos/Travel/Summer`, enter `Travel/Summer` and click Link folder (关联文件夹). Repeat to add more folders. Select Save links (保存关联) for an existing widget or Add to desktop (添加到桌面) for a new one. Check the slideshow on the desktop.

CueSky checks for changes about every five minutes while the page is in use. You can also select Rescan (重新扫描). Unlinking keeps the originals. See [permissions, slideshows and troubleshooting](community/SERVER.md#关联音乐和照片目录).

## Monitoring dashboards and home devices

The public build opens two external dashboards. **Set up the dashboard first.** Your monitoring system manages remote agents and device discovery. CueSky does not scan your network.

| Home shortcut | What to check first | Example page URL |
| --- | --- | --- |
| VPS monitoring (VPS 监控) | Follow your monitoring system’s instructions to install its agent on your server. Check the server name and latest sample time on the dashboard. | `https://example.com/monitor/` |
| Home topology (家庭拓扑) | Open the device list or network map in your router or home monitoring system. Check that the devices you want to see are listed. | `https://example.com/topology/` |

1. Open your own dashboard directly in the browser you use for CueSky. Copy the full **page URL** in place of the example. Use HTTPS or local network HTTP on a different origin from CueSky. Avoid agent reporting endpoints, credentials and links with sign-in tokens. Personal backups include the URLs. Signed-in devices on the same instance sync them.
2. Go to Settings → Monitoring & devices (监控与设备) → Home navigation (主页导航). Paste the URL in its row and click **Save and enable** (保存并启用). When 已添加到主页导航 appears, close Settings, open the new shortcut and check the sample time or device list.
3. **Blank panel or sign-in required?** Select Open in new window (新窗口打开). Some sites block embedding. An HTTPS desktop also needs a separate window for local HTTP pages. If a second device cannot connect, open the URL directly on that device. `localhost` refers to the device running the browser. On a phone, use a NAS address the phone can reach.
4. To change the URL, select Connection settings (连接设置) and Save (保存). Switch off a shortcut to hide it and keep the URL. Clear (清除) removes the URL. Stop remote collection in the original monitoring system.

### Check CueSky service metrics

Docker and Node.js administrators can enable [read-only metrics](community/SERVER.md#运行状态) without an external dashboard. This feature is off by default. Readings cover resources visible to the service or container.

1. For Docker Compose, [prepare a configuration directory](community/SERVER.md#桌面配置目录与账号数据库) and set `CUESKY_CONFIG_PATH`. Add `CUESKY_METRICS=on` to `community/.env`. Keep your existing project and mounts, insert `-f community/compose.config.yaml` before `up -d` in your original Compose command and run it again. For Node.js, set `CUESKY_METRICS=on` in the service environment and restart the service.
2. Set an administrator password and sign in. Open Settings → Monitoring & devices (监控与设备) → Read-only status (运行状态 · 只读). Click Refresh (刷新读数) to check the timestamp, CPU, memory and free data volume space. Readings update about every 15 seconds while the panel is open. To disable metrics, set the variable to `off` and reapply the configuration.

## FAQ

**Will my bookmarks and layout follow me to another computer?**

Set a password in Settings → Access & password (访问与密码). Sign in to the same CueSky instance on both devices. Your bookmarks, groups, widgets, layout, city and wallpaper selection sync automatically. For a guest desktop or Beta 2, use Backup & restore (备份与恢复) to transfer a JSON file. Back up the data volume separately when moving servers.

**What if port 8080 is busy?**

For a new installation, put `CUESKY_PORT=9080` in `community/.env`, run the Compose command above again, then use the new port.

**Why is the Jiangnan download missing?**

Check your [release image version](community/UPGRADE.md) and look for updates in Wallpaper & Weather. The host downloads the wallpaper. If your NAS cannot reach the source, you can import an official wallpaper file through [Wallpaper Center](community/gallery/README.md).

## Changelog

### v0.1.10

1. Wallpapers now adjust automatically to device load. Lighting is reused first, then cloud and reflection sampling adjusts under sustained pressure. Detail returns as performance recovers. Desktop source images and output resolution stay intact.
2. Start animation sooner across all three landscapes and improve heavy rain, traffic and compatibility with older integrated graphics on Windows.
3. On fnOS, automatically recheck temporarily unreadable music folders. An optional tool for folder owners helps newly imported albums and lyrics inherit read access. See the [fnOS guide](fnos/README.md).

### v0.1.9

1. Refine fog depth, moving cloud layers, glass reflections, indoor light, river ice and daytime traffic. The companion Jiangwan wallpaper update improves the skyline and distant façades.
2. Photos shuffle by default with varied timing and transitions. The large music card adds a searchable track list and timed lyrics. Widget controls and content adapt to card size.
3. Restore the fnOS desktop icon, show LAN addresses and allow changes to the standalone port and public URL. Fix false music folder expiry warnings, scan readable subfolders and report access restrictions.
4. Improve desktop shortcuts, keyboard movement and touch gestures.

### v0.1.8

1. Balance distant buildings and ridges in Jiangwan morning light while preserving 4K animation and reflections.
2. Hide Settings during background preview and restore the previous page on exit.
3. Improve adaptive navigation, icons, touch and keyboard controls. Clarify who manages updates.
4. Strengthen release checks for distribution files and container images.

### v0.1.7

1. Reduce GPU queue stalls in Jiangwan traffic, lighting and reflections.
2. Improve parallel processing and animation scheduling across all three scenes while retaining 4K output and effects.
3. Improve wallpaper loading and caching. Respect removed wallpapers on upgrade.

### v0.1.6

1. Load live wallpapers faster and reuse cached assets on return visits.
2. Smooth out Jiangwan traffic and keep headlights in sync with their reflections.
3. Restore seasonal detail in Jiangnan and adjust Jiangwan building lights to local daylight and weather.
4. Reduce black screens, flicker and animation interruptions in Windows browsers.
5. Preview icon sizes and layouts as you drag the slider. Find media settings in one place.

### v0.1.5

1. Improve scenery detail on high-density displays and phones across all three wallpapers.
2. Reuse the last clear frame on resume and avoid a permanently blurred background if rendering fails.
3. Improve daytime river colors and depth near the banks in Jiangnan and Jiangwan.
4. Link multiple authorized folders for music and photos and scan subfolders recursively.
5. Simplify media folder settings and clarify permissions and Docker mounts.

### v0.1.4

1. Smaller seasonal wallpapers can omit stills. A blurred background fades into the first live frame. Existing packs remain supported.
2. Administrators can check for updates in Wallpaper & Weather and update a wallpaper from its preview card.
3. Improved window reflections, floor reflections and frame pacing on high-resolution displays in Jiangwan.

### v0.1.3

- Mobile devices load visible texture regions, release duplicate seasonal images and adapt lighting work under load.
- Rain intensity and camera distance control ripples and nearby splashes. Scene geometry guides glass reflections, refraction, river reflections and bridge occlusion.
- Added playback support for the seasonal river city wallpaper. Compatible downloads keep your current desktop selected.
- Unified preview and confirmation dialogs, corrected night ridges and overcast lighting, and enabled built-in RSS feeds on fresh installs.
- fnOS supports a custom LAN port. fnOS and Docker can link authorized music and photo folders. Photo slideshow sync now handles conflicts.

### v0.1.1 · December 26, 2026

- **Desktop sync** Sign in to the same server to sync bookmarks, groups, layouts and settings across devices. Export the default desktop, settings and icons in a backup.
- **Live weather** The desktop and wallpaper share forecasts from [Open-Meteo](https://open-meteo.com/en/terms). Scattered clouds are easier to see, ripples stand out along the far shore of Alpine Lake, and the water still moves in calm weather.
- **Wallpaper downloads** Downloads continue when you close Settings. Reopen it to check progress.

**Back up your desktop, configuration, media and complete data directory before upgrading.** This release keeps the administrator’s desktop and password for a single default user. The upgrade permanently deletes subaccounts and their desktops, shares, sessions and music library permissions. Close old tabs and follow the [upgrade guide](community/UPGRADE.md).

On fnOS, upgrade in place through App Center and sign in again at the original address. Data from the early `cuesky` test package does not migrate automatically to the native `com.cliang.cuesky` package.

### v0.1.0 · December 24, 2026

The first stable release introduced weather-aware wallpapers, bookmarks, RSS feeds and music playback from local storage and NAS libraries. Packages were available for Docker, Node.js and native fnOS.

[All releases](https://github.com/CliangL/CueSky/releases) · [Migrate from an early preview](community/UPGRADE.md#从首批预览版进入正式版)

## Join the CueSky community

**What would you like to see outside your window next?**

[CueSky on GitHub](https://github.com/CliangL/CueSky) · [QQ group · 1141538275](https://qm.qq.com/q/VMA8IoHxOU).

[Join us on Telegram](https://t.me/+oIwRaWavrcQ3ZTM9) to show us your desktop, swap setup tips, or suggest a new landscape. If something feels awkward to use or you’re missing a feature, I’d love to hear about it.

[<img src="docs/telegram.jpg" width="160" alt="Scan to join the CueSky Telegram group">](https://t.me/+oIwRaWavrcQ3ZTM9)

[<img src="docs/qq.png" width="180" alt="Scan to join the CueSky QQ group">](https://qm.qq.com/q/VMA8IoHxOU)

## License and feedback

The runtime is licensed under [MPL 2.0](LICENSE). [Official wallpapers](CONTENT.md) are for personal use and self-hosting only.

[License scope](NOTICE.txt) · [Third-party notices](community/rights/README.md) · [Data and artwork credits](community/rights/credits.txt) · [Report an issue](https://github.com/CliangL/CueSky/issues)
