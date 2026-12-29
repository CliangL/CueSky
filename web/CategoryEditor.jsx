import React, { useState } from "react";
import { FolderPlus, Pencil } from "lucide-react";
import { categoryChange, categoryLabel } from "./categories";

export default function CategoryEditor({
  d,
  previous,
  busy,
  edit,
  save,
  cancel,
}) {
  const creating = previous === undefined;
  const [name, setName] = useState(categoryLabel(d, previous) || "");
  const [attempted, setAttempted] = useState(false);
  const result = categoryChange(d, previous, name);
  const invalid = attempted && result.error;
  const Icon = creating ? FolderPlus : Pencil;
  const descriptions = {
    常用: "这里始终显示标为常用的网址。",
    全部: "这里始终显示所有网址。",
  };
  const note = Object.hasOwn(descriptions, previous)
    ? descriptions[previous]
    : creating
      ? "创建后可以直接在这个分类中添加网址。"
      : "网址、书签夹和已保存的布局会一同更新。";
  return (
    <form
      className="categoryEditor"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) event.stopPropagation();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        setAttempted(true);
        if (!busy && result.changes) save(result);
      }}
    >
      <label>
        <Icon size={18} aria-hidden="true" />
        <input
          autoFocus
          aria-label="分类名称"
          placeholder="输入分类名称"
          value={name}
          readOnly={busy}
          aria-invalid={!!invalid}
          aria-describedby="categoryHint"
          onFocus={(e) => e.target.select()}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <p id="categoryHint" role="status" className={invalid ? "warn" : ""}>
        {invalid || (edit ? "点击桌面右上角的「完成」后保存。" : note)}
      </p>
      <div className="row">
        <button type="button" className="pill" disabled={busy} onClick={cancel}>
          取消
        </button>
        <button
          type="submit"
          className="primary"
          disabled={busy || result.unchanged}
        >
          {busy ? "保存中…" : creating ? "创建" : "保存"}
        </button>
      </div>
    </form>
  );
}
