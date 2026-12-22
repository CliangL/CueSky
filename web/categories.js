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
  const changed = (item) =>
    item.group === previous ? { ...item, group: name } : item;
  return {
    name,
    changes: {
      ...layout,
      groupIcons,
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
  return {
    groups: d.groups.filter((g) => g !== key),
    groupIcons,
    ...gridsAfter(d.grids, key),
  };
}
