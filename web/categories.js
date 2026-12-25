import { groups } from "./lib.js";

// The two dynamic views keep stable filter and layout keys. A user label
// changes only their presentation. Custom categories use their stored names.
export function categoryLabel(d, key) {
  return (groups.includes(key) && d.groupLabels?.[key]) || key;
}

export function matchesItem(item, needle) {
  return [item.name, item.group, item.url, item.lan, item.folderName].some(
    (field) => field?.toLowerCase().includes(needle),
  );
}

// Remove a single bookmark by identity, not URL or its position in a search.
// A folder is a layout key in its own right until its last member goes away.
export function removeBookmark(d, id) {
  const item = d.items.find((row) => row.id === id);
  if (!item || d.locks?.[id] || (item.folder && d.locks?.[item.folder])) return null;
  const items = d.items.filter((row) => row.id !== id);
  const removed = [id];
  if (item.folder && !items.some((row) => row.folder === item.folder))
    removed.push(item.folder);
  const clean = (entries) => {
    const copy = { ...entries };
    for (const key of removed) delete copy[key];
    return copy;
  };
  const changes = { items };
  if (d.locks) changes.locks = clean(d.locks);
  if (d.grids) changes.grids = Object.fromEntries(
    Object.entries(d.grids).map(([name, grid]) => [
      name, grid?.cells ? { ...grid, cells: clean(grid.cells) } : grid,
    ]),
  );
  return changes;
}

function gridsAfter(grids, previous, name) {
  if (!grids) return {};
  const next = { ...grids };
  for (const device of ["desk", "tablet", "phone"]) {
    const from = device + "-" + previous;
    const to = device + "-" + name;
    // Old versions left empty-category grids around after deletion.
    if (name !== undefined) delete next[to];
    if (previous !== undefined) {
      if (name !== undefined && grids[from]) next[to] = grids[from];
      delete next[from];
    }
  }
  return { grids: next };
}

const comparable = (text) => text.normalize("NFKC").toLowerCase();

export function categoryChange(d, previous, input) {
  const name = input.trim();
  const all = [...groups, ...d.groups];
  if (!name.replace(/\p{Cf}/gu, "").trim()) return { error: "请输入分类名称" };
  if (previous !== undefined && !all.includes(previous))
    return { error: "分类已变更，请重新选择" };
  if (name === categoryLabel(d, previous)) return { unchanged: true };
  if (
    all.some(
      (key) =>
        key !== previous &&
        [key, categoryLabel(d, key)].some(
          (label) => comparable(label) === comparable(name),
        ),
    )
  )
    return { error: "此分类名称已使用，请换一个名称" };

  if (groups.includes(previous)) {
    const groupLabels = { ...d.groupLabels, [previous]: name };
    if (name === previous) delete groupLabels[previous];
    return { name, changes: { groupLabels } };
  }
  const layout = gridsAfter(d.grids, previous, name);
  if (previous === undefined)
    return { name, changes: { groups: [...d.groups, name], ...layout } };

  // Keep the original icon through successive renames, even after reloading.
  const source = Object.hasOwn(d.groupIcons || {}, previous)
    ? d.groupIcons[previous]
    : previous;
  const groupIcons = { ...d.groupIcons, [name]: source };
  delete groupIcons[previous];
  const groupStyles={...d.groupStyles};
  if(Object.hasOwn(groupStyles,previous)){
    groupStyles[name]=groupStyles[previous];
    delete groupStyles[previous];
  }
  const changed = (item) =>
    item.group === previous ? { ...item, group: name } : item;
  return {
    name,
    changes: {
      ...layout,
      groupIcons, groupStyles,
      groups: d.groups.map((key) => (key === previous ? name : key)),
      items: d.items.map(changed),
      widgets: d.widgets.map(changed),
    },
  };
}

export function removeEmptyCategory(d, key) {
  if (
    groups.includes(key) ||
    !d.groups.includes(key) ||
    d.groups.length < 2 ||
    d.items.some((i) => i.group === key) ||
    d.widgets.some((w) => w.group === key)
  )
    return null;
  const groupIcons = { ...d.groupIcons };
  delete groupIcons[key];
  const groupStyles={...d.groupStyles};
  delete groupStyles[key];
  return {
    groups: d.groups.filter((g) => g !== key),
    groupIcons, groupStyles,
    ...gridsAfter(d.grids, key),
  };
}

// Keep imported markup inert. Read text and HTTP(S) destinations only.
// CueSky uses flat categories, so display the full ancestor path as a category.
export function importPlan(html, d, uid) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const seen = new Set(d.items.map((i) => i.url)),
    names = new Set(d.groups),
    counts = new Map(),
    items = [];
  let duplicates = 0,
    skipped = 0;
  for (const a of template.content.querySelectorAll("a[href]")) {
    let target;
    try {
      target = new URL(a.getAttribute("href"));
    } catch {
      skipped++;
      continue;
    }
    if (
      !["http:", "https:"].includes(target.protocol) ||
      target.username ||
      target.password ||
      target.href.length > 2048
    ) {
      skipped++;
      continue;
    }
    const url = target.href;
    if (seen.has(url) || seen.has(a.getAttribute("href"))) {
      duplicates++;
      continue;
    }
    const path = [];
    for (
      let level = a.closest("dl");
      level;
      level = level.parentElement?.closest("dl")
    ) {
      const heading = level.previousElementSibling?.matches("h3")
        ? level.previousElementSibling
        : level.parentElement?.matches("dt")
          ? level.parentElement.querySelector(":scope > h3")
          : null;
      const name = heading?.textContent.trim();
      if (name) path.unshift(name.replaceAll(" / ", " ／ "));
    }
    let group = path.join(" / ") || d.groups[0];
    if (
      groups.includes(group) ||
      group in Object.prototype ||
      group === "prototype"
    )
      group = "书签 / " + group;
    if (group.length > 200 || /^(blob|cuesky-local):/i.test(group))
      throw Error("目录名无效或过长，请调整目录名称");
    names.add(group);
    if (names.size > 100 || items.length + d.items.length >= 1500)
      throw Error("请分批整理，最多 100 个分类、1500 个收藏");
    seen.add(url);
    counts.set(group, (counts.get(group) || 0) + 1);
    items.push({
      url,
      group,
      id: uid(),
      name: (a.textContent.trim() || target.hostname).slice(0, 200),
    });
  }
  return {
    items,
    groups: [...names],
    counts: [...counts],
    duplicates,
    skipped,
  };
}
