// SPDX-License-Identifier: MPL-2.0
import React, { useEffect, useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { useConfirmation } from "./DesktopControls.jsx";
import { desktopStatus, userLimit } from "./desktopBackup";
import { listVersions, saveVersion, deleteVersion, versionFile, exportUserBackup,
  readUserBackup, restoreUserBackup, missingScene, cleanVersion } from "../preview/full/runtime.js";

function summary(d) {
  return (
    d.items.length +
    " 个收藏 · " +
    d.widgets.length +
    " 个小组件 · " +
    d.feeds.length +
    " 个订阅" +
    (d.deviceLinks ? " · " + Object.keys(d.deviceLinks).length + " 个设备地址" : "")
  );
}

export default function DesktopBackup({ d, patch, busy }) {
  const file = useRef(null);
  const warning = useRef(null);
  const [ask, confirmation] = useConfirmation();
  const [selected, selectVersion] = useState(null);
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
    ask(`删除版本「${row.name}」？`, () => run(async () => {
      show(await deleteVersion(row.key));
      preview(null);
      report("已删除版本");
    }));
  }
  function requestDownload(row = null) {
    selectVersion(row);
    warning.current.showModal();
  }
  function download() {
    warning.current.close();
    const row = selected;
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
      const message = missingScene(candidate.data.scene) ? "桌面已恢复，保留当前壁纸。" : "桌面已恢复。";
      report(message);
    });
  }

  return (
    <>
      {confirmation}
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
            <button className="pill" disabled={disabled} onClick={() => requestDownload(row)}>下载</button>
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
            {d.ownerDesktop && <small>{desktopStatus(d)}</small>}
          </div>
          <button className="pill" onClick={() => requestDownload()} disabled={disabled}>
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
      <dialog
        className="wcConfirm"
        ref={warning}
        aria-labelledby="backup-question"
        aria-describedby="backup-warning"
        onKeyDown={(event) => event.stopPropagation()}
      >
        <strong id="backup-question">{selected ? "下载本机版本？" : "导出当前桌面？"}</strong>
        <p id="backup-warning">备份文件为明文 JSON，可能包含内网地址和敏感链接，请妥善保管。</p>
        <div>
          <button type="button" className="pill" onClick={() => warning.current.close()}>取消</button>
          <button type="button" className="primary" disabled={disabled} onClick={download}>确认下载</button>
        </div>
      </dialog>
      {candidate && (
        <div className="settingsGroup">
          <div className="prefRow">
            <div>
              {candidate.name || "导入桌面"} · 将替换当前配置
              <small>{summary(candidate.data.desktop)} · {Object.keys(candidate.data.icons).length} 个图标</small>
              <small>{d._sync ? "恢复后将同步到登录同一服务的设备。" : "仅恢复到本机。"}</small>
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
