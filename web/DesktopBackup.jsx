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

  function download() {
    try {
      const json = exportDesktop(d);
      const a = document.createElement("a");
      a.download = "CueSky-" + new Date().toISOString().slice(0, 10) + ".json";
      const url = URL.createObjectURL(
        new Blob([json], { type: "application/json" }),
      );
      a.href = url;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      const saved = parseDesktop(json);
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
    if (await patch(restoreDesktop(candidate.data, d), false)) {
      preview(null);
      report("桌面已恢复。");
    } else report("未能恢复桌面，请稍后重试。");
  }

  return (
    <>
      <h3>本浏览器的桌面</h3>
      <div className="settingsGroup">
        <div className="prefRow">
          <div>
            导出备份<small>{summary(d)}</small>
          </div>
          <button className="pill" onClick={download} disabled={disabled}>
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
            <Upload size={15} /> 选择文件…
          </button>
        </div>
      </div>
      {candidate && (
        <div className="settingsGroup">
          <div className="prefRow">
            <div>
              将替换当前收藏、布局、小组件、订阅和外观设置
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
