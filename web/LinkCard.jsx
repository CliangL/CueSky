import React, { useLayoutEffect, useRef } from "react";
import { ChevronRight, Download, Trash2, Upload, X } from "lucide-react";
import { services, suggestedService } from "./ServiceIcons";
import { ItemIcon } from "./ItemIcon";
import { full, valid } from "./lib";
import { useConfirmation } from "./DesktopControls.jsx";

export default function LinkCard({
  value,
  groups,
  pinnedLabel,
  change,
  changeUrl,
  options,
  getIcon,
  uploadIcon,
  busy,
  save,
  remove,
  close,
}) {
  const url = useRef(null),
    name = useRef(null);
  const recommended = suggestedService({ ...value, url: full(value.url) });
  const [ask, confirmation] = useConfirmation();
  const title = remove ? "编辑网址" : "添加网址";
  useLayoutEffect(() => {
    const opener = document.activeElement;
    const focus = remove && value.url ? name.current : url.current;
    focus.focus({ preventScroll: true });
    focus.select();
    // Allow React to remove inert from the underlying settings first.
    return () => queueMicrotask(() => opener?.focus({ preventScroll: true }));
  }, []);

  function keys(e) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (!busy) close();
    } else if (e.key === "Tab") {
      const controls = Array.from(
        e.currentTarget.querySelectorAll(
          "input:enabled, button:enabled, select:enabled, summary",
        ),
      ).filter((el) => el.getClientRects().length);
      const first = controls[0],
        last = controls.at(-1);
      if (e.target === (e.shiftKey ? first : last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    }
  }

  return (
    <div
      className="scrim settingsScrim linkShade"
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        if (!busy) close();
      }}
    >
      {confirmation}
      <form
        className="panel linkSheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        aria-busy={busy}
        onKeyDown={keys}
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) save();
        }}
      >
        <div className="row linkTitle">
          <ItemIcon item={value} desktop />
          <h2>{title}</h2>
          <button
            type="button"
            aria-label="关闭"
            disabled={busy}
            onClick={close}
          >
            <X size={15} />
          </button>
        </div>
        <div className="linkFields">
          <label>
            网址
            <input
              ref={url}
              required
              inputMode="url"
              spellCheck={false}
              placeholder={remove && !value.url ? "输入你的网址" : "example.com"}
              value={value.url || ""}
              readOnly={busy}
              onChange={(e) => changeUrl(e.target.value)}
            />
          </label>
          <label>
            名称
            <input
              ref={name}
              placeholder="默认使用网站域名"
              value={value.name || ""}
              readOnly={busy}
              onChange={(e) => change({ name: e.target.value })}
            />
          </label>
          <div className="linkGroup">
            <label>
              分组
              <select
                disabled={busy}
                value={value.group}
                onChange={(e) => change({ group: e.target.value })}
              >
                {groups.map((group) => (
                  <option key={group}>{group}</option>
                ))}
              </select>
            </label>
            <label
              className="linkCheck"
              title={"显示在「" + pinnedLabel + "」"}
            >
              <input
                type="checkbox"
                checked={!!value.pin}
                disabled={busy}
                onChange={(e) => change({ pin: e.target.checked })}
              />
              <span>{pinnedLabel}</span>
            </label>
          </div>
        </div>
        <details>
          <summary>
            <ChevronRight size={14} />
            图标与内网地址
          </summary>
          <div className="linkFields">
            <div className="linkIconTools">
              <button
                type="button"
                disabled={busy || !valid(full(value.url))}
                onClick={getIcon}
              >
                <Download size={14} />
                自动获取
              </button>
              <button type="button" disabled={busy} onClick={uploadIcon}>
                <Upload size={14} />
                上传图标
              </button>
              <label className="linkCheck">
                <input
                  type="checkbox"
                  checked={!!value.originalIcon}
                  disabled={busy || !value.icon}
                  onChange={(e) => change({ originalIcon: e.target.checked })}
                />
                保留原图
              </label>
            </div>
            {!!options.length && (
              <div className="iconChoices" aria-label="站点候选图标">
                {options.map((o) => (
                  <button
                    type="button"
                    key={o.path}
                    disabled={busy}
                    aria-pressed={o.path === value.icon}
                    onClick={() =>
                      change({
                        icon: o.path,
                        iconSource: "site",
                        serviceIcon: "",
                        originalIcon: false,
                      })
                    }
                  >
                    <ItemIcon item={{ icon: o.path, originalIcon: true }} />
                    {o.label} {o.size}
                  </button>
                ))}
              </div>
            )}
            <div className="iconHint">
              {value.icon?.startsWith("/starter-icons/")
                ? "填写网址后保留当前图标。"
                : value.iconSource === "upload"
                  ? "正在使用上传图标，选择其他图标才会替换。"
                  : "站点图标从公开网址获取，内网设备可使用本地图标。"}
            </div>
            <div className="iconChoices" aria-label="本地图标库">
              {(recommended
                ? [recommended, ...services.filter((s) => s !== recommended)]
                : services
              ).map((entry) => (
                <button
                  type="button"
                  key={entry[0]}
                  aria-pressed={value.serviceIcon === entry[0]}
                  disabled={busy}
                  onClick={() =>
                    change({
                      icon: "",
                      serviceIcon: entry[0],
                      originalIcon: false,
                      iconSource: "library",
                    })
                  }
                >
                  <ItemIcon item={{ serviceIcon: entry[0] }} />
                  {entry[1]}
                  {recommended === entry ? " · 推荐" : ""}
                </button>
              ))}
            </div>
            <label>
              内网地址
              <input
                placeholder="可选"
                inputMode="url"
                spellCheck={false}
                readOnly={busy}
                value={value.lan || ""}
                onChange={(e) => change({ lan: e.target.value })}
              />
            </label>
          </div>
          {value.original && <small>原分组 · {value.original}</small>}
        </details>
        <div className="linkFooter">
          {remove && (
            <button
              type="button"
              className="removeLink"
              aria-label="删除网址"
              title="删除网址"
              disabled={busy}
              onClick={() => ask("确认删除网址？", remove)}
            >
              <Trash2 size={16} />
            </button>
          )}
          <button type="button" onClick={close} disabled={busy}>
            取消
          </button>
          <button className="saveLink" type="submit" disabled={busy}>
            {busy ? "请稍候…" : remove ? "保存" : "添加到桌面"}
          </button>
        </div>
      </form>
    </div>
  );
}
