import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  ChevronDown,
  ArrowUp,
  ChevronUp,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudRainWind,
  CloudSnow,
  CloudSun,
  Droplet,
  FolderOpen,
  Pause,
  Play,
  RotateCcw,
  Save,
  Sun,
  Wind,
  X,
} from "lucide-react";
import Atmosphere from "./Atmosphere";
import { wallpaper } from "./wallpaper";
import {
  previewDay,
  windowTrack,
  visibleSun,
  previewReading,
  seasons,
  weathers,
} from "./previewConditions";
import "./backgroundPreview.css";

const emptyScenes = [];
const shortTitles = new Map([
  ["雪山湖泊", "雪山"],
  ["江南田园", "江南"],
  ["暮色江湾", "江湾"],
]);
function sceneLabel(title) {
  const name = title.split(" · ")[0];
  return shortTitles.get(name) || name;
}
const icons = {
  clear: Sun,
  cloudy: CloudSun,
  overcast: Cloud,
  fog: CloudFog,
  mistRain: Droplet,
  drizzle: CloudDrizzle,
  moderate: CloudRainWind,
  rain: CloudRain,
  storm: CloudLightning,
  snow: CloudSnow,
};
const directions = ["北", "东北", "东", "东南", "南", "西南", "西", "西北"];
const times = [
  ["dawn", "晨曦"],
  ["sunrise", "日出"],
  ["noon", "正午"],
  ["sunset", "日落"],
  ["dusk", "暮色"],
  ["night", "深夜"],
];
const clock = (value) =>
  [Math.floor(value / 60), value % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");

// Keep the same WebGL context, maps and animation loop as the desktop.
// Only the background receives the temporary clock and weather.
export default function Background({ config, wallpapers, live, mobile, previewing, previewSet, saveSet, exit }) {
  const [sample, show] = useState(null);
  const preview = previewing ? sample : null;
  const scene = preview?.config ?? config;
  // Installed scenes use the seasonal player in both orientations. Only
  // separately uploaded phone photos need the mobile image path.
  const phonePhoto = mobile && !!scene.mobileWall;
  return (
    <>
      <Atmosphere
        wallpapers={wallpapers}
        config={scene}
        live={live}
        mobile={phonePhoto}
        preview={preview}
      />
      {previewing && (
        <Controls
          key={config.previewHash}
          config={config}
          wallpapers={wallpapers}
          mobile={mobile}
          show={show}
          previewSet={previewSet}
          saveSet={saveSet}
          exit={exit}
        />
      )}
    </>
  );
}

// Only mount in the expanded preview. A simulation choice must never
// change the live location, the signed camera or the civil sunset.
function WindowSun({ config, mobile, day, season, choose }) {
  const map = useMemo(() => wallpaper(config, mobile).sky, [config, mobile]);
  const track = useMemo(() => windowTrack(day, map), [day, map]);
  const [size, setSize] = useState(() => [window.innerWidth, window.innerHeight]);
  useEffect(() => {
    if (!track) return;
    const resize = () => setSize([window.innerWidth, window.innerHeight]);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [track]);
  const view = useMemo(() => {
    if (!track) return null;
    const current = visibleSun(track, ...size, config.blur);
    if (current) return { ...current, id: season };
    for (const id of ["autumn", "winter", "spring", "summer"]) {
      if (id === season) continue;
      const other = windowTrack(previewDay(config, id), map);
      const sample = visibleSun(other, ...size, config.blur);
      if (sample) return { ...sample, id };
    }
    return null;
  }, [track, season, size, config, map]);
  if (!view) return null;
  const label = view.id === season ? "看窗内太阳"
    : "试看" + seasons.find((s) => s.id === view.id).label + "晴天";
  return (
    <button className="sceneSun" aria-label={label}
      title={label + " · " + clock(view.start) + "–" + clock(view.end)}
      onClick={() => choose(view.id, view.minute)}>
      <Sun size={15} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}

function Controls({ config, wallpapers = emptyScenes, mobile, show, previewSet, saveSet, exit }) {
  const pane = useRef(null);
  const preset = location.hostname==="127.0.0.1"
    ? new URLSearchParams(location.search).get("previewTime") : null;
  // Compare the same registered deck in daylight and after an early sunset.
  // Loopback only. Use the same public controls and weather inputs as
  // manually selecting the view, without changing the live forecast.
  const study = new Map([
    ["clear-day",["clear",5,null,638]], ["overcast-day",["overcast",9,null,638]],
    ["light-rain",["drizzle",7,null,638]], ["moderate-rain",["moderate",12,null,638]],
    ["heavy-rain",["rain",18,null,638]], ["fog-day",["fog",1,null,638]],
    ["dawn",["cloudy",10,98,334]], ["fog",["fog",1,98,1108]],
    ["thunder",["storm",28,98,1187]], ["fogday",["fog",1,98,724]],
    ["showers",["moderate",28,98,1187]], ["downpour",["rain",28,98,1187]],
    ["mist",["fog",4,98,484]], ["ridge",["cloudy",10,98,1128]],
    ["fogwindow",["fog",4,248,598]], ["rainwindow",["rain",36,248,662]],
    ["hit",["rain",36,248,725]], ["away",["rain",36,68,725]],
    ["side",["rain",36,158,725]], ["rainnight",["rain",36,248,1230]],
    ["storm",["storm",49,248,1120]], ["drizzle",["drizzle",10,248,725]],
    ["still",["rain",0,248,725]], ["snow",["snow",9,null,729]],
    ["winter-noon", ["clear", 5, 98, 12*60+40, "winter"]],
    ["winter-low", ["clear", 5, 98, 17*60+55, "winter"]],
    ["winter-dusk", ["clear", 5, 98, 18*60+18, "winter"]],
  ]).get(preset);
  const minutePreset = study?.[3] ?? new Map([
    ["morning", 8*60], ["rush", 18*60+20], ["afterglow", 19*60+14],
    ["sunview", 17*60+9], ["sunsetview", 17*60+17],
    ["sunhigh", 12*60], ["sunstart", 16*60+17],
    ["evening", 20*60+30], ["late", 3*60],
    ["springnight", 70], ["summernight", 100],
  ]).get(preset);
  const [folded, fold] = useState(false);
  const [playing, play] = useState(false);
  const [season, setSeason] = useState(study?.[4] ?? (["rush","sunview","sunsetview","sunhigh","sunstart"].includes(preset) ? "autumn" : preset==="snow" ? "winter" : preset==="springnight" ? "spring" : "summer"));
  const [weather, setWeather] = useState(study?.[0] ?? (minutePreset != null ? "clear" : "cloudy"));
  const [highCloud, setHighCloud] = useState(false);
  const [wind, setWind] = useState(study?.[1] ?? null);
  const [windFrom, setWindFrom] = useState(study?.[2] ?? null);
  const [point, setPoint] = useState(minutePreset ?? "sunset");
  // Only the preview gets a different scene. Keep the same clock, weather,
  // desktop settings and navigation state while comparing installed scenes.
  const [selection, choose] = useState(null);
  const current = (mobile && config.mobileWall) || config.wall || "";
  const choices = useMemo(() => {
    const list = [
      { wall: "", title: config.title || "雪山湖泊" },
      ...wallpapers.filter((row) => row.wall && row.title),
    ];
    if (current && !list.some((row) => row.wall === current))
      list.push({ wall: current, title: "当前壁纸" });
    return list;
  }, [config.title, current, wallpapers]);
  const scene = choices.find((row) => row.wall === (selection ?? current))
    ?? choices.find((row) => row.wall === current);
  const style = useMemo(
    () => ({
      ...config,
      ...(scene.wall === current ? {} : {
        wall: scene.wall, mobileWall: "",
        wallSky: scene.wallSky, wallSize: scene.wallSize,
      }),
      landscape: true,
      weatherFx: true,
      opacity: config.opacity || 100,
    }),
    [config, current, scene],
  );
  const selected = weathers.find((w) => w.id === weather);
  const rain = selected.mmPerHour;
  const speed = wind ?? selected.wind;
  const day = useMemo(() => {
    const date = previewDay(config, season);
    return { ...date, night: (date.noon + 660) % 1440 };
  }, [config, season]);
  const minute = typeof point === "number" ? point : (day[point] ?? day.noon);
  const overcast = weather === "overcast";
  const reading = useMemo(
    () =>
      previewReading(
        { weather, wind: speed, windFrom, minute, highCloud: overcast && highCloud },
        day,
      ),
    [day, weather, speed, windFrom, minute, overcast, highCloud],
  );
  const heading = reading.live.wind_direction_10m;
  const direction = directions[Math.round(heading / 45) % 8] + "风";
  const time = clock(minute);
  const solar =
    day.sunrise != null && day.sunset != null && day.sunrise < day.sunset;
  const shortcut = (value) => {
    play(false);
    setPoint(value);
  };

  useLayoutEffect(() => {
    const dialog = pane.current;
    dialog.showModal();
    return () => {
      dialog.close();
      show(null);
    };
  }, [show]);
  useLayoutEffect(() => {
    show({ ...reading, config: style });
  }, [show, reading, style]);

  // Advance only the solar clock. Hidden tabs pause instead of skipping ahead.
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      if (!document.hidden) setPoint((m) => (m + 1) % 1440);
    }, 100);
    return () => clearInterval(id);
  }, [playing]);

  const Weather = icons[weather];
  const condition = overcast ? (highCloud ? "高云阴天" : "低云阴天") : selected.label;
  const Fold = folded ? ChevronUp : ChevronDown;
  const Playback = playing ? Pause : Play;
  const toggle = () => fold((value) => !value);
  return createPortal(
    <dialog
      ref={pane}
      className="wallPreview scenePreview"
      data-phone={mobile || undefined}
      aria-label="背景预览"
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        exit();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) toggle();
      }}
    >
      <section className="sceneDock" data-folded={folded || undefined}>
        <div className="sceneBar">
          <button
            className="scenePlay"
            aria-label={playing ? "暂停播放" : "播放一天"}
            title={playing ? "暂停播放" : "播放一天的光影变化"}
            onClick={() => {
              setPoint(minute);
              play(!playing);
            }}
          >
            <Playback size={16} fill="currentColor" />
          </button>
          <strong className="sceneClock" title="北京时间">{time}</strong>
          <span className="sceneCondition" title={"模拟天气 · " + condition}>
            {folded ? (
              <><Weather size={16} />模拟 · {condition}</>
            ) : (
              <>
                模拟 · {config.city || "成都"} · {day.date}
                {rain && <span> · 基准雨强 {rain} mm/h</span>}
              </>
            )}
          </span>
          {choices.length > 1 && (
            <div className="scenePicker" role="group" aria-label="切换壁纸">
              {choices.length <= 3 ? choices.map(({ wall, title }) => (
                <button key={wall} title={title} aria-label={title.split(" · ")[0]}
                  aria-pressed={scene.wall === wall}
                  onClick={() => choose(wall)}>
                  {sceneLabel(title)}
                </button>
              )) : (
                <select aria-label="选择壁纸" value={scene.wall}
                  onChange={(e) => choose(e.target.value)}>
                  {choices.map(({ wall, title }) =>
                    <option key={wall} value={wall}>{title}</option>)}
                </select>
              )}
            </div>
          )}
          {!folded && (
            <WindowSun
              config={style}
              mobile={mobile}
              day={day}
              season={season}
              choose={(id, value) => {
                setSeason(id);
                setWeather("clear");
                shortcut(value);
              }}
            />
          )}
          {!folded && saveSet && (
            <div className="scenePresets">
              <button
                aria-label="保存预览组合"
                title="保存预览组合"
                onClick={() => saveSet({
                  wind: speed, minute, season, weather, highCloud,
                  alpine: !!current && scene.wall === "",
                })}
              >
                <Save size={14} /><span>保存组合</span>
              </button>
              {previewSet && (
                <button
                  aria-label="载入预览组合"
                  title="载入预览组合"
                  onClick={() => {
                    const s = previewSet;
                    play(false);
                    setSeason(s.season);
                    setWeather(s.weather);
                    setWind(s.wind);
                    setPoint(s.minute);
                    setHighCloud(s.highCloud);
                    choose(s.alpine ? "" : null);
                  }}
                >
                  <FolderOpen size={14} /><span>载入</span>
                </button>
              )}
            </div>
          )}
          <button
            aria-label={folded ? "展开面板" : "收起面板"}
            title={folded ? "展开面板" : "收起面板"}
            aria-expanded={!folded}
            onClick={toggle}
          >
            <Fold size={18} />
          </button>
          <button
            className="sceneExit"
            aria-label="退出预览"
            title="退出模拟，恢复城市天气 (Esc)"
            onClick={exit}
          >
            <X size={17} />
          </button>
        </div>
        {!folded && (
          <>
            <div className="sceneTimeline">
              <input
                className="sceneTime"
                type="range"
                aria-label="预览时间"
                aria-valuetext={time}
                min="0"
                max="1439"
                step="1"
                value={minute}
                style={
                  solar
                    ? {
                        "--rise": day.sunrise / 14.4 + "%",
                        "--set": day.sunset / 14.4 + "%",
                      }
                    : undefined
                }
                onChange={(e) => shortcut(e.target.valueAsNumber)}
              />
              <div className="sceneTimes" role="group" aria-label="时段">
                {times.map(([key, label]) => (
                  <button
                    key={key}
                    disabled={day[key] == null}
                    onClick={() => shortcut(key)}
                    title={day[key] == null ? "当天没有此时段" : clock(day[key])}
                    aria-pressed={minute === day[key]}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div
              className="sceneWeather"
              role="group"
              aria-label="天气"
            >
              {weathers.map(({ id, label, mmPerHour }) => {
                const Icon = icons[id];
                return (
                  <button
                    key={id}
                    aria-pressed={id === weather}
                    onClick={() => {
                      if (weather !== id) {
                        setWeather(id);
                        // Keep a manually selected wind when comparing rain rates.
                        if (!rain || !mmPerHour) setWind(null);
                      }
                    }}
                  >
                    <Icon size={16} />
                    {label}
                  </button>
                );
              })}
            </div>
            {overcast && (
              <div className="sceneClouds">
                <span>
                  低云 {reading.live.cloud_cover_low}% · 中云{" "}
                  {reading.live.cloud_cover_mid}% · 高云{" "}
                  {reading.live.cloud_cover_high}%
                </span>
                <div role="group" aria-label="阴天云层">
                  <button
                    aria-pressed={!highCloud}
                    onClick={() => setHighCloud(false)}
                  >
                    低云为主
                  </button>
                  <button
                    aria-pressed={highCloud}
                    onClick={() => setHighCloud(true)}
                  >
                    高云为主
                  </button>
                </div>
              </div>
            )}
            <div className="sceneAdjust">
              <div className="sceneSeasons" role="group" aria-label="季节">
                {seasons.map(({ id, label }) => (
                  <button
                    key={id}
                    aria-pressed={season === id}
                    onClick={() => setSeason(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="sceneFooter">
                <label className="sceneWind">
                  <Wind size={17} />
                  风速
                  <input
                    type="range"
                    aria-label="风速"
                    aria-valuetext={speed + " km/h"}
                    min="0"
                    max="60"
                    value={speed}
                    onChange={(e) => setWind(e.target.valueAsNumber)}
                  />
                  <span>{speed} km/h</span>
                </label>
                {rain && (
                  <button
                    className="sceneResetWind"
                    aria-label="恢复默认风速"
                    title={`恢复${selected.label}的默认风速 ${selected.wind} km/h`}
                    onClick={() => setWind(null)}
                    disabled={wind === null}
                  >
                    <RotateCcw size={16} />
                  </button>
                )}
              </div>
              <div className="sceneBearing">
                <label>
                  <ArrowUp size={17} aria-hidden="true" style={{transform: `rotate(${heading}deg)`}} />
                  风向
                  <input
                    type="range"
                    aria-label="风向"
                    aria-valuetext={`${direction}，来向 ${heading} 度`}
                    min="0" max="359"
                    value={heading}
                    onChange={(e) => setWindFrom(e.target.valueAsNumber)}
                  />
                  <span>{direction} {heading}°</span>
                </label>
                <button
                  aria-label="恢复分层风向"
                  title="恢复各高度的默认风向"
                  onClick={() => setWindFrom(null)}
                  disabled={windFrom === null}
                >
                  <RotateCcw size={14} />
                  分层风
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </dialog>,
    document.body,
  );
}
