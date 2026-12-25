// SPDX-License-Identifier: MPL-2.0
import React, { useEffect, useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { userLimit, desktopStatus } from "./desktopBackup";
import { listVersions, saveVersion, deleteVersion, versionFile, exportUserBackup,
  readUserBackup, restoreUserBackup, missingScene } from "../preview/full/runtime.js";

function summary(d) {
  return (
    d.items.length +
    " 个收藏 · " +
    d.widgets.length +
    " 个小组件 · " +
    d.feeds.length +
    " 个订阅"
  );
}

export default function DesktopBackup({ d, patch, busy }) {
  const file = useRef(null);
  const [candidate, preview] = useState(null);
  const [status, report] = useState("");
  const [reading, wait] = useState(false);
  const disabled = busy || reading;

  const [name, rename] = useState("");
  const [list, show] = useState([]);
  const [routes, setRoutes] = useState(false);
  const [personal, setPersonal] = useState(false);
  useEffect(() => {
    let active = true;
    listVersions().then(rows => { if (active) show(rows); })
      .catch(() => report("本机版本不可用，请直接导出文件。"));
    return () => { active = false; };
  }, []);
  async function run(fn) {
    wait(true);
    report("");
    try { await fn(); }
    catch { report("操作未完成。请检查备份格式、媒体、文件大小和本机剩余空间。"); }
    finally { wait(false); }
  }
  async function checkpoint(label) {
    const json = await exportUserBackup(d, { routes: true, personal: true });
    show(await saveVersion(label, json));
    rename("");
    report("已保存本机版本");
  }
  function erase(row) {
    if (!confirm("删除版本「" + row.name + "」？")) return;
    run(async () => {
      show(await deleteVersion(row.key));
      preview(null);
      report("已删除版本");
    });
  }
  function download(row) {
    run(async () => {
      const json = row ? await versionFile(row.key) : await exportUserBackup(d, { routes, personal });
      const saved = readUserBackup(json);
      if (row && !confirm("本机版本可能包含内网地址和个人媒体，确认下载到本机？")) return;
      const a = document.createElement("a");
      a.download = "CueSky-" + new Date(row?.at ?? Date.now()).toISOString().slice(0, 19).replaceAll(":", "-") + ".json";
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      a.href = url;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      const skipped = !row && (saved.desktop.items.some((v, i) =>
        (!v.url && d.items[i].url) || (!v.lan && d.items[i].lan)) || d.feeds.length !== saved.desktop.feeds.length);
      report(skipped ? "已导出。未包含未勾选的私有地址、含凭据或无效的地址。" : "已生成用户备份，请妥善保管。");
    });
  }
  function inspect(file, row) {
    preview(null);
    run(async () => {
      if (file && file.size > userLimit) return report("请选择 160 MB 以内的 JSON 备份。");
      const data = readUserBackup(file ? await file.text() : await versionFile(row.key));
      preview({ data, version: d.version, name: row?.name });
    });
  }
  function select(event) {
    const selected = event.target.files[0];
    event.target.value = "";
    if (selected) inspect(selected);
  }
  function restore() {
    if (candidate.version !== d.version) {
      preview(null);
      return report("桌面已更改，请重新选择备份。");
    }
    run(async () => {
      await checkpoint("恢复前自动保存");
      const next = await restoreUserBackup(candidate.data, d);
      if (!await patch(next, false)) return report("未能恢复，请重新核对当前版本。");
      preview(null);
      report(missingScene(candidate.data.scene) ? "桌面已恢复。该壁纸未安装，保留当前壁纸。" : "桌面已恢复。");
    });
  }

  return (
    <>
      <p>{desktopStatus(d)}</p>
      <h3>本机版本</h3>
      <div className="settingsGroup">
        <form
          className="prefRow"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) run(() => checkpoint(name.trim()));
          }}
        >
          <input
            aria-label="版本名称"
            placeholder="版本名称"
            maxLength={48}
            value={name}
            onChange={(e) => rename(e.target.value)}
          />
          <button className="pill" disabled={disabled || !name.trim()}>
            保存版本
          </button>
        </form>
        {list.map((row) => (
          <div className="prefRow backupEntry" key={row.key}>
            <div style={{ overflowWrap: "anywhere", flex: 1 }}>
              {row.name}
              <small>{new Date(row.at).toLocaleString()}</small>
            </div>
            <button
              className="pill"
              disabled={disabled}
              onClick={() => inspect(null, row)}
            >
              预览
            </button>
            <button className="pill" disabled={disabled} onClick={() => download(row)}>下载</button>
            <button
              className="pill backupDelete"
              disabled={disabled}
              onClick={() => erase(row)}
            >
              删除
            </button>
          </div>
        ))}
      </div>
      <small>保留最近 10 版，含本机内网地址与支持的个人媒体。恢复前自动保存。清除网站数据会删除这些版本，请另行下载。</small>
      <h3>独立用户备份</h3>
      <div className="settingsGroup">
        <label className="prefRow">包含内网及其他非公开网址<input type="checkbox" checked={routes} disabled={disabled} onChange={e=>setRoutes(e.target.checked)} /></label>
        <label className="prefRow">包含本机壁纸、相册和音乐<input type="checkbox" checked={personal} disabled={disabled} onChange={e=>setPersonal(e.target.checked)} /></label>
      </div>
      <div className="settingsGroup">
        <div className="prefRow">
          <div>
            导出备份<small>{summary(d)}</small>
          </div>
          <button className="pill" onClick={() => download()} disabled={disabled}>
            <Download size={15} /> 导出 JSON
          </button>
        </div>
        <div className="prefRow">
          <div>
            从备份恢复<small>选择文件后可先核对内容</small>
          </div>
          <input
            ref={file}
            hidden
            type="file"
            accept=".json,application/json"
            onChange={select}
            aria-label="桌面备份文件"
          />
          <button
            className="pill"
            onClick={() => file.current.click()}
            disabled={disabled}
          >
            <Upload size={15} /> 从本地恢复
          </button>
        </div>
      </div>
      {candidate && (
        <div className="settingsGroup">
          <div className="prefRow">
            <div>
              {candidate.name || "导入桌面"} · 将替换当前配置
              <small>当前 · {summary(d)}</small>
              <small>
                将恢复 · {candidate.data.desktop.groups.join("、")} ·{" "}
                {candidate.data.desktop.engine}
              </small>
              <small>{summary(candidate.data.desktop)}</small>
              <small>{Object.keys(candidate.data.icons).length} 个上传图标 · {Object.keys(candidate.data.media).length ? "含个人媒体设置" : "不含个人媒体"}</small>
              <small>{missingScene(candidate.data.scene) ? "选装壁纸未安装，将保留当前壁纸" : candidate.data.scene === null ? (candidate.data.media.wall ? "恢复本机图片" : "保留当前壁纸") : candidate.data.scene ? "恢复已安装壁纸选择" : "恢复内置壁纸"}</small>
              {d._sync && <small>恢复后，可同步的内容将写入当前账号。</small>}
              {candidate.data.desktop.feeds.length > 0 && (
                <small style={{ overflowWrap: "anywhere" }}>
                  订阅来源　
                  {[
                    ...new Set(
                      candidate.data.desktop.feeds.map((f) => new URL(f.url).hostname),
                    ),
                  ].join("、")}
                </small>
              )}
            </div>
          </div>
          <div className="prefRow">
            <button
              className="pill"
              onClick={() => preview(null)}
              disabled={disabled}
            >
              取消
            </button>
            <button className="primary" onClick={restore} disabled={disabled}>
              确认恢复
            </button>
          </div>
        </div>
      )}
      {status && <p role="status">{status}</p>}
      <small>
        默认包含布局、公开网址、订阅、待办、笔记、图标与壁纸选择。不含程序、壁纸包、登录凭据、设备连接及嵌入代码。文件未加密，最大 160 MB，请妥善保管。
      </small>
    </>
  );
}
