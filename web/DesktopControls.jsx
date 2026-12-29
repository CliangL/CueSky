// Shared desktop controls. Persistence, credentials and transport stay in the host adapter.
import React, { useState, useRef, useEffect } from "react";
import { ArrowUpRight, Plus, Trash2 } from "lucide-react";
import { api, groups, uid, upload, valid } from "./lib.js";
import { categoryLabel, importPlan } from "./categories.js";
import { feedAddress, subscriptionRows, unsubscribe } from "./subscriptions.js";
import { activeScene, applyLayout, layoutSnapshot } from "./layout.js";
import "./desktopControls.css";

export const repository = "https://github.com/CliangL/CueSky";
const qqGroup = "1141538275";

// Keep the required adjacent attribution link without adding a source label.
export function WeatherCredit({ data, children }) {
  if (data?.source !== "open-meteo") return children ?? null;
  return (
    <a className="weatherCredit" href="https://open-meteo.com/"
      target="_blank" rel="noreferrer" aria-label="Open-Meteo">
      {children ?? <ArrowUpRight size={14} aria-hidden="true" />}
    </a>
  );
}

export function ProjectContacts() {
  const number = useRef(null);
  const [status, setStatus] = useState("");
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(""), 3000);
    return () => clearTimeout(timer);
  }, [status]);

  async function copyGroup() {
    try {
      await navigator.clipboard.writeText(qqGroup);
      setStatus("已复制");
    } catch {
      // LAN HTTP may not expose the Clipboard API. Keep the number selectable.
      if (!number.current) return;
      const selection = window.getSelection();
      selection?.selectAllChildren(number.current);
      try {
        if (selection?.toString() === qqGroup && document.execCommand("copy")) {
          selection.removeAllRanges();
          setStatus("已复制");
          return;
        }
      } catch {
        /* Browser denied copying; leave the number selected. */
      }
      setStatus("请手动复制");
    }
  }

  return (
    <>
      <a
        className="prefRow cueContact"
        href={repository}
        target="_blank"
        rel="noopener noreferrer"
      >
        GitHub 项目仓库{" "}
        <span>
          <span className="cueRepoURL">{repository}</span>{" "}
          <ArrowUpRight size={16} aria-hidden="true" />
        </span>
      </a>
      <div className="prefRow cueContact">
        QQ 交流群{" "}
        <span>
          <span className="cueGroupNumber" ref={number}>
            {qqGroup}
          </span>
          <button
            type="button"
            className="pill"
            onClick={copyGroup}
            aria-live="polite"
          >
            {status || "复制群号"}
          </button>
        </span>
      </div>
    </>
  );
}

// Scope pending actions to their page. Escape only dismisses the confirmation.
export function useConfirmation() {
  const [choice, choose] = useState(null);
  const dialog = useRef(null);
  const description = React.useId();
  React.useLayoutEffect(() => {
    if (!choice) return;
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, [choice]);
  function ask(title, action, label = "删除", detail, danger = true) {
    choose({ title, action, label, detail, danger });
  }
  function close() {
    // Restore the opener while both nodes are still in the document.
    dialog.current.close();
    choose(null);
  }
  return [ask, choice && (
    <dialog
      className="wcConfirm"
      role="alertdialog"
      ref={dialog}
      aria-label={choice.title}
      aria-describedby={choice.detail ? description : undefined}
      onCancel={(event) => { event.preventDefault(); close(); }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <strong>{choice.title}</strong>
      {choice.detail && <p id={description}>{choice.detail}</p>}
      <div>
        <button type="button" className="pill" onClick={close}>取消</button>
        <button type="button" className={choice.danger ? "wcDanger" : "pill"} onClick={() => {
          close();
          choice.action();
        }}>{choice.label}</button>
      </div>
    </dialog>
  )];
}

function SubscriptionList({ d, patch, busy, notify }) {
  const [ask, confirmation] = useConfirmation();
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
        <span>
          {title}
          <small>{feed ? "已订阅" : "未订阅"}</small>
        </span>
        {feed ? (
          <>
            <input
              placeholder="分类"
              aria-label={title + "分类"}
              maxLength={32}
              defaultValue={feed.topic || ""}
              disabled={busy}
              onBlur={(event) => {
                const topic = event.target.value.trim();
                if (topic !== (feed.topic || ""))
                  patch(
                    {
                      feeds: d.feeds.map((f) =>
                        f === feed ? { ...f, topic } : f,
                      ),
                    },
                    false,
                  );
              }}
            />
            <button
              className="pill danger"
              disabled={busy}
              aria-label={`删除订阅「${title}」`}
              onClick={() => ask(
                `删除「${title}」订阅？`,
                () => patch(unsubscribe(d, feed), false),
                "删除",
                source ? "以后可以重新订阅。" : "",
              )}
            >
              <Trash2 size={15} /> 删除
            </button>
          </>
        ) : (
          <button
            className="pill"
            disabled={busy}
            aria-label={`订阅「${title}」`}
            onClick={() => restore([source])}
          >
            <Plus size={15} /> 订阅
          </button>
        )}
      </div>
    );
  }
  return (
    <>
      {confirmation}
      <h3>内置订阅</h3>
      <div className="settingsGroup settingFields feedList">
        {builtin.map(row)}
        {missing.length > 1 && (
          <button
            className="pill"
            disabled={busy}
            onClick={() => restore(missing)}
          >
            恢复全部内置订阅
          </button>
        )}
      </div>
      {custom.length > 0 && (
        <>
          <h3>自定义订阅</h3>
          <div className="settingsGroup settingFields feedList">
            {custom.map(row)}
          </div>
        </>
      )}
    </>
  );
}

export function FeedSettings({
  d,
  patch,
  busy,
  loading,
  notify,
  desktopSettings,
  input,
  submit,
  SettingsGroup,
}) {
  const [title, setTitle] = useState("");
  const [address, setAddress] = useState("");
  const [topic, setTopic] = useState("");
  return (
    <>
      <SubscriptionList
        d={d}
        patch={patch}
        notify={notify}
        busy={busy || loading}
      />
      <SettingsGroup title="添加订阅" enabled={desktopSettings}>
        {input("订阅名称", title, setTitle)}
        {input("订阅分类（选填）", topic, setTopic)}
        {input("RSS / Atom 地址", address, setAddress)}
      </SettingsGroup>
      {submit(async () => {
        if (d.feeds.length >= 20) return notify("最多添加 20 个订阅");
        const link = address.trim();
        if (!valid(link)) return notify("请输入 HTTPS 订阅地址");
        const url = new URL(link);
        if (
          url.protocol !== "https:" ||
          url.username ||
          url.password ||
          url.hash
        )
          return notify("请使用不含登录信息和片段的 HTTPS 地址");
        if (d.feeds.some((f) => feedAddress(f.url) === feedAddress(url.href)))
          return notify("已添加该订阅");
        await api("news?source=" + encodeURIComponent(url.href));
        if (
          await patch(
            {
              feeds: [
                ...d.feeds,
                {
                  url: url.href,
                  topic: topic.trim().slice(0, 32),
                  title: title.trim().slice(0, 100) || url.hostname,
                },
              ],
            },
            false,
          )
        ) {
          setTitle("");
          setTopic("");
          setAddress("");
        }
      }, "验证并添加")}
    </>
  );
}

export function BookmarkImport({ d, patch, busy, notify, submit }) {
  const [plan, reviewImport] = useState(null);
  // A confirmation must not erase a group added while the preview was open.
  useEffect(() => reviewImport(null), [d.groups, d.items]);
  return (
    <>
      {submit(async () => {
        const f = await upload(".html,.htm");
        if (!f) return;
        if (f.size > 8 * 1024 * 1024)
          return notify("请选择 8 MiB 以内的书签文件");
        try {
          reviewImport(importPlan(await f.text(), d, uid));
        } catch (e) {
          notify(e.message);
        }
      }, "导入浏览器书签 HTML")}
      {plan && (
        <div className="settingsGroup">
          <div className="prefRow">
            新增 {plan.items.length} · 重复 {plan.duplicates} · 跳过{" "}
            {plan.skipped}
          </div>
          {plan.counts.map(([path, count]) => (
            <div key={path} className="prefRow">
              <span style={{ overflowWrap: "anywhere" }}>{path}</span>
              <small>{count} 项</small>
            </div>
          ))}
          <div className="prefRow">
            <button className="pill" onClick={() => reviewImport(null)}>
              取消导入
            </button>
            <button
              className="primary"
              disabled={busy || !plan.items.length}
              onClick={async () => {
                if (
                  await patch(
                    { items: [...d.items, ...plan.items], groups: plan.groups },
                    false,
                  )
                )
                  reviewImport(null);
              }}
            >
              确认导入
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function GroupAppearance({ d, patch, busy, tab }) {
  const [group, choose] = useState(tab);
  const current = [...groups, ...d.groups].includes(group) ? group : tab;
  const style = d.groupStyles?.[current] || {};
  const change = (part) => {
    const groupStyles = { ...d.groupStyles };
    if (part) groupStyles[current] = { ...style, ...part };
    else delete groupStyles[current];
    patch({ groupStyles }, false);
  };
  return (
    <details className="settingsGroup searchProviders">
      <summary>分组外观</summary>
      <label className="prefRow">
        分类
        <select
          aria-label="外观分类"
          value={current}
          onChange={(e) => choose(e.target.value)}
        >
          {[...groups, ...d.groups].map((k) => (
            <option value={k} key={k}>
              {categoryLabel(d, k)}
            </option>
          ))}
        </select>
      </label>
      {[
        [
          "tone",
          "分组背景",
          [
            ["clear", "透明"],
            ["mist", "浅雾"],
            ["night", "深色"],
          ],
        ],
        [
          "columns",
          "网格布局",
          [
            [0, "标准"],
            [1, "宽松"],
            [2, "宽大"],
          ],
        ],
        [
          "gap",
          "卡片间距",
          [
            [13, "标准"],
            [8, "紧凑"],
            [18, "疏朗"],
          ],
        ],
        [
          "icon",
          "图标比例",
          [
            [67, "标准"],
            [50, "小"],
            [75, "大"],
          ],
        ],
      ].map(([field, label, options]) => (
        <label className="prefRow" key={field}>
          {label}
          <select
            aria-label={label}
            disabled={busy}
            value={style[field] ?? options[0][0]}
            onChange={(e) =>
              change({
                [field]:
                  field === "tone" ? e.target.value : Number(e.target.value),
              })
            }
          >
            {options.map(([id, text]) => (
              <option key={id} value={id}>
                {text}
              </option>
            ))}
          </select>
        </label>
      ))}
      <button className="pill" onClick={() => change(null)} disabled={busy}>
        恢复分组默认外观
      </button>
    </details>
  );
}

// History belongs to the current edit session, never to the persisted profile.
export function useDesktopHistory({ d, set, edit, modal, busy, moving, resetTools }) {
  const [past, remember] = useState([]);
  const [future, replay] = useState([]);
  function clearHistory() {
    remember([]);
    replay([]);
  }
  function arrange(next) {
    if (next.items.length !== d.items.length) clearHistory();
    else {
      remember(list => [...list.slice(-49), layoutSnapshot(d)]);
      replay([]);
    }
    set(next);
  }
  function travel(forward) {
    const from = forward ? future : past;
    if (!edit || modal || !from.length || busy || moving) return;
    (forward ? remember : replay)(list => [...list, layoutSnapshot(d)]);
    (forward ? replay : remember)(from.slice(0, -1));
    set(applyLayout(d, from.at(-1)));
    resetTools();
  }
  useEffect(() => {
    if (!edit || modal) return;
    function shortcut(e) {
      if (e.defaultPrevented || e.isComposing || (!e.metaKey && !e.ctrlKey) ||
          e.key.toLowerCase() !== "z" || e.target.closest?.("input,textarea,[contenteditable]")) return;
      e.preventDefault();
      travel(e.shiftKey);
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });
  const historyButtons = edit && <>
    <button disabled={!past.length || busy || !!moving} onClick={() => travel(false)} title="撤销布局 (Ctrl/⌘ Z)">撤销</button>
    <button disabled={!future.length || busy || !!moving} onClick={() => travel(true)} title="重做布局 (Ctrl/⌘ Shift Z)">重做</button>
  </>;
  return { arrange, clearHistory, historyButtons };
}

// The settings page stays mounted under the native preview dialog. Only
// previews opened here own a Back entry. Direct links keep their own exit.
export function useSettingsPreview(open) {
  const [entry, setEntry] = useState(null);
  React.useLayoutEffect(() => {
    if (entry === null) return;
    const back = () => setEntry(null);
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [entry]);

  function visit(next) {
    if (next !== "background") return open(next);
    if (entry !== null) return;
    const id = performance.now();
    history.pushState({ ...history.state, cuePreview: id }, "");
    setEntry(id);
  }
  function exit() {
    if (entry !== null && history.state?.cuePreview === entry) history.back();
    setEntry(null);
  }
  return { active: entry !== null, visit, exit };
}

// A preview or a scheduled selection only changes what is displayed. The host
// keeps ownership of the installed catalogue, saved selection and phone path.
export function useScheduledScene(config, installed, live, preview, phone) {
  const [hour, setHour] = useState(() => new Date().getHours());
  useEffect(() => {
    if (config.autoScenes !== true) return;
    const check = () => setHour(new Date().getHours());
    check();
    const id = setInterval(check, 15000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", check);
    };
  }, [config.autoScenes]);
  return React.useMemo(() => {
    const scene = preview || activeScene(config, installed, live, hour);
    return phone ? phone(scene, installed) : scene;
  }, [config, installed, live, hour, preview, phone]);
}
