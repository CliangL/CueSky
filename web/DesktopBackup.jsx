// SPDX-License-Identifier: MPL-2.0
import React, { useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import {
  backupLimit,
  exportDesktop,
  parseDesktop,
  restoreDesktop,
} from "./desktopBackup";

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

  const shelf = "cuesky.versions.v1." + (d.profileId || (d.ownerDesktop ? "owner" : "local"));
  const [name, rename] = useState("");
  function versions() {
    const rows = JSON.parse(localStorage.getItem(shelf) || "[]");
    if (!Array.isArray(rows)) throw Error();
    return rows;
  }
  const [list, show] = useState(() => {
    try {
      return versions();
    } catch {
      return [];
    }
  });
  function write(rows) {
    localStorage.setItem(shelf, JSON.stringify(rows));
    show(rows);
  }
  function checkpoint(label) {
    try {
      const json = exportDesktop(d);
      parseDesktop(json);
      write(
        [{ name: label, at: Date.now(), json }, ...versions()].slice(0, 10),
      );
      rename("");
      report("已保存版本");
      return true;
    } catch {
      report("保存失败，请检查浏览器存储空间或先导出备份。");
      return false;
    }
  }
  function erase(row) {
    if (!confirm("删除版本「" + row.name + "」？")) return;
    try {
      write(versions().filter((x) => x.at !== row.at));
      preview(null);
      report("已删除版本");
    } catch {
      report("删除失败");
    }
  }
  function download(row) {
    try {
      const json = row ? row.json : exportDesktop(d);
      const saved = parseDesktop(json);
      const a = document.createElement("a");
      a.download = "CueSky-" + new Date(row?.at ?? Date.now()).toISOString().slice(0, 19).replaceAll(":", "-") + ".json";
      const url = URL.createObjectURL(
        new Blob([json], { type: "application/json" }),
      );
      a.href = url;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      if (row) return report("备份已下载");
      const skipped =
        saved.items.filter(
          (v, i) => (!v.url && d.items[i].url) || (!v.lan && d.items[i].lan),
        ).length +
        d.feeds.length -
        saved.feeds.length;
      report(
        skipped
          ? "已跳过 " + skipped + " 项含凭据或无效的地址。"
          : "已生成桌面备份。",
      );
    } catch {
      report("无法生成备份，请检查桌面内容和文件大小。");
    }
  }

  async function select(event) {
    const selected = event.target.files[0];
    if (!selected) return;
    event.target.value = "";
    wait(true);
    report("");
    preview(null);
    try {
      if (selected.size > backupLimit)
        return report("请选择 2 MB 以内的 JSON 备份。");
      const data = parseDesktop(await selected.text());
      preview({ data, version: d.version });
    } catch {
      report("无法读取这个备份，请检查文件格式和内容。");
    } finally {
      wait(false);
    }
  }

  async function restore() {
    if (candidate.version !== d.version) {
      preview(null);
      return report("桌面已更改，请重新选择备份。");
    }
    if (!checkpoint("恢复前自动保存")) return;
    if (await patch(restoreDesktop(candidate.data, d), false)) {
      preview(null);
      report("桌面已恢复。");
    } else report("未能恢复桌面，请稍后重试。");
  }

  return (
    <>
      <h3>本机版本</h3>
      <div className="settingsGroup">
        <form
          className="prefRow"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) checkpoint(name.trim());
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
          <div className="prefRow backupEntry" key={row.at}>
            <div style={{ overflowWrap: "anywhere", flex: 1 }}>
              {row.name}
              <small>{new Date(row.at).toLocaleString()}</small>
            </div>
            <button
              className="pill"
              disabled={disabled}
              onClick={() => {
                try {
                  preview({
                    data: parseDesktop(row.json),
                    version: d.version,
                    name: row.name,
                  });
                  report("");
                } catch {
                  report("无法读取版本");
                }
              }}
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
      <small>保留最近 10 个版本。恢复前自动保存当前配置。</small>
      <h3>本浏览器的桌面</h3>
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
                将恢复 · {candidate.data.groups.join("、")} ·{" "}
                {candidate.data.engine}
              </small>
              <small>{summary(candidate.data)}</small>
              {candidate.data.feeds.length > 0 && (
                <small style={{ overflowWrap: "anywhere" }}>
                  订阅来源　
                  {[
                    ...new Set(
                      candidate.data.feeds.map((f) => new URL(f.url).hostname),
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
        备份包含网址、待办和备忘录，请妥善保管。密码、设备连接、媒体和嵌入内容留在本机。恢复时保留已安装的壁纸。
      </small>
    </>
  );
}
