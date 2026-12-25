// SPDX-License-Identifier: MPL-2.0
import React, { useEffect, useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { userLimit } from "./desktopBackup";
import { listVersions, saveVersion, deleteVersion, versionFile, exportUserBackup,
  readUserBackup, restoreUserBackup, missingScene, cleanVersion, restoreRoster } from "../preview/full/runtime.js";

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
    catch { report("操作未完成，请检查账号、备份文件或存储空间。"); }
    finally { wait(false); }
  }
  async function checkpoint(label) {
    const json = await exportUserBackup(d);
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
      const json = row ? cleanVersion(await versionFile(row.key)) : await exportUserBackup(d);
      const a = document.createElement("a");
      a.download = "CueSky-" + new Date(row?.at ?? Date.now()).toISOString().slice(0, 19).replaceAll(":", "-") + ".json";
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      a.href = url;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      report("已导出备份");
    });
  }
  function inspect(file, row) {
    preview(null);
    run(async () => {
      if (file && file.size > userLimit) return report("请选择 160 MB 以内的 JSON 备份。");
      const data = readUserBackup(file ? await file.text() : await versionFile(row.key));
      if (data.members?.length && (!d.ownerDesktop || d.profileId)) return report("请使用主管理员恢复子账号备份。");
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
      let message = missingScene(candidate.data.scene) ? "桌面已恢复，保留当前壁纸。" : "桌面已恢复。";
      if (candidate.data.members?.length) {
        try {
          const { added, kept } = await restoreRoster(candidate.data.members);
          if (added) message += `新增 ${added} 个子账号，请设置密码。`;
          if (kept) message += `保留 ${kept} 个同名账号。`;
        } catch { message += "子账号恢复未确认，请核对后重试。"; }
      }
      report(message);
    });
  }

  return (
    <>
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
      <h3>备份文件</h3>
      <div className="settingsGroup">
        <div className="prefRow">
          <div>
            {summary(d)}
          </div>
          <button className="pill" onClick={() => download()} disabled={disabled}>
            <Download size={15} /> 导出备份
          </button>
        </div>
        <div className="prefRow">
          <div>
            本地备份文件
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
              <small>{summary(candidate.data.desktop)} · {Object.keys(candidate.data.icons).length} 个图标</small>
              {!!candidate.data.members?.length && <small>{candidate.data.members.length} 个子账号：保留同名账号，新增账号需重设密码。</small>}
              {!!Object.keys(candidate.data.media).length && <small>旧备份含个人媒体，恢复将替换对应内容。</small>}
              {d._sync && <small>恢复后自动同步到当前账号。</small>}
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
    </>
  );
}
