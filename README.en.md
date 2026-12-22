# <img src="web/public/mark.svg" width="34" alt=""> CueSky · Four seasons in your browser

[简体中文](README.md) · **English**　｜　**[Try the live demo](https://cuesky.pages.dev/)** · [11-second video](https://github.com/CliangL/CueSky/releases/download/v0.1.0-beta.1/demo.mp4) · [Install with Docker](#install-with-docker) · [Download Beta 1](https://github.com/CliangL/CueSky/releases/tag/v0.1.0-beta.1)

CueSky is a **self-hosted browser start page** for your computer or NAS. Search the web, open bookmarks and check your calendar against a landscape that follows the weather in a city you choose. Sunlight clears the ridge at dawn. An afternoon shower ripples the river. After dark, the stars turn above the mountain.

![A personalized Jiangnan desktop with a clock, Shanghai weather, search, bookmark groups, music and a calendar](docs/screenshots/desktop.webp)

*This is a customized desktop. Shortcuts, live news and the extra controls at the top left vary by edition and setup. [The official build](https://github.com/CliangL/CueSky/releases/download/v0.1.0-beta.1/desktop.png) comes with Alpine Lake. Jiangnan is an optional download.*

## Make it rain

1. **[Open the demo](https://cuesky.pages.dev/)**. No account required. The interface is in Chinese. Open Settings → Wallpaper & Weather (设置 → 壁纸与天气), choose Jiangnan (江南田园) and click Apply (应用到桌面).
2. Click the sun and cloud button at the top right (调节天气与时刻). Choose Summer (夏季) and switch from Clear (晴天) to Heavy rain (大雨). Watch mist soften the ridges, drops collect on the glass and rings spread across the river.
3. Drag the timeline or press Play to see a full day of light. Press `Esc` to return to the city's weather. Double-click an empty part of the desktop to hide the icons and enjoy the view.

![Heavy summer rain in Jiangnan, with low clouds over the ridges, droplets on the glass and ripples on the river](docs/screenshots/jiangnan-rain.webp)

*Summer · 10:23 · Heavy rain. The controls show simulated conditions. Preview times use Beijing time (UTC+8).*

## One river bend, four seasons

Follow the trees on the right bank and the fields across the river. Blossom gives way to green rice paddies, autumn turns the canopy gold, and winter snow traces the eaves. Compare the bottom two views, both at **07:59**, to see how the morning light changes.

| Spring · 07:59 · Clear | Summer · 04:59 · Clear |
| :---: | :---: |
| ![Pink and white blossoms in front of whitewashed houses beside the river](docs/screenshots/jiangnan-spring.webp) | ![A pink summer dawn reflected in the river between deep green fields](docs/screenshots/jiangnan-dawn.webp) |
| **Autumn · 07:59 · Partly cloudy** | **Winter · 07:59 · Clear** |
| ![Gold and orange trees around harvested fields in autumn](docs/screenshots/jiangnan-autumn.webp) | ![Low winter sun over a snow-covered ridge and village](docs/screenshots/jiangnan-winter.webp) |

**Seasons advance automatically.** CueSky estimates seasonal progress from the date and the city's latitude. When enough temperature history is available, a warm spell can bring spring forward or delay autumn colors. Jiangnan keeps the same viewpoint as the fields and trees change. Alpine Lake also uses up to 14 days of temperature history to simulate freezing and thawing.

These four views were captured with Background Preview (背景预览). You can try a snowy winter morning at any time. In live mode, the city and the scene together determine what you see.

## Where are the Sun, Moon and Milky Way?

![The Milky Way and stars over a snow-covered peak, with the forest and night sky reflected in Alpine Lake](docs/screenshots/alpine-night.webp)

*Alpine Lake · Summer · 22:45 · Clear. Drag the clock back to sunset and watch the stars emerge as twilight fades.*

- **Sun and Moon.** CueSky uses the city's latitude and longitude, the date and the time to estimate each body's compass direction and angle above the horizon. It projects both into the scene's fixed field of view. The Sun's height shapes twilight colors and ground lighting. The Moon changes phase and the orientation of its illuminated side changes too.
- **Stars and Milky Way.** The browser uses local sidereal time to turn the sky relative to the horizon. It projects stars from the HYG catalog and NASA's Milky Way map into the same view. Ridges hide low stars. Twilight, moonlight, clouds and fog affect how much of the Milky Way you can see.
- **Find the Galactic Center.** Go to 设置 → 壁纸与天气 → 天气与星空 and expand 银河 · 银心. Check its direction and altitude, along with estimated rise, transit and set times where it crosses the horizon.

## How the weather reaches the landscape

Click the weather beside the clock to search for a city or district, or grant location access. **The browser matches your location to a nearby city locally.** Weather requests use the city's coordinates. Changing cities updates the weather and sky while keeping your chosen landscape. You can compare Chengdu and Shanghai from the same bend in the river.

| Input | What changes on screen |
| --- | --- |
| Current forecast | The server fetches and caches weather automatically. Cloud cover at different heights and wind shape how clouds form, move and filter sunlight. Humidity and weather conditions influence the mist in the hills. |
| Rain and wind | Rain intensity changes the streaks, droplets on the glass and ripples on the water. Wind shifts the angle of the rain and stirs the surface. The river and lake each have their own flow and reflections. |
| Sky, terrain and water | The browser renders layers with WebGL 2. Ridges occlude celestial bodies, clouds shade the ground and the water responds to light and weather. Each scene preserves its own skyline and shore. |

Official builds request forecasts from [MET Norway](https://api.met.no/) (CC BY 4.0) and past temperatures from [NASA POWER](https://power.larc.nasa.gov/) by default. Model estimates can differ from the weather outside your window. Set `CUESKY_WEATHER=off` to disable those requests. Installed scenes and manual previews still work.

[Forecast mapping](preview/full/weather.js) · [Seasonal timing](web/landscape/growth.js) · [Sun, Moon and lake ice](web/landscape/climate.js) · [Galactic coordinates](web/landscape/galactic.js) · [Data and artwork credits](community/rights/credits.txt)

## Everyday use

- **Search and bookmarks.** Find a saved site, enter a URL or switch search engines. Group shortcuts in the sidebar and give a service separate LAN and external addresses.
- **Layout.** Drag shortcuts, resize cards and add a calendar, weather, local music or photos. Let icons and cards fade when idle and move the pointer to bring them back.
- **Storage.** Each browser keeps its own bookmarks, media and layout. The server manages access settings and additional wallpapers for everyone using that installation.

## Install with Docker

Use a desktop browser with WebGL 2. The official [Docker image](https://github.com/users/CliangL/packages/container/package/cuesky) and offline kits include the full **Alpine Lake** scene (雪山湖泊). **Jiangnan** (江南田园 · 徽村河湾) is an optional download of about 533 MiB. GitHub source archives include only a geometric sample.

Use Git and Docker with Compose in Linux container mode. Start in a directory without an existing `CueSky` folder. Docker picks amd64 or arm64 automatically. No registry login is required.

```sh
git clone --depth 1 --branch v0.1.0-beta.1 https://github.com/CliangL/CueSky.git
cd CueSky
docker compose -f community/compose.release.yaml up -d
```

Open [http://127.0.0.1:8080/](http://127.0.0.1:8080/) on the same computer. To change the port, put `CUESKY_PORT=18080` in `community/.env` before starting. Each browser loads the artwork from your host on first use and can reuse cached assets later.

**On a NAS**, [connect via SSH and set a password](community/SERVER.md#在电脑上通过-ssh-打开-nas) first, then configure [HTTPS on the LAN](community/SERVER.md#局域网-https). The default binding is loopback only. Keep the admin port off the public internet. Back up existing installations before following the [upgrade and rollback guide](community/UPGRADE.md). The detailed server guides are in Chinese.

<details>
<summary><b>Install from an offline kit if you can't reach the registry</b></summary>

1. Download one `.tar` file from the [release](https://github.com/CliangL/CueSky/releases/tag/v0.1.0-beta.1). Choose amd64 for Intel or AMD, arm64 for Apple silicon or 64-bit ARM. Verify it against `SHA256SUMS`.
2. With Docker, Compose and a POSIX shell available, unpack into an empty directory and run `sh install.sh` from the folder containing the script. For a different port, use `CUESKY_PORT=18080 sh install.sh` instead.
3. Open the local address above, adjusting the port if needed. Offline setup skips the registry pull. Weather updates and online downloads still require a connection.

</details>

<details>
<summary><b>Access settings and wallpaper management</b></summary>

On first use from a trusted admin device, set a password or choose 暂不设置 to skip. Under Settings → General (设置 → 通用), choose public or password access. In public mode anyone who can reach the address can use the desktop. Administration still requires sign-in. In password mode, 记住密码 keeps you signed in for up to 30 days.

**The desktop and administration share one password. Anyone who signs in has full admin rights.** For a family desktop, you can keep public mode on and keep the admin password to yourself. [Access guide](community/SERVER.md#访问与管理)

Administrators can download, import or remove additional scenes under 设置 → 壁纸与天气. Removal affects everyone on the server. Set `CUESKY_FEED` to choose a catalog or `off` to disable it. To mount a read-only collection, place files in `wallpapers/` before startup and include `community/compose.folders.yaml`. [Folder mounts](community/SERVER.md#可选的目录挂载) · [Subscriptions and rollback](community/gallery/README.md)

A `.cuesky` file plays without a passphrase. CueSky verifies its signature with a built-in public key. The file includes playback keys and data that recipients can read. Keep confidential material out of it.

</details>

## Source and content licenses

CueSky's own runtime code is available under [MPL 2.0](LICENSE). When distributing the program or minified web code, tell recipients where to obtain the corresponding covered source. [Official wallpapers](CONTENT.md) include AI-assisted artwork and are for personal use and self-hosting only. Branding, artwork and authoring tools are managed separately.

[Run from source](community/SERVER.md#直接使用-nodejs-24) · [License scope](NOTICE.txt) · [Third-party notices](community/rights/README.md) · [Report an issue](https://github.com/CliangL/CueSky/issues/new?title=%5BBeta%201%5D%20&body=Platform%20and%20CPU%20architecture%0A%0AInstallation%20method%20and%20version%0A%0ABrowser%20and%20version%0A%0ASteps%20to%20reproduce%0A%0AExpected%20behavior%0A%0AActual%20behavior%0A%0APlease%20remove%20personal%20addresses%2C%20bookmarks%20and%20credentials.)

Include your version, platform, browser and steps to reproduce. Remove private addresses, bookmarks, passwords and tokens.
