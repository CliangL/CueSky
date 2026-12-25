import MusicDeck, { importMusic } from "./MusicDeck";
import { filterSongs, musicRequest } from "./musicLibrary.js";
import { previewOnly, feedAddress, subscriptionRows, unsubscribe } from "../preview/full/runtime.js";
import { AccessSettings, Management, MemberSettings, AboutPrivacy, DesktopSyncChoice } from "./Account";
import { DeviceSettings } from "./DeviceConnections";
import DesktopBackup from "./DesktopBackup.jsx";
import SettingsWindow, {
  GeneralSettings,
  SystemUpdate,
  IdleSetting,
  homeVersion,
  isSetting,
} from "./SettingsWindow";
import { Badge, catalog } from "./WidgetKit";
import { ItemIcon } from "./ItemIcon";
import { iconGlass, iconGlassProps } from "./iconGlass";
import { phoneScene, wallpaper } from "./wallpaper";
import WallpaperCenter from "./WallpaperCenter";
import { landscapePosition } from "./skyProjection.js";
import { appPath } from "./appPath.js";
import { galacticCentre, galacticTimes } from "./landscape/galactic.js";
import { LanSettings } from "./LanSwitch";
import React, { useState, useEffect, useRef } from "react";
import {
  X,
  ChevronLeft,
  Music2,
  Settings2,
  ChevronRight,
  Trash2,
  Upload,
  CloudSun,
  Check,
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
import { importPlan, categoryLabel, matchesItem, removeBookmark, removeEmptyCategory } from "./categories";
import CategoryEditor from "./CategoryEditor";
import LinkCard from "./LinkCard";
import { kinds, defaultSize, canAddWidget } from "./layout";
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
function SubscriptionList({ d, patch, busy, notify }) {
  const { builtin, custom, missing } = subscriptionRows(d.feeds);
  function restore(rows) {
    const extra = d.feeds.length + rows.length - 20;
    if (extra > 0) return notify(`最多 20 个订阅，请先腾出 ${extra} 个位置`);
    return patch({ feeds: [...d.feeds, ...rows] }, false);
  }
  function row({ feed, source }) {
    const title = feed?.title || source?.title || feed.url;
    return (
      <div className="line feedRow" key={feed?.url || source.url}>
        <span>{title}<small>{feed ? "已订阅" : "未订阅"}</small></span>
        {feed ? (
          <>
            <input placeholder="分类" aria-label={title + "分类"} maxLength={32}
              defaultValue={feed.topic || ""} disabled={busy}
              onBlur={(event) => {
                const topic = event.target.value.trim();
                if (topic !== (feed.topic || ""))
                  patch({ feeds: d.feeds.map((f) => f === feed ? { ...f, topic } : f) }, false);
              }} />
            <button className="pill danger" disabled={busy} aria-label={`删除订阅「${title}」`}
              onClick={() => {
                if (confirm(`删除「${title}」订阅？${source ? "以后可以重新订阅。" : ""}`))
                  patch(unsubscribe(d, feed), false);
              }}><Trash2 size={15} /> 删除</button>
          </>
        ) : (
          <button className="pill" disabled={busy} aria-label={`订阅「${title}」`}
            onClick={() => restore([source])}><Plus size={15} /> 订阅</button>
        )}
      </div>
    );
  }
  return (
    <>
      <h3>内置订阅</h3>
      <div className="settingsGroup settingFields feedList">
        {builtin.map(row)}
        {missing.length > 1 && <button className="pill" disabled={busy}
          onClick={() => restore(missing)}>恢复全部内置订阅</button>}
      </div>
      {custom.length > 0 && <>
        <h3>自定义订阅</h3>
        <div className="settingsGroup settingFields feedList">{custom.map(row)}</div>
      </>}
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
  if (type === "player") return <MusicDeck {...props} />;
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
    management: "管理后台",
    network: "服务与网络",
    permissions: "访问权限",
    profile: "账号与同步",
    backup: "备份与恢复",
    privacy: "关于与隐私",
    systemUpdate: "系统更新",
    music: "我的音乐",
    library: "导航管理",
    category: modal.category === undefined ? "新建分类" : "重命名分类",
    folder: "整理文件夹",
  };

  const key = type + (item?.id || "");
  // Each child carries its parent, not just the sidebar category.
  let root = modal;
  while (root.back) root = root.back;
  const section = root.type || root;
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
          parent={modal.back}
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
          {modal.back && <button type="button" aria-label="返回上一级" onClick={close}><ChevronLeft /></button>}
          <h2>{names[type]}</h2>
          <button
            title="关闭"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => open("")}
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
  chooseSync,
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
  const [topic,setTopic]=useState("");
  const [plan,reviewImport]=useState(null);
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
  const push = type => open({ type, back: modal });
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
  const saveLinks = async (changes) => {
    const returnToList = modal.back === "library";
    const ok = await patch(changes, type !== "library" && !returnToList);
    if (ok && returnToList)
      open((current) => (current === modal ? "library" : current));
    return ok;
  };
  const deleteLink = (row) => {
    const changes = removeBookmark(d, row.id);
    if (!changes) return notify("网址已变更，或需先在编辑布局中解锁");
    return saveLinks(changes);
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
    const ok = await saveLinks({
      items: item
        ? d.items.map((i) => (i.id === item.id ? row : i))
        : [...d.items, row],
    });
    if (ok && !item && !modal.back)
      pick(modal.group === group ? group : row.pin ? "常用" : group);
  };
  const add = (w) => {
    if (!canAddWidget(w.kind, d.widgets))
      return notify(w.kind+"已在桌面");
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
        remove={item && (() => job(() => deleteLink(item)))}
      />
    );
  return (
    <>
      {type === "settings" && desktopSettings && (
        <GeneralSettings
          {...{ d, wallpapers, open, settings, patch, busy, push }}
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
          {!previewOnly && menu("profile", "账号与同步", KeyRound)}
          {!previewOnly && menu({type:"password",back:"settings"}, "访问与密码", KeyRound)}
          {!previewOnly && <AccessSettings general mobile {...{busy, push}} />}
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

          {!previewOnly && menu("systemUpdate", "系统更新", Settings2)}
          {menu("privacy", "关于与隐私", KeyRound)}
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
          manage={() => push("management")}
          {...{
            c,
            wallpapers,
            libraryChanged,
            settings,
            previewWeather,
            job,
            submit,
            mobile,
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
          {desktopSettings&&<GroupAppearance {...{d,patch,busy,tab}}/>}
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
                  <span title="双击重命名" onDoubleClick={() => changeCategory(g)}>
                    {categoryLabel(d, g)}
                  </span>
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
                      <summary title="单击展开或收起，双击重命名" onDoubleClick={() => changeCategory(g)}>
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
                        <button
                          aria-label={"添加网址到「" + g + "」"}
                          disabled={busy}
                          onClick={() => manageLink({ group: g })}
                        >
                          <Plus size={14} /> 添加网址
                        </button>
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
                      {items.map((i) => {
                        const locked = d.locks?.[i.id] || (i.folder && d.locks?.[i.folder]);
                        return (
                          <div className="bookmarkRow" key={i.id}>
                            <button
                              className="menu row"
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
                            <button
                              type="button"
                              className="removeBookmark danger"
                              aria-label={"删除网址「" + i.name + "」"}
                              title={locked ? "请先在编辑布局中解锁" : "删除网址"}
                              disabled={busy || loading || !!locked}
                              onClick={() => {
                                if (confirm(`删除「${i.name}」？该网址也会从桌面和常用中移除。`))
                                  deleteLink(i);
                              }}
                            >
                              <Trash2 size={16} />
                            </button>
                          </div>
                        );
                      })}
                    </details>
                  </div>
                );
              })}
            </SettingsGroup>
          )}
          {submit(async () => {
            const f = await upload(".html,.htm");
            if (!f) return;
            if(f.size>8*1024*1024)return notify("请选择 8 MiB 以内的书签文件");
            try{ reviewImport(importPlan(await f.text(),d,uid)) }catch(e){notify(e.message)}
          }, "导入浏览器书签 HTML")}
          {plan&&<div className="settingsGroup">
            <div className="prefRow">新增 {plan.items.length} · 重复 {plan.duplicates} · 跳过 {plan.skipped}</div>
            {plan.counts.map(([path,count])=><div key={path} className="prefRow"><span style={{overflowWrap:"anywhere"}}>{path}</span><small>{count} 项</small></div>)}
            <div className="prefRow">
              <button className="pill" onClick={()=>reviewImport(null)}>取消导入</button>
              <button className="primary" disabled={busy||!plan.items.length} onClick={async()=>{
                if(await patch({items:[...d.items,...plan.items],groups:plan.groups},false))reviewImport(null)
              }}>确认导入</button>
            </div>
          </div>}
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
      {type === "password" && <AccessSettings {...{busy, push}} />}
      {["management", "permissions", "network"].includes(type) && (
        <Management page={type} {...{busy, push}} />
      )}
      {type === "devices" && <DeviceSettings profileId={d.profileId || (d.ownerDesktop ? "owner" : "")}/>}
      {type === "privacy" && <AboutPrivacy />}
      {type === "profile" && <>
        <DesktopSyncChoice d={d} choose={chooseSync} busy={busy || edit} open={open} />
        <MemberSettings d={d} />
      </>}
      {type === "systemUpdate" && !previewOnly && <SystemUpdate />}
      {type === "backup" && <DesktopBackup {...{ d, patch, busy }} />}
      {type === "feeds" && (
        <>
          <SubscriptionList d={d} patch={patch} notify={notify} busy={busy || loading} />
          <SettingsGroup title="添加订阅" enabled={desktopSettings}>
            {input("订阅名称", a, put)}
            {input("订阅分类（选填）", topic, setTopic)}
            {input("RSS / Atom 地址", b, setB)}
          </SettingsGroup>
          {submit(async () => {
            if (d.feeds.length >= 20) return notify("最多添加 20 个订阅");
            const link = b.trim();
            if (!valid(link)) return notify("请输入 HTTPS 订阅地址");
            const url = new URL(link);
            if (url.protocol !== "https:" || url.username || url.password || url.hash)
              return notify("请使用不含登录信息和片段的 HTTPS 地址");
            if (d.feeds.some((f) => feedAddress(f.url) === feedAddress(url.href)))
              return notify("已添加该订阅");
            await api("news?source=" + encodeURIComponent(url.href));
            if (await patch({
              feeds: [...d.feeds, { url: url.href, topic:topic.trim().slice(0,32),title: a.trim().slice(0, 100) || url.hostname }],
            }, false)) {
              put("");setTopic("");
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
              disabled={!canAddWidget(k,d.widgets)}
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
          {v.kind==="资讯聚合"&&<Field name="固定来源">
            <select aria-label="固定来源" value={v.feed||""} onChange={e=>change({feed:e.target.value})}>
              <option value="">全部页签</option>
              <option value="weibo">微博热榜</option><option value="news">新闻头条</option>
              {d.feeds.map(f=><option key={f.url} value={f.url}>{f.title}</option>)}
            </select></Field>}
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
            <b>浏览器曲库</b>
            <button
              className="pill"
              disabled={loading}
              onClick={() =>
                job(async () => {
                  await importMusic(d, patch);
                  put("");
                })
              }
            >
              <Upload size={15} />
              {loading ? "导入中…" : "导入音乐"}
            </button>
          </div>
          {!previewOnly && <MusicSources m={m} />}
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
              {!song.nas && (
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
          {filterSongs(d.tracks, a).map((t) => (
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
  manage,
  desktopSettings,
  c,
  wallpapers,
  libraryChanged,
  settings,
  previewWeather,
  job,
  submit,
  mobile,
}) {
  const [style, set] = useState(c),
    [md, switcher] = useState(mobile),
    [custom, setCustom] = useState(c),
    k = md ? "mobileWall" : "wall",
    [analyzing, setAnalyzing] = useState(false),
    resolved = md ? phoneScene(style, wallpapers) : style;
  const choices = Array.isArray(wallpapers)
    ? wallpapers.filter((w) =>
        /^\/api\/files\/[a-f0-9]{64}\.(jpg|png|webp|gif)$/.test(w?.wall) &&
        w.wallSky?.path === w.wall)
    : [];
  choices.unshift({
    id: "alpine",
    title: c.title || "内置壁纸",
    category: "山川湖泊",
    wall: "",
  });
  const photo = custom[k];
  if (photo && !photo.startsWith("/api/files/") && !choices.some((w) => w.wall === photo)) {
    choices.push({
      id: "custom",
      title: "自定义壁纸",
      category: "我的上传",
      wall: photo,
      wallSky: custom[k + "Sky"],
      wallSize: custom[k + "Size"],
    });
  }
  const following = md && !style.mobileWall && resolved === style;
  const selection = md ? {
    ...resolved, wall: resolved.mobileWall || resolved.wall, following,
  } : style;
  function pickWallpaper(next) {
    if (!md) return update(next);
    const upload = next.wall && next.wall === photo &&
      choices.some((w) => w.id === "custom" && w.wall === photo);
    update({
      mobileScene: upload ? "" : next.wall || "alpine",
      mobileWall: upload ? photo : "",
      mobileWallSky: upload ? next.wallSky : undefined,
      mobileWallSize: upload ? next.wallSize : undefined,
    });
  }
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
      if (md) next.mobileScene = "";
      setCustom((prev) => ({ ...prev, ...next }));
      update(next);
    } finally {
      setAnalyzing(false);
    }
  };
  const update = (x) => set((v) => ({ ...v, ...x, ...(Object.hasOwn(x,"wall") && {autoScenes:false}) }));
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
  return (
    <>
      <WallpaperCenter
        manage={manage}
        options={choices}
        value={selection}
        disabled={analyzing}
        change={pickWallpaper}
        picker={screenPicker}
        upload={() => job(changeWallpaper)}
        onChanged={async () => {
          const reconcile = await libraryChanged();
          set(reconcile);
          setCustom(reconcile);
        }}
      />
      {md && (
        <button type="button" className="pill followWallpaper"
          aria-pressed={following} disabled={analyzing}
          onClick={() => update({ mobileScene: "", mobileWall: "",
            mobileWallSky: undefined, mobileWallSize: undefined })}>
          {following && <Check size={16} />} 跟随电脑壁纸
        </button>
      )}
      {analyzing && (
        <small className="skyStatus" role="status">
          <CloudSun size={16} /> 正在保存壁纸原图…
        </small>
      )}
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

function GroupAppearance({d,patch,busy,tab}){
 const [group,choose]=useState(tab);
 const current=[...groups,...d.groups].includes(group)?group:tab;
 const style=d.groupStyles?.[current]||{};
 const change=part=>{
   const groupStyles={...d.groupStyles};
   if(part)groupStyles[current]={...style,...part};else delete groupStyles[current];
   patch({groupStyles},false)
 };
 return <details className="settingsGroup searchProviders">
   <summary>分组外观</summary>
   <label className="prefRow">分类<select aria-label="外观分类" value={current} onChange={e=>choose(e.target.value)}>
    {[...groups,...d.groups].map(k=><option value={k} key={k}>{categoryLabel(d,k)}</option>)}</select></label>
   {[
     ["tone","分组背景",[["clear","透明"],["mist","浅雾"],["night","深色"]]],
     ["columns","网格布局",[[0,"标准"],[1,"宽松"],[2,"宽大"]]],
     ["gap","卡片间距",[[13,"标准"],[8,"紧凑"],[18,"疏朗"]]],
     ["icon","图标比例",[[67,"标准"],[50,"小"],[75,"大"]]],
   ].map(([field,label,options])=><label className="prefRow" key={field}>{label}
   <select aria-label={label} disabled={busy} value={style[field]??options[0][0]} onChange={e=>change({[field]:field==="tone"?e.target.value:Number(e.target.value)})}>
    {options.map(([id,text])=><option key={id} value={id}>{text}</option>)}</select></label>)}
   <button className="pill" onClick={()=>change(null)} disabled={busy}>恢复分组默认外观</button>
 </details>
}

function MusicSources({ m }) {
  const [library, setLibrary] = useState(null);
  const [target, assign] = useState("owner");
  const [pending, wait] = useState(false);
  const [message, report] = useState("");
  const [term, query] = useState("");
  const [limit, more] = useState(50);
  async function load(change, refresh=false, signal) {
    wait(true); report("");
    try {
      if (change) await musicRequest("/link",change,signal);
      const data = await musicRequest(refresh ? "?refresh=1" : "",null,signal);
      if (signal?.aborted) return;
      setLibrary(data);
      m.updateNas(data.songs.map(song=>({...song,src:appPath(song.stream)})));
      more(50);
    } catch (error) { if (!signal?.aborted) report(error.message); }
    finally { if (!signal?.aborted) wait(false); }
  }
  useEffect(()=>{
    const c = new AbortController();
    load(null,false,c.signal);
    return ()=>c.abort();
  },[]);
  const songs = filterSongs(m.nas, term);
  return <section className="musicSources">
      <div className="row spread"><strong>NAS 曲库 · {m.nas.length} 首</strong>
        <button className="pill" disabled={pending} onClick={()=>load(null,true)}>{pending ? "扫描中…" : "重新扫描"}</button></div>
      {message && <small role="status">{message}</small>}
      {library?.owner && <label className="row spread">关联到账号<select value={target} onChange={e=>assign(e.target.value)}>
        <option value="owner">主管理员（我）</option>{library.users.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}
      </select></label>}
      {library && !library.folders.length && <small>{!library.owner ? "请让主管理员为此账号关联音乐文件夹。" : library.fnos ? "先在飞牛应用设置中为 CueSky 授权音乐目录，重启应用后在此关联。" : "请在服务端配置 CUESKY_MUSIC_DIRS，Docker 可只读挂载到 /music。重启后在此关联。"}</small>}
      {library?.folders.map(f=>{
        const active=f.assigned?.includes(target);
        return <div className="row spread" key={f.id}><span>{f.path||f.name}
          {f.failed && <small role="alert">无法读取，请检查目录授权</small>}
          {f.truncated && <small>目录过大，仅显示前一万首</small>}</span>
          {library.owner && <button className="pill" disabled={pending} onClick={()=>load({id:f.id,target,enabled:!active})}>{active ? "取消关联" : "关联文件夹"}</button>}
        </div>;
      })}
      {!!m.nas.length && <input type="search" aria-label="搜索 NAS 曲库" placeholder="搜索 NAS 歌名、歌手或目录" value={term} onChange={e=>{query(e.target.value);more(50);}}/>}
      {songs.slice(0,limit).map(song=><button key={song.id} className="row trackBtn" onClick={()=>m.start(song)}><Play size={15}/><span>{song.title}<small>{[song.artist,song.source].filter(Boolean).join(" · ")}</small></span></button>)}
      {songs.length>limit && <button className="pill" onClick={()=>more(limit+50)}>显示更多</button>}
      {!songs.length && !!library?.folders.some(f=>f.active) && <small>{term ? "未找到匹配的歌曲" : "目录中没有找到支持的音频文件"}</small>}
  </section>;
}
