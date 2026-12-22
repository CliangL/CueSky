// SPDX-License-Identifier: MPL-2.0
import { kinds } from "./layout.js";

export const backupLimit = 2 * 1024 ** 2;
const format = "CueSky.desktop.v1";
const fixedGroups = ["常用", "全部"];

function check(ok) {
  if (!ok) throw Error("备份格式不符或包含不安全的内容");
}
function record(value) {
  check(value && Object.getPrototypeOf(value) === Object.prototype);
  return Object.entries(value);
}
const string =
  (max = 200) =>
  (value) => {
    check(
      typeof value === "string" && value.length <= max &&
        !value.includes("\0") && !/^(?:cuesky-local|blob):/i.test(value),
    );
    return value;
  };
const label = (value) => {
  check(
    string()(value).trim() &&
      !(value in Object.prototype) &&
      value !== "prototype",
  );
  return value;
};
const id = (value) => {
  check(/^[a-zA-Z0-9_-]{1,96}$/.test(label(value)));
  return value;
};
const choice =
  (...choices) =>
  (value) => {
    check(choices.includes(value));
    return value;
  };
const bool = choice(true, false);
const number =
  (min, max, decimal = false) =>
  (value) => {
    check(
      (decimal ? Number.isFinite(value) : Number.isInteger(value)) &&
        value >= min &&
        value <= max,
    );
    return value;
  };
const array = (limit, rule) => (values) => {
  check(Array.isArray(values) && values.length <= limit);
  return values.map(rule);
};
const unique = (values) => {
  check(new Set(values).size === values.length);
  return values;
};
const place = {
  city: string(),
  region: string(),
  lat: number(-90, 90, true),
  lon: number(-180, 180, true),
};
const glass = {
  enabled: bool,
  transparency: number(0, 100),
  frost: number(0, 24, true),
  tone: choice("white", "color"),
};
const rect = {
  x: number(0, 11),
  y: number(0, 1000),
  w: number(1, 8),
  h: number(1, 8),
};

function link(value, rss = false) {
  if (!rss && value === "") return value;
  check(
    /^https?:\/\//i.test(string(2048)(value)) && !/[\s\\\x00-\x1f]/.test(value),
  );
  const url = new URL(value);
  check(!url.username && !url.password);
  // Never transfer signed links, login callbacks or feeds with credentials.
  for (const params of [
    url.searchParams,
    new URLSearchParams(url.hash.slice(1)),
  ])
    for (const key of params.keys())
      check(
        !/(?:token|password|passcode|auth|secret|key|signature|session|cookie|^sid$|^code$)/i.test(
          key,
        ),
      );
  if (rss)
    check(
      url.protocol === "https:" &&
        !url.port &&
        !url.hash &&
        /^[a-z0-9.-]+\.[a-z][a-z0-9-]*$/.test(url.hostname) &&
        !/\.(localhost|local|lan|internal|home|arpa|onion)$/.test(url.hostname),
    );
  return value;
}

// One allowlist for both directions. Ignore nonportable fields on export,
// reject them on import. No uploaded files, embedded pages or HTML are loaded.
function project(data, importing) {
  function fields(value, rules, required = []) {
    const result = {};
    for (const [key, item] of record(value)) {
      if (!Object.hasOwn(rules, key)) {
        check(!importing);
        continue;
      }
      if (item != null || importing) result[key] = rules[key](item);
    }
    for (const key of required) check(Object.hasOwn(result, key));
    return result;
  }
  const dictionary = (allowed, rule) => (value) =>
    Object.fromEntries(
      record(value)
        .filter(([key]) => {
          const valid = allowed.has(key);
          check(!importing || valid);
          return valid;
        })
        .map(([key, entry]) => [key, rule(entry)]),
    );

  const groups = array(100, label)(data.groups);
  check(groups.length > 0);
  const categories = new Set(unique([...groups, ...fixedGroups]));
  const ids = new Set();
  const folders = new Set();
  const key = (value) => {
    check(!ids.has(id(value)));
    ids.add(value);
    return value;
  };
  const bookmark = (value) => {
    try {
      return link(value);
    } catch {
      check(!importing);
      return "";
    }
  };
  function item(value) {
    const result = fields(
      value,
      {
        id: key,
        name: string(),
        group: choice(...groups),
        pin: bool,
        url: bookmark,
        lan: bookmark,
        folder: id,
        folderName: string(),
        originalIcon: bool,
        serviceIcon: string(64),
        icon: (path) => {
          check(/^\/starter-icons\/[a-f0-9]{64}\.webp$/.test(string()(path)));
          return path;
        },
      },
      ["id", "name", "url", "group"],
    );
    if (result.folder) folders.add(result.folder);
    return result;
  }
  function widget(value) {
    const rules = {
      id: key,
      kind: choice(...kinds),
      size: choice("s", "m", "l"),
      title: string(),
    };
    switch (value.kind) {
      case "书签夹":
        rules.group = choice("", ...groups);
        break;
      case "天气":
        Object.assign(rules, place);
        break;
      case "备忘录":
        rules.text = string(100000);
        break;
      case "待办":
        rules.todos = array(1000, (t) =>
          fields(t, { text: string(4000), done: bool }, ["text"]),
        );
        break;
      case "正计时":
      case "倒计时":
        rules.target = (v) => {
          check(
            /^\d{4}-\d{2}-\d{2}$/.test(string()(v)) &&
              Number.isFinite(Date.parse(v)),
          );
          return v;
        };
        break;
      case "时钟":
        rules.zone = (v) => {
          new Intl.DateTimeFormat("en", { timeZone: string(64)(v) });
          return v;
        };
        break;
    }
    return fields(value, rules, ["id", "kind"]);
  }
  const items = array(1500, item)(data.items);
  const widgets = array(100, widget)(data.widgets);
  for (const folder of folders) key(folder);
  const gridKeys = new Set(
    ["desk", "tablet", "phone"].flatMap((device) =>
      [...categories].map((name) => device + "-" + name),
    ),
  );
  const result = fields(
    data,
    {
      groups: () => groups,
      items: () => items,
      widgets: () => widgets,
      engine: choice("Google", "Bing", "百度", "站内"),
      groupLabels: dictionary(new Set(fixedGroups), label),
      groupIcons: dictionary(new Set(groups), label),
      feeds: array(20, (feed) =>
        fields(feed, { title: string(), url: (v) => link(v, true) }, [
          "url",
          "title",
        ]),
      ),
      locks: dictionary(ids, bool),
      grids: dictionary(gridKeys, (g) =>
        fields(
          g,
          {
            cols: number(1, 12),
            cells: dictionary(ids, (r) => fields(r, rect, Object.keys(rect))),
          },
          ["cols", "cells"],
        ),
      ),
      config: (c) =>
        fields(c, {
          ...place,
          idleSeconds: choice(0, 10, 15, 30, 60, 120),
          showDailyQuote: bool,
          iconGlass: (v) => fields(v, glass),
          landscape: bool,
          weatherFx: bool,
          opacity: number(0, 100),
          shade: number(0, 90),
          blur: number(0, 30),
          mask: (v) => {
            check(/^#[0-9a-f]{6}$/i.test(string()(v)));
            return v;
          },
        }),
    },
    ["groups", "items", "widgets", "feeds", "config", "engine"],
  );
  unique(result.feeds.map((f) => f.url));
  return {
    groups,
    groupIcons: {},
    groupLabels: {},
    grids: {},
    locks: {},
    ...result,
  };
}

export function exportDesktop(d) {
  const items = d.items.map(({ icon, ...item }) =>
    typeof icon === "string" && icon.startsWith("/starter-icons/")
      ? { ...item, icon }
      : item,
  );
  const feeds = (d.feeds || []).filter((f) => {
    try {
      return !!link(f.url, true);
    } catch {
      return false;
    }
  });
  const desktop = project({ ...d, items, feeds }, false);
  const json = JSON.stringify({ format, desktop });
  if (new Blob([json]).size > backupLimit) throw Error("备份超过 2 MB");
  return json;
}

export function parseDesktop(json) {
  check(
    typeof json === "string" &&
      json.length <= backupLimit &&
      new Blob([json]).size <= backupLimit,
  );
  const file = JSON.parse(json);
  check(record(file).length === 2 && file.format === format);
  return project(file.desktop, true);
}

export function restoreDesktop(desktop, current) {
  // Preserve the current catalogue, local media and per-installation settings.
  // Match by ID only within this browser, never resolve paths from the file.
  const items = desktop.items.map((item) => {
    const prev = current.items.find(
      (i) => i.id === item.id && i.url === item.url,
    );
    return !item.icon && prev?.icon?.startsWith("blob:")
      ? { ...item, icon: prev.icon }
      : item;
  });
  const widgets = desktop.widgets.map((w) => {
    if (!["照片", "内嵌网页", "自定义 HTML"].includes(w.kind)) return w;
    const prev = current.widgets.find(
      (v) => v.id === w.id && v.kind === w.kind,
    );
    return prev ? { ...prev, ...w } : w;
  });
  return {
    ...desktop,
    items,
    widgets,
    config: { ...current.config, ...desktop.config },
  };
}
