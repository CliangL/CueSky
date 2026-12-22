import { AccessSettings } from "./Account";
import { DeviceSettings } from "./DeviceConnections";
import DesktopBackup from "./DesktopBackup.jsx";
import SettingsWindow, {
  GeneralSettings,
  IdleSetting,
  homeVersion,
  isSetting,
} from "./SettingsWindow";
import { Badge, catalog } from "./WidgetKit";
import { ItemIcon } from "./ItemIcon";
import { iconGlass, iconGlassProps } from "./iconGlass";
import { wallpaper } from "./wallpaper";
import WallpaperGallery from "./WallpaperGallery";
import WallpaperCenter from "./WallpaperCenter";
import { landscapePosition } from "./skyProjection.js";
import { capabilities } from "./landscape/regions.js";
import { galacticCentre, galacticTimes } from "./landscape/galactic.js";
import { LanSettings } from "./LanSwitch";
import React, { useState, useEffect, useRef } from "react";
import {
  X,
  Music2,
  Settings2,
  ChevronRight,
  Trash2,
  Upload,
  CloudSun,
  Sunset,
  KeyRound,
  HardDrive,
  Bookmark,
  Rss,
  LogOut,
  Layers,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Plus,
  Pencil,
  FolderPlus,
  Folder,
  Star,
  LayoutGrid,
  Search,
} from "lucide-react";
import { api, image, upload, uid, valid, full, groups } from "./lib";
import { categoryLabel, matchesItem, removeEmptyCategory } from "./categories";
import CategoryEditor from "./CategoryEditor";
import LinkCard from "./LinkCard";
import { kinds, defaultSize } from "./layout";
import { SizeChoices } from "./GridTools";
import { PhotoEditor } from "./Photos";
import CityPicker from "./CityPicker";
import { retryWeather, useWeather } from "./useWeather";
function SettingsGroup({ title, children, enabled }) {
  if (!enabled) return children;
  return (
    <>
      {title && <h3>{title}</h3>}
      <div className="settingsGroup settingFields">{children}</div>
    </>
  );
}
function Field({ name, children }) {
  return (
    <label className="field">
      <span>{name}</span>
      {children}
    </label>
  );
}
function Toggle({ name, value, change }) {
  return (
    <label className="row spread line">
      {name}
      <input
        type="checkbox"
        checked={!!value}
        onChange={(e) => change(e.target.checked)}
      />
    </label>
  );
}
export default function Panels(props) {
  const { modal, open, mobile, edit, busy } = props;
  const type = modal.type || modal,
    item = modal.item;
  const close = () => open(modal.back || "");
  const names = {
    settings: "设置",
    icons: "图标外观",
    look: "壁纸与天气",
    link: item ? "编辑网址" : "添加网址",
    widget: item?.id ? "编辑小组件" : "添加" + item?.kind,
    add: "添加小组件",
    feeds: "RSS 订阅",
    devices: "监控与设备",
    password: "访问与密码",
    backup: "备份与恢复",
    music: "我的音乐",
    library: "导航管理",
    category: modal.category === undefined ? "新建分类" : "重命名分类",
    folder: "整理文件夹",
  };

  const key = type + (item?.id || "");
  const section = modal.back || type;
  const card = type === "link" && <PanelPage key={key} {...props} />;
  if (!mobile && !edit && isSetting(section)) {
    const page = card ? section : type;
    return (
      <>
        <SettingsWindow
          type={page}
          title={names[page]}
          blocked={!!card}
          section={section}
          open={open}
          busy={busy}
          config={props.d.config || {}}
        >
          {/* Keep the filtered list, open groups and scroll position while editing. */}
          {section === "library" && (
            <div
              className="settingsPage"
              hidden={page !== "library"}
              key="library"
            >
              <PanelPage {...props} modal="library" desktopSettings />
            </div>
          )}
          {page !== "library" && (
            <div className="settingsPage" key={key}>
              <PanelPage {...props} desktopSettings />
            </div>
          )}
        </SettingsWindow>
        {card}
      </>
    );
  }
  if (card) return card;
  return (
    <div
      className={
        type === "look" || type === "icons" ? "scrim appearanceScrim" : "scrim"
      }
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section
        role="dialog"
        aria-label={names[type]}
        className={"panel glass " + (type === "add" ? "pickerPanel" : "")}
      >
        <div className="row spread panelhead">
          <h2>{names[type]}</h2>
          <button
            title="关闭"
            onMouseDown={(e) => e.preventDefault()}
            onClick={close}
          >
            <X />
          </button>
        </div>
        <PanelPage key={key} {...props} />
      </section>
    </div>
  );
}

function PanelPage({
  desktopSettings,
  d,
  wallpapers,
  libraryChanged,
  previewWeather,
  cols,
  modal,
  open,
  notify,
  patch,
  m,
  locked,
  mobile,
  settings,
  edit,
  pick,
  tab,
  busy,
}) {
  const type = modal.type || modal,
    item = modal.item,
    c = d.config || {};
  const [v, set] = useState(
    item || {
      group: d.groups.includes(modal.group) ? modal.group : d.groups[0],
      pin: true,
    },
  );
  const [a, put] = useState(""),
    [b, setB] = useState(""),
    [tmp, tmpSet] = useState(""),
    [loading, wait] = useState(false),
    [choosingCity, setChoosingCity] = useState(false);
  const change = (part) => set((old) => ({ ...old, ...part }));
  const close = () => open(modal.back || "");
  const manageLink = (part) =>
    open({
      type: "link",
      ...part,
      back: "library",
    });
  const changeCategory = (category) =>
    open({ type: "category", category, back: "library" });
  const renameButton = (group) => (
    <button
      className="renameCategory"
      aria-label={"重命名「" + categoryLabel(d, group) + "」"}
      title="重命名分类"
      onClick={() => changeCategory(group)}
    >
      <Pencil size={15} />
    </button>
  );
  const job = async (fn) => {
    try {
      wait(true);
      await fn();
    } catch (e) {
      notify(e.message);
    } finally {
      wait(false);
    }
  };
  const menu = (key, title, Icon) => (
    <button className="row menu" onClick={() => open(key)}>
      <Icon size={19} />
      {title}
      <ChevronRight size={16} />
    </button>
  );
  const submit = (fn, name = "保存") => (
    <button
      className={
        desktopSettings && type === "library"
          ? "pill importLinks"
          : "primary submit"
      }
      disabled={loading || busy || choosingCity}
      onClick={() => job(fn)}
    >
      {loading ? "请稍候…" : name}
    </button>
  );
  const del = (fn, label = "移除") => (
    <button
      className="danger"
      onClick={() => {
        if (confirm("确认" + label + "？")) fn();
      }}
    >
      <Trash2 size={16} />
      {label}
    </button>
  );
  const field = (k, n, p = "", t = "text") => (
    <Field name={n}>
      <input
        type={t}
        placeholder={p}
        value={v[k] || ""}
        onChange={(e) => change({ [k]: e.target.value })}
      />
    </Field>
  );
  const choice = useRef(0);
  const [iconOptions, setOptions] = useState([]);
  const lookup = (url, many) => {
    const target = new URL(url);
    if (target.username || target.password)
      throw Error("不能使用含凭据的网址取图");
    if (target.pathname === "/")
      return api(
        "icon?url=" +
          encodeURIComponent(target.origin) +
          (many ? "&choices=1" : ""),
      );
    return api("icon", { url: target.origin + target.pathname, choices: many });
  };
  const changeUrl = (url) => {
    choice.current++;
    setOptions([]);
    // Unknown legacy sources may be hand-picked. Never clear those on edit.
    change(
      v.iconSource === "site"
        ? { url, icon: "", originalIcon: false, iconSource: "" }
        : { url },
    );
  };
  const uploadIcon = async () => {
    const request = ++choice.current;
    const f = await upload(
      "image/png,image/jpeg,image/svg+xml,image/gif,image/webp,image/x-icon,image/vnd.microsoft.icon,.ico",
    );
    if (!f) return;
    const body =
      !f.type && f.name.toLowerCase().endsWith(".ico")
        ? new Blob([f], { type: "image/x-icon" })
        : f;
    const x = await api("image?purpose=icon", body);
    if (request === choice.current)
      change({
        icon: x.path,
        originalIcon: false,
        iconSource: "upload",
        serviceIcon: "",
      });
  };
  const getIcon = async () => {
    const url = full(v.url);
    if (!valid(url)) return;
    const request = ++choice.current;
    try {
      const x = await lookup(url, true);
      if (request !== choice.current) return;
      setOptions(x.choices || [{ path: x.path, label: "网站" }]);
      if (!v.icon && !v.serviceIcon)
        change({ icon: x.path, iconSource: "site", originalIcon: false });
    } catch {
      if (request === choice.current)
        notify("未能获取图标，可上传图片或使用默认图标");
    }
  };
  const saveLinks = async (items) => {
    const returnToList = modal.back === "library";
    const ok = await patch({ items }, !returnToList);
    if (ok && returnToList)
      open((current) => (current === modal ? "library" : current));
    return ok;
  };
  const updateItem = async () => {
    let { url, lan, name, group, icon } = v;
    url = full(url);
    lan = full(lan);
    if (!valid(url) || (lan && !valid(lan)))
      return notify("请输入有效的 HTTP 或 HTTPS 地址");
    if (!icon && !v.serviceIcon && !item?.id?.startsWith("starter-") &&
        (!item || item.url !== url)) {
      try {
        icon = (await lookup(url, false)).path;
      } catch {}
    }
    const row = {
      ...v,
      iconSource: icon && !v.icon ? "site" : v.iconSource,
      id: item?.id || uid(),
      name: name?.trim() || new URL(url).hostname,
      url,
      lan,
      group,
      icon,
    };
    if (!item && modal.addAtEnd) return modal.addAtEnd(row);
    const ok = await saveLinks(
      item
        ? d.items.map((i) => (i.id === item.id ? row : i))
        : [...d.items, row],
    );
    if (ok && !item && !modal.back)
      pick(modal.group === group ? group : row.pin ? "常用" : group);
  };
  const add = (w) => {
    if (w.kind === "音乐" && d.widgets.some((t) => t.kind === "音乐"))
      return notify("音乐播放器已在桌面");
    patch({ widgets: [...d.widgets, { ...w, id: uid() }] });
    setTimeout(
      () =>
        window.scrollTo({
          top: document.body.scrollHeight,
          behavior: "smooth",
        }),
      100,
    );
  };
  const song = m.current;
  const input = (name, val, fn, password = false) => (
    <input
      aria-label={name}
      type={password ? "password" : "text"}
      placeholder={name}
      value={val}
      onChange={(e) => fn(e.target.value)}
    />
  );
  const query = type === "library" ? a.trim().toLowerCase() : "";
  const filtered = query
    ? d.items.filter((i) => matchesItem(i, query))
    : d.items;
  if (type === "link")
    return (
      <LinkCard
        value={v}
        groups={d.groups}
        pinnedLabel={categoryLabel(d, "常用")}
        change={change}
        changeUrl={changeUrl}
        options={iconOptions}
        getIcon={() => job(getIcon)}
        uploadIcon={() => job(uploadIcon)}
        close={close}
        busy={loading || busy}
        save={() => job(updateItem)}
        remove={
          item &&
          (() => job(() => saveLinks(d.items.filter((i) => i.id !== item.id))))
        }
      />
    );
  return (
    <>
      {type === "settings" && desktopSettings && (
        <GeneralSettings
          {...{ d, wallpapers, open, settings, patch, busy }}
        />
      )}
      {type === "settings" && !desktopSettings && (
        <>
          {menu("library", "导航与分组", Bookmark)}
          {menu(
            { type: "icons", icons: iconGlass(c.iconGlass) },
            "图标外观",
            Settings2,
          )}
          {menu("look", "壁纸与天气", CloudSun)}
          {menu("background", "背景预览", Sunset)}
          {!mobile && menu("add", "添加小组件", Layers)}
          {menu("music", "音乐与曲库", Music2)}
          <IdleSetting
            config={c}
            settings={settings}
            busy={busy}
            mobile={mobile}
          />
          <label className="row spread line quoteToggle">
            显示每日一言
            <input
              type="checkbox"
              role="switch"
              checked={c.showDailyQuote !== false}
              disabled={busy}
              onChange={(e) =>
                settings({ showDailyQuote: e.target.checked }, false)
              }
            />
          </label>
          <h3>访问方式 · 仅本浏览器</h3>
          <LanSettings />

          <small>CueSky　{homeVersion}</small>
        </>
      )}
      {type === "icons" && (
        <IconAppearance
          value={modal.icons}
          change={(part) =>
            open({ ...modal, icons: { ...modal.icons, ...part } })
          }
          items={d.items}
          wallpaperSrc={wallpaper(c, mobile, 960).src}
          cancel={close}
          save={submit(() => settings({ iconGlass: modal.icons }))}
        />
      )}
      {type === "look" && (
        <Appearance
          {...{
            c,
            wallpapers,
            libraryChanged,
            settings,
            previewWeather,
            job,
            submit,
            mobile,
            setChoosingCity,
            desktopSettings,
          }}
        />
      )}
      {type === "category" && (
        <CategoryEditor
          d={d}
          previous={modal.category}
          busy={busy}
          edit={edit}
          save={async ({ name, changes }) => {
            if (!(await patch(changes, false))) return;
            if (modal.category === undefined || modal.category === tab)
              pick(changes.groupLabels ? modal.category : name);
            open((current) => (current === modal ? modal.back || "" : current));
          }}
          cancel={close}
        />
      )}
      {type === "library" && (
        <>
          <div className="row libraryTools">
            {desktopSettings && (
              <label className="settingsSearch">
                <Search size={15} />
                <input
                  type="search"
                  aria-label="搜索网址"
                  placeholder="搜索名称、分类或网址"
                  value={a}
                  onChange={(e) => put(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && a && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      e.stopPropagation();
                      put("");
                    }
                  }}
                />
              </label>
            )}
            <button
              className={desktopSettings ? "primary" : "pill"}
              onClick={() => manageLink({ group: tab })}
            >
              <Plus size={16} /> 添加网址
            </button>
            <button className="pill" onClick={() => changeCategory()}>
              <FolderPlus size={16} /> 新建分类
            </button>
          </div>
          {!desktopSettings &&
            input("搜索 " + d.items.length + " 个导航入口", a, put)}
          {query && !filtered.length && (
            <p role="status">没有匹配的网址，试试名称、分类或域名。</p>
          )}
          {!query && (
            <SettingsGroup enabled={desktopSettings} title="自动分类">
              {groups.map((g) => (
                <div className="libraryCategory autoCategory" key={g}>
                  {desktopSettings &&
                    (g === "常用" ? (
                      <Star size={17} />
                    ) : (
                      <LayoutGrid size={17} />
                    ))}
                  <span>{categoryLabel(d, g)}</span>
                  <small>
                    {desktopSettings
                      ? g === "常用"
                        ? d.items.filter((i) => i.pin).length
                        : d.items.length
                      : "自动"}
                  </small>
                  {renameButton(g)}
                </div>
              ))}
            </SettingsGroup>
          )}
          {(!query || filtered.length > 0) && (
            <SettingsGroup
              enabled={desktopSettings}
              title={query ? "搜索结果" : "我的分类"}
            >
              {d.groups.map((g) => {
                const items = filtered.filter((i) => i.group === g);
                if (query && !items.length) return null;
                const removal = removeEmptyCategory(d, g);
                return (
                  <div className="libraryCategory" key={g}>
                    {renameButton(g)}
                    <details open={!!query || undefined}>
                      <summary>
                        {desktopSettings ? (
                          <span className="categoryLabel">
                            <Folder size={17} />
                            <span>{g}</span>
                            <small>{items.length}</small>
                          </span>
                        ) : (
                          g + " · " + items.length
                        )}
                      </summary>
                      <div className="row categoryOrder">
                        {desktopSettings && (
                          <button onClick={() => manageLink({ group: g })}>
                            <Plus size={14} />
                            添加到此分类
                          </button>
                        )}
                        <button
                          disabled={busy || d.groups[0] === g}
                          onClick={() =>
                            patch(
                              {
                                groups: [g, ...d.groups.filter((t) => t !== g)],
                              },
                              false,
                            )
                          }
                        >
                          置顶
                        </button>
                        {removal && (
                          <button
                            className="danger"
                            disabled={busy}
                            onClick={async () => {
                              if ((await patch(removal, false)) && tab === g)
                                pick("常用");
                            }}
                          >
                            删除空组
                          </button>
                        )}
                      </div>
                      {items.map((i) => (
                        <button
                          className="menu row"
                          key={i.id}
                          onClick={() => manageLink({ item: i })}
                        >
                          <ItemIcon item={i} className="listIcon" />
                          <span className="linkLabel">
                            {i.name} {i.pin ? " ★" : ""}
                            {desktopSettings && valid(i.url) && (
                              <small>{new URL(i.url).hostname}</small>
                            )}
                          </span>
                          <ChevronRight size={15} />
                        </button>
                      ))}
                    </details>
                  </div>
                );
              })}
            </SettingsGroup>
          )}
          {submit(async () => {
            const f = await upload(".html,.htm");
            if (!f) return;
            const html = await f.text();
            const doc = new DOMParser().parseFromString(html, "text/html");
            const known = new Set(d.items.map((i) => i.url)),
              items = [];
            for (const el of doc.querySelectorAll("a[href]")) {
              let url = el.getAttribute("href");
              if (valid(url) && !known.has(url)) {
                items.push({
                  name: el.textContent.trim() || new URL(url).hostname,
                  url,
                  group: d.groups[0],
                  id: uid(),
                });
                known.add(url);
              }
            }
            if (
              confirm(
                "导入 " +
                  items.length +
                  " 个新书签到「" +
                  d.groups[0] +
                  "」？重复网址已跳过。",
              )
            )
              await patch({ items: [...d.items, ...items] }, !desktopSettings);
          }, "导入浏览器书签 HTML")}
        </>
      )}
      {type === "folder" && (
        <>
          {field("name", "文件夹名称")}
          {item.items.map((i) => (
            <div className="row spread line" key={i.id}>
              <button onClick={() => open({ type: "link", item: i })}>
                {i.name}
              </button>
              <button
                onClick={() =>
                  patch({
                    items: d.items.map((t) =>
                      t.id === i.id ? { ...t, folder: null } : t,
                    ),
                  })
                }
              >
                移出
              </button>
            </div>
          ))}
          {submit(() =>
            patch({
              items: d.items.map((t) =>
                t.folder === item.id ? { ...t, folderName: v.name } : t,
              ),
            }),
          )}
          {del(
            () =>
              patch({
                items: d.items.map((t) =>
                  t.folder === item.id ? { ...t, folder: null } : t,
                ),
              }),
            "解散文件夹",
          )}
        </>
      )}
      {type === "password" && <AccessSettings busy={busy} />}
      {type === "devices" && <DeviceSettings />}
      {type === "backup" && <DesktopBackup {...{ d, patch, busy }} />}
      {type === "feeds" && (
        <>
          {d.feeds.map((f) => (
            <div className="row line spread" key={f.url}>
              <span>{f.title}</span>
              {del(() =>
                patch({ feeds: d.feeds.filter((i) => i.url !== f.url) }, false),
              )}
            </div>
          ))}
          <SettingsGroup title="添加订阅" enabled={desktopSettings}>
            {input("订阅名称", a, put)}
            {input("RSS / Atom 地址", b, setB)}
          </SettingsGroup>
          {submit(async () => {
            if (d.feeds.length >= 20) return notify("最多添加 20 个订阅");
            const link = b.trim();
            if (!valid(link)) return notify("请输入 HTTPS 订阅地址");
            const url = new URL(link);
            if (url.protocol !== "https:" || url.username || url.password || url.hash)
              return notify("请使用不含登录信息和片段的 HTTPS 地址");
            if (d.feeds.some((f) => f.url === url.href))
              return notify("已添加该订阅");
            await api("news?source=" + encodeURIComponent(url.href));
            if (await patch({
              feeds: [...d.feeds, { url: url.href, title: a.trim().slice(0, 100) || url.hostname }],
            }, false)) {
              put("");
              setB("");
            }
          }, "验证并添加")}
        </>
      )}
      {type === "add" && (
        <div className="widgetList">
          {kinds.map((k) => (
            <button
              key={k}
              aria-label={k}
              onClick={() =>
                open({
                  type: "widget",
                  back: desktopSettings ? "add" : undefined,
                  item: { kind: k, size: defaultSize(k) },
                })
              }
            >
              <Badge kind={k} />
              <span>
                {k}
                <small>{catalog[k][2]}</small>
              </span>
              <Plus size={15} />
            </button>
          ))}
        </div>
      )}
      {type === "widget" && (
        <>
          {!v.id && (
            <SizeChoices
              kind={v.kind}
              cols={cols}
              value={v.size}
              choose={(size) => change({ size })}
            />
          )}
          {!["资讯聚合", "日历", "音乐", "计算器"].includes(v.kind) &&
            field("title", "标题", v.kind)}
          {v.kind === "照片" && (
            <PhotoEditor value={v} change={change} notify={notify} job={job} />
          )}
          {v.kind === "天气" && (
            <WeatherField
              desktop={!mobile}
              place={weatherPlace(v, c)}
              onSelect={change}
              onPending={setChoosingCity}
            />
          )}
          {v.kind === "时钟" && (
            <Field name="时区">
              <select
                value={v.zone || "Asia/Shanghai"}
                onChange={(e) => change({ zone: e.target.value })}
              >
                {[
                  "Asia/Shanghai",
                  "Asia/Tokyo",
                  "Asia/Singapore",
                  "Europe/London",
                  "America/Los_Angeles",
                  "America/New_York",
                  "UTC",
                ].map((z) => (
                  <option key={z}>{z}</option>
                ))}
              </select>
            </Field>
          )}
          {v.kind === "书签夹" && (
            <Field name="分组">
              <select
                value={v.group || ""}
                onChange={(e) => change({ group: e.target.value })}
              >
                <option value="">{categoryLabel(d, "全部")}</option>
                {d.groups.map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
            </Field>
          )}
          {["正计时", "倒计时"].includes(v.kind) &&
            field("target", "目标日期", "", "date")}
          {v.kind === "内嵌网页" && field("url", "网址", "https://")}
          {v.kind === "自定义 HTML" && (
            <textarea
              placeholder="HTML / CSS，脚本禁用"
              value={v.text || ""}
              onChange={(e) => change({ text: e.target.value })}
            />
          )}
          {v.id && (
            <small>
              在「编辑布局」中选中卡片，点「调整尺寸」切换小、中、大三种版式。
            </small>
          )}
          {submit(async () => {
            const saved =
              v.kind === "天气" ? { ...v, ...weatherPlace(v, c) } : v;
            if (v.kind === "内嵌网页" && !valid(v.url))
              return notify("网址无效");
            if (["正计时", "倒计时"].includes(v.kind) && !v.target)
              return notify("请选择日期");
            v.id
              ? patch({
                  widgets: d.widgets.map((t) => (t.id === v.id ? saved : t)),
                })
              : add(saved);
          })}
          {v.id &&
            del(
              () => patch({ widgets: d.widgets.filter((t) => t.id !== v.id) }),
              "移除组件",
            )}
        </>
      )}
      {type === "music" && (
        <>
          <div className="row spread">
            <b>本地曲库</b>
            <button
              className="pill"
              disabled={loading}
              onClick={() =>
                job(async () => {
                  const files = await upload("audio/*,.flac,.mp3,.m4a", true);
                  if (!files) return;
                  const tracks = [...d.tracks];
                  for (const f of files) {
                    const t = await api(
                      "audio?ext=" +
                        encodeURIComponent(f.name.split(".").pop()),
                      f,
                    );
                    if (!t.title)
                      t.title = f.name.split(".").slice(0, -1).join(".");
                    if (!tracks.some((i) => i.id === t.id)) tracks.push(t);
                  }
                  put("");
                  patch({ tracks }, false);
                })
              }
            >
              <Upload size={15} />
              {loading ? "导入中…" : "导入音乐"}
            </button>
          </div>
          {song && (
            <>
              <h3>
                {song.title}　{song.artist}
              </h3>
              <p>{m.lyric || "暂无同步歌词"}</p>
              <div className="row audio">
                <button onClick={() => m.skip(-1)}>
                  <SkipBack />
                </button>
                <button onClick={m.toggle}>
                  {m.play ? <Pause /> : <Play />}
                </button>
                <button onClick={() => m.skip()}>
                  <SkipForward />
                </button>
                <button
                  className={m.random ? "good" : ""}
                  onClick={() => m.shuffle(!m.random)}
                >
                  <Shuffle />
                </button>
                <input
                  type="range"
                  aria-label="音量"
                  min="0"
                  max="1"
                  step=".01"
                  defaultValue={m.audio.current?.volume}
                  onChange={(e) => (m.audio.current.volume = +e.target.value)}
                />
              </div>
              {(!song.remote || d.tracks.some((x) => x.id === song.id)) && (
                <div className="row">
                  {["封面", "歌词"].map((x, j) => (
                    <button
                      key={x}
                      className="pill"
                      onClick={() =>
                        job(async () => {
                          const f = j
                            ? await upload(".lrc,.txt")
                            : await image();
                          if (!f) return;
                          const next = {
                            ...song,
                            ...(j ? { lrc: await f.text() } : { cover: f }),
                          };
                          m.select(next);
                          patch(
                            {
                              tracks: d.tracks.map((t) =>
                                t.id === song.id ? next : t,
                              ),
                            },
                            false,
                          );
                        })
                      }
                    >
                      更换{x}
                    </button>
                  ))}
                </div>
              )}
              {m.lyrics && (
                <details>
                  <summary>查看歌词</summary>
                  <pre>{m.lyrics}</pre>
                </details>
              )}
            </>
          )}
          {d.tracks.length ? (
            <input
              type="search"
              aria-label="搜索本地歌单"
              placeholder="歌名或歌手"
              value={a}
              onChange={(e) => put(e.target.value)}
            />
          ) : (
            <p>导入的歌曲保存在当前浏览器。</p>
          )}
          {d.tracks.filter((t) =>
            [t.title, t.artist, t.album].join(" ").toLowerCase().includes(a.toLowerCase()),
          ).map((t) => (
            <div className="row spread line" key={t.id}>
              <button className="row trackBtn" onClick={() => m.start(t)}>
                <Play size={15} />
                <div>
                  {t.title}
                  <small>
                    {t.artist}　{t.source || "本地音乐"}
                  </small>
                </div>
              </button>
              {del(() => {
                if (song?.id === t.id) {
                  m.audio.current.pause();
                  m.select(null);
                }
                patch(
                  { tracks: d.tracks.filter((x) => x.id !== t.id) },
                  false,
                );
              })}
            </div>
          ))}
        </>
      )}
    </>
  );
}
function weatherPlace(value, fallback = {}) {
  const place = value.city ? value : fallback;
  return {
    city: place.city || "成都",
    lat: place.lat ?? 30.67,
    lon: place.lon ?? 104.06,
    region: place.region,
  };
}

function NightSkyInfo({ place, zone }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const centre = galacticCentre(place.lat, place.lon, now);
  if (!centre) return null;
  const { events, cityZone } = galacticTimes(centre, zone);
  const direction = ["北", "东北", "东", "东南", "南", "西南", "西", "西北"][
    Math.round(centre.az / 45) % 8
  ];
  return (
    <details className="nightSkyInfo">
      <summary>
        银河 · 银心
        {centre.alt < 0
          ? "在地平线下"
          : "位于" + direction + "方，高度 " + Math.round(centre.alt) + "°"}
      </summary>
      {events.length ? (
        <>
          <div>
            {centre.alt < 0 ? "下次" : "本次"}升落 ·{" "}
            {cityZone ? place.city + "当地时间" : "设备时间"}
          </div>
          <dl>
            {events.map((time, i) => (
              <div key={i}>
                <dt>{["升起", "最高", "落下"][i]}</dt>
                <dd>{time}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <div>
          银心在此纬度
          {centre.horizon === "above" ? "全天都在地平线上方" : "不会升出地平线"}
          。
        </div>
      )}
      <div>
        方位角 {Math.round(centre.az) % 360}° · 高度角 {centre.alt.toFixed(1)}°
      </div>
      <p>
        按水平地平线估算银心位置。银河带横跨天空，画面中能看到多少还取决于视野、山脊、暮光、月光和云雾。
      </p>
    </details>
  );
}

function WeatherField({ place, onSelect, onPending, nightSky, desktop }) {
  const { live, notice } = useWeather(place.lat, place.lon);
  return (
    <>
      <CityPicker
        desktop={desktop}
        value={place}
        onSelect={onSelect}
        onPending={onPending}
      />
      <small className="conditions" role="status">
        {live
          ? [
              place.city,
              (live.stale ? "上次 " : "") + (live.time?.slice(11, 16) || ""),
              live.mode + " " + Math.round(live.temperature_2m) + "°",
              live.snowfall > 0
                ? "降雪 " + live.snowfall + " cm"
                : live.precipitation > 0
                  ? "降水 " + live.precipitation + " mm"
                  : "",
              live.cloud_cover != null && "云量 " + live.cloud_cover + "%",
              live.visibility != null &&
                "能见度 " + Number((live.visibility / 1000).toFixed(1)) + " km",
            ]
              .filter(Boolean)
              .join(" · ")
          : notice?.detail || "正在获取" + place.city + "天气…"}
        {live && notice && " · " + notice.detail}
        {notice?.retry && (
          <button type="button" onClick={() => retryWeather(place)}>
            立即重试
          </button>
        )}
      </small>
      {nightSky && <NightSkyInfo place={place} zone={live?.timezone} />}
    </>
  );
}

function IconAppearance({ value, change, items, wallpaperSrc, cancel, save }) {
  const controls = [
    ["transparency", "玻璃透明度", 100, 1, "%"],
    ["frost", "磨砂强度", 24, 0.5, " px"],
  ];
  const sample = items.length
    ? items.slice(0, 3)
    : [{ name: "相册" }, { name: "音乐" }, { name: "搜索" }];
  return (
    <>
      <div
        className="iconSample"
        aria-label="图标预览"
        {...iconGlassProps(value)}
      >
        <img className="iconWallpaper" src={wallpaperSrc} alt="" />
        {sample.map((item) => (
          <ItemIcon
            key={item.id ?? item.name}
            item={item}
            desktop
            glass={value.enabled}
          />
        ))}
      </div>
      <div className="iconChoice" role="group" aria-label="图标底板">
        <button
          aria-pressed={!value.enabled}
          onClick={() => change({ enabled: false })}
        >
          默认
        </button>
        <button
          aria-pressed={value.enabled}
          onClick={() => change({ enabled: true })}
        >
          毛玻璃
        </button>
      </div>
      {value.enabled && (
        <>
          {controls.map(([key, label, max, step, unit]) => (
            <label key={key} className="iconSlider" htmlFor={"icons-" + key}>
              <span className="row spread">
                {label}
                <output htmlFor={"icons-" + key}>
                  {value[key]}
                  {unit}
                </output>
              </span>
              <input
                id={"icons-" + key}
                type="range"
                aria-label={label}
                aria-valuetext={value[key] + unit}
                min={0}
                max={max}
                step={step}
                value={value[key]}
                onChange={(e) => change({ [key]: e.target.valueAsNumber })}
              />
            </label>
          ))}
          <div className="row spread">
            图案颜色
            <div className="iconChoice" role="group" aria-label="图案颜色">
              <button
                aria-pressed={value.tone === "color"}
                onClick={() => change({ tone: "color" })}
              >
                原彩
              </button>
              <button
                aria-pressed={value.tone === "white"}
                onClick={() => change({ tone: "white" })}
              >
                白色
              </button>
            </div>
          </div>
        </>
      )}
      <small>仅调整主页网址和文件夹的外观，保留已上传的原图。</small>
      <div className="row iconActions">
        <button className="pill" onClick={cancel}>
          取消
        </button>
        {save}
      </div>
    </>
  );
}

function Appearance({
  desktopSettings,
  c,
  wallpapers,
  libraryChanged,
  settings,
  previewWeather,
  setChoosingCity,
  job,
  submit,
  mobile,
}) {
  const [style, set] = useState(c),
    [md, switcher] = useState(mobile),
    [custom, setCustom] = useState(c),
    k = md ? "mobileWall" : "wall",
    [analyzing, setAnalyzing] = useState(false),
    { src, sky } = wallpaper(style, md, 960);
  const choices =
    !mobile && !md && Array.isArray(wallpapers)
      ? wallpapers.filter(
          (w) =>
            /^\/api\/files\/[a-f0-9]{64}\.(jpg|png|webp|gif)$/.test(w?.wall) &&
            w.wallSky?.path === w.wall,
        )
      : [];
  const canSwitch = !mobile && !md;
  if (canSwitch) {
    choices.unshift({
      id: "alpine",
      title: c.title || "内置壁纸",
      category: "山川湖泊",
      wall: "",
    });
    if (
      custom.wall &&
      !custom.wall.startsWith("/api/files/") &&
      !choices.some((w) => w.wall === custom.wall)
    ) {
      const { wall, wallSky, wallSize } = custom;
      choices.push({
        id: "custom",
        title: "自定义壁纸",
        category: "我的上传",
        wall,
        wallSky,
        wallSize,
      });
    }
  }
  const areas = capabilities(sky);
  const detected = Object.entries({
    sky: "天空",
    mountain: "山体",
    trees: sky?.vegetation === "evergreen" ? "常绿林" : "树木",
    water: "水面",
    window: "窗景",
    snow: "积雪",
    mist: "山雾",
  })
    .filter(([key]) => areas[key])
    .map(([, label]) => label)
    .join("、");
  const changeWallpaper = async () => {
    const file = await upload("image/jpeg,image/png,image/webp,image/gif");
    if (!file) return;
    if (file.size > 48 * 1024 * 1024) throw Error("壁纸请控制在 48 MB 以内");
    setAnalyzing(true);
    try {
      const result = await api("image?purpose=wallpaper", file);
      const next = {
        [k]: result.path,
        [k + "Sky"]: result.sky,
        [k + "Size"]: result.size,
      };
      if (canSwitch) setCustom(next);
      update(next);
    } finally {
      setAnalyzing(false);
    }
  };
  const update = (x) => set((v) => ({ ...v, ...x }));
  useEffect(() => {
    previewWeather(style);
  }, [style, previewWeather]);
  useEffect(() => () => previewWeather(null), [previewWeather]);
  const screenPicker = (
    <select
      aria-label="壁纸设备"
      disabled={analyzing}
      value={String(md)}
      onChange={(e) => switcher(e.target.value === "true")}
    >
      <option value="false">电脑壁纸</option>
      <option value="true">手机壁纸</option>
    </select>
  );
  const locationFields = (
    <SettingsGroup enabled={desktopSettings} title="天气与星空">
      <WeatherField
        desktop={!mobile}
        nightSky
        place={weatherPlace(style)}
        onSelect={update}
        onPending={setChoosingCity}
      />
    </SettingsGroup>
  );
  return (
    <>
      {!(canSwitch && desktopSettings) && (
        <div className="row spread">
          {screenPicker}
          <button
            className="pill"
            disabled={analyzing}
            onClick={() => job(changeWallpaper)}
          >
            {canSwitch && <Upload size={16} />}
            {canSwitch ? "上传壁纸" : "更换壁纸"}
          </button>
          {!canSwitch && (
            <button
              disabled={analyzing}
              onClick={() =>
                update({
                  [k]: "",
                  [k + "Sky"]: undefined,
                  [k + "Size"]: undefined,
                })
              }
            >
              默认
            </button>
          )}
        </div>
      )}
      {canSwitch ? (
        desktopSettings ? (
          <WallpaperCenter
            options={choices}
            value={style}
            disabled={analyzing}
            change={update}
            picker={screenPicker}
            upload={() => job(changeWallpaper)}
            onChanged={async () => {
              const reconcile = await libraryChanged();
              set(reconcile);
              setCustom(reconcile);
            }}
          />
        ) : (
          <WallpaperGallery
            options={choices}
            value={style}
            disabled={analyzing}
            change={update}
          />
        )
      ) : (
        <div className="preview">
          <img
            src={src}
            alt={md ? "手机壁纸预览" : "电脑壁纸预览"}
            style={{
              objectPosition: landscapePosition(sky),
              filter: "blur(" + (style.blur || 0) / 3 + "px)",
              opacity: (style.opacity ?? 100) / 100,
            }}
          />
          <div
            style={{
              background: style.mask || "#041328",
              opacity: (style.shade ?? 22) / 100,
            }}
          />
          <span>CueSky</span>
        </div>
      )}
      {(!desktopSettings || analyzing) && (
        <small className="skyStatus" role="status">
          <CloudSun size={16} />
          {analyzing
            ? "正在保存壁纸原图…"
            : !sky
              ? "尚无专属模板，已使用通用天气效果"
              : detected
                ? "场景已匹配 · " + detected
                : sky.type === "interior"
                  ? "室内光照随昼夜变化"
                  : "通用天气效果"}
        </small>
      )}
      {desktopSettings && locationFields}
      <SettingsGroup enabled={desktopSettings} title="画面与动效">
        {(detected || sky?.type === "interior") && (
          <Toggle
            name="壁纸光影与季节"
            value={style.landscape !== false}
            change={(landscape) => update({ landscape })}
          />
        )}
        <Toggle
          name="天气与玻璃动效"
          value={style.weatherFx !== false}
          change={(weatherFx) => update({ weatherFx })}
        />
        {[
          ["透明度", "opacity", 100, 100],
          ["蒙版", "shade", 22, 90],
          ["模糊", "blur", 0, 30],
        ].map(([n, k, v, max]) => (
          <Field key={k} name={n + " " + (style[k] ?? v)}>
            <input
              type="range"
              min="0"
              max={max}
              value={style[k] ?? v}
              onChange={(e) => update({ [k]: +e.target.value })}
            />
          </Field>
        ))}
        <Field name="蒙版颜色">
          <input
            type="color"
            value={style.mask || "#041328"}
            onChange={(e) => update({ mask: e.target.value })}
          />
        </Field>
      </SettingsGroup>
      {!desktopSettings && locationFields}
      <small>
        {!desktopSettings && "所选城市的天气驱动背景，壁纸场景单独选择 · "}
        天气预报由 CueSky 根据{" "}
        <a href="https://api.met.no/" target="_blank" rel="noreferrer">
          MET Norway
        </a>{" "}
        数据整理（
        <a
          href="https://creativecommons.org/licenses/by/4.0/"
          target="_blank"
          rel="noreferrer"
        >
          CC BY 4.0
        </a>
        ）
        {" · 历史气温 "}
        <a href="https://power.larc.nasa.gov/" target="_blank" rel="noreferrer">
          NASA POWER
        </a>
        {" · 城市 "}
        <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">
          GeoNames
        </a>
      </small>
      <small>
        星表选编自{" "}
        <a
          href="https://github.com/astronexus/HYG-Database/tree/main/hyg"
          target="_blank"
          rel="noreferrer"
        >
          David Nash · HYG 4.1
        </a>
        {" · "}
        <a
          href="https://creativecommons.org/licenses/by-sa/4.0/"
          target="_blank"
          rel="noreferrer"
        >
          CC BY-SA 4.0
        </a>
        <br />
        银河星图来自{" "}
        <a
          href="https://svs.gsfc.nasa.gov/4851/"
          target="_blank"
          rel="noreferrer"
        >
          NASA/Goddard SVS
        </a>
        {" · Gaia DR2，ESA/Gaia/DPAC"}
      </small>
      {submit(async () => {
        await settings({
          ...style,
          weather: undefined,
          intensity: undefined,
        });
      }, "应用到桌面")}
    </>
  );
}
