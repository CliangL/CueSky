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
  Pause,
  Play,
  RotateCcw,
  Sun,
  Wind,
  X,
} from "lucide-react";
import Atmosphere from "./Atmosphere";
import { wallpaper } from "./wallpaper";
import {
  previewDay,
  previewReading,
  seasons,
  weathers,
} from "./previewConditions";
import "./backgroundPreview.css";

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
export default function Background({ config, live, mobile, previewing, saveSet, exit }) {
  const [sample, show] = useState(null);
  const preview = previewing ? sample : null;
  return (
    <>
      <Atmosphere
        config={preview?.config ?? config}
        live={live}
        mobile={mobile}
        preview={preview}
      />
      {previewing && (
        <Controls key={config.previewHash} saveSet={saveSet} config={config} mobile={mobile} show={show} exit={exit} />
      )}
    </>
  );
}

function Controls({ config, mobile, show, saveSet, exit }) {
  const pane = useRef(null);
  const [folded, fold] = useState(false);
  const [playing, play] = useState(false);
  const [season, setSeason] = useState("summer");
  const [weather, setWeather] = useState("cloudy");
  const [highCloud, setHighCloud] = useState(false);
  const [wind, setWind] = useState(null);
  const [windFrom, setWindFrom] = useState(null);
  const [point, setPoint] = useState("sunset");
  const [alpine, setAlpine] = useState(false);
  const custom = (mobile && config.mobileWall) || config.wall;
  const style = useMemo(
    () => ({
      ...config,
      ...(custom && alpine ? { wall: "", mobileWall: "" } : {}),
      landscape: true,
      weatherFx: true,
      opacity: config.opacity || 100,
    }),
    [config, custom, alpine],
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
          <strong>{time}</strong>
          <div className="sceneContext">
            <span>
              {folded
                ? seasons.find((s) => s.id === season).label +
                  " · " +
                  (overcast
                    ? highCloud
                      ? "高云阴天"
                      : "低云阴天"
                    : selected.label)
                : (config.city || "成都") + " · " + day.date}
            </span>
            <span>
              {folded ? "背景预览" : mobile ? "模拟天气" : "模拟天气 · 北京时间"}
              {!folded && rain && (mobile ? ` · ${rain} mm/h` : ` · 基准雨强 ${rain} mm/h`)}
            </span>
          </div>
          <button
            aria-label={folded ? "展开面板" : "收起面板"}
            title={folded ? "展开面板" : "收起面板"}
            aria-expanded={!folded}
            onClick={toggle}
          >
            <Fold size={18} />
            <span>{folded ? "展开" : "收起"}</span>
          </button>
          <button
            className="sceneExit"
            aria-label="退出预览"
            title="退出模拟，恢复城市天气 (Esc)"
            onClick={exit}
          >
            <X size={17} />
            <span>退出预览</span>
          </button>
        </div>
        {!folded && (
          <>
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
            <div
              className="sceneWeather"
              role="group"
              aria-label="天气"
              style={{ "--weather-count": weathers.length }}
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
                    <Icon size={19} />
                    {label}
                  </button>
                );
              })}
            </div>
            <div className="sceneFooter">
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
            {overcast && (
              <div className="sceneChoice sceneClouds">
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
            {saveSet && <div className="sceneChoice">
              <button onClick={()=>saveSet({wind:speed,minute,season,weather,highCloud,alpine})}>保存预览组合</button>
              {config.previewSet && <button onClick={()=>{
                const s=config.previewSet;
                play(false);setSeason(s.season);setWeather(s.weather);setWind(s.wind);
                setPoint(s.minute);setHighCloud(s.highCloud);setAlpine(s.alpine);
              }}>载入预览组合</button>}
            </div>}
            {custom && (
              <div className="sceneChoice">
                <span>
                  {alpine
                    ? "内置壁纸"
                    : wallpaper(style, mobile).sky
                      ? "当前壁纸"
                      : "当前壁纸仅支持通用天气"}
                </span>
                <button onClick={() => setAlpine(!alpine)}>
                  {alpine ? "切回当前壁纸" : "预览内置壁纸"}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </dialog>,
    document.body,
  );
}
