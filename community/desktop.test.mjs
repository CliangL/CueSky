import test from "node:test";
import assert from "node:assert/strict";
import {
  kinds,
  canAddWidget,
  defaultSize,
  cardSpan,
  widgetRegistry,
} from "../web/layout.js";
test("card catalogue retains valid sizes, repeat policy and labels", () => {
  assert.equal(kinds.length, 15);
  for (const kind of kinds) {
    const meta = widgetRegistry[kind];
    assert(meta.description && meta.icon && meta.tint);
    assert.equal(canAddWidget(kind, [{ kind }]), kind !== "音乐");
    assert(cardSpan(kind, defaultSize(kind)).w > 0);
  }
  assert.equal(canAddWidget("unknown", []), false);
});
import { layoutSnapshot, applyLayout } from "../web/layout.js";
test("layout undo never rolls back card contents", () => {
  const snap = layoutSnapshot({
    items: [{ id: 1 }],
    grids: { a: 1 },
    widgets: [{ text: "old" }],
  });
  const live = {
    items: [{ id: 1, name: "new", folder: "f" }],
    widgets: [{ text: "new" }],
    grids: {},
  };
  const after = applyLayout(live, snap);
  assert.equal(after.items[0].folder, undefined);
  assert.equal(after.widgets[0].text, "new");
  assert.equal(after.items[0].name, "new");
  assert.equal(after.grids.a, 1);
});
import { customSearch, searchProviders } from "../web/desktopBackup.js";
test("custom engines require one placeholder outside the origin", () => {
  const rows = [{ name: "Docs", template: "https://example.com/find?q={q}" }];
  assert.equal(
    customSearch(rows, "Docs", "a & b"),
    "https://example.com/find?q=a%20%26%20b",
  );
  for (const template of [
    "javascript:void(0)",
    "https:" + "//{q}.example.com/",
    "https://example.com/{q}/{q}",
  ])
    assert.throws(() => searchProviders([{ name: "Docs", template }]));
  assert.throws(() => searchProviders([...rows, ...rows]));
});
import { dimensions, makeLayout } from "../web/layout.js";
test("category aesthetics scoped to the active desktop grid", () => {
  const original = dimensions(1440, true);
  const custom = dimensions(1440, true, { columns: 2, icon: 50, gap: 8 });
  assert.equal(custom.gap, 8);
  assert.equal(custom.cols, original.cols - 2);
  assert.deepEqual(dimensions(1440, true), original);
});

import {
  portable,
  mergeProfile,
  validateProfile,
} from "../web/desktopBackup.js";
test("account documents retain layout but omit local routes and reject concurrent overwrites", () => {
  const state = {
    engine: "Google",
    groups: ["A"],
    feeds: [],
    items: [
      {
        id: "a",
        name: "Test",
        group: "A",
        url: "https://example.com/",
        lan: "http://localhost/",
      },
    ],
    config: {
      city: "上海",
      opacity: 80,
      mobileScene: "alpine",
      wall: "/api/files/" + "a".repeat(64) + ".png",
    },
    widgets: [
      { id: "n", kind: "备忘录", text: "1" },
      { id: "p", kind: "照片", images: ["local"] },
    ],
    grids: { "desk-A": { cols: 6, cells: { n: { x: 0, y: 1, w: 2, h: 2 } } } },
  };
  const base = portable(state),
    left = structuredClone(base),
    right = structuredClone(base);
  assert.equal(base.scene, state.config.wall);
  assert.equal(validateProfile(base).desktop.config.mobileScene, "alpine");
  const phone = structuredClone(base);
  phone.desktop.config.mobileScene = state.config.wall;
  assert.equal(validateProfile(phone).desktop.config.mobileScene, state.config.wall);
  phone.desktop.config.mobileScene = "https://example.com/";
  assert.throws(() => validateProfile(phone));
  assert.equal(base.desktop.items[0].lan, undefined);
  assert.equal(base.desktop.widgets[1].images, undefined);
  left.desktop.grids["desk-A"].cells.n.x = 2;
  right.desktop.widgets[0].text = "2";
  const merged = mergeProfile(base, left, right);
  assert.equal(merged.desktop.grids["desk-A"].cells.n.x, 2);
  assert.equal(merged.desktop.widgets[0].text, "2");
  right.desktop.grids["desk-A"].cells.n.x = 1;
  assert.throws(() => mergeProfile(base, left, right));
  right.desktop.items[0].lan = "http://localhost/";
  assert.throws(() => validateProfile(right));
});
import { accessUrls, useLocalRoute } from "../web/lanTarget.js";
test("per-service network choice defaults to WAN on unknown reachability", () => {
  const item = { lan: new URL("http:" + "//service.local/").href };
  assert.equal(useLocalRoute(item, "wan", true, true), false);
  assert.equal(useLocalRoute(item, "auto", true, false), false);
  assert.equal(useLocalRoute(item, "auto", false, true), true);
  assert.equal(useLocalRoute(item, "lan", false, false), true);
  assert.equal(useLocalRoute({}, "lan", true, true), false);
});
import { activeScene } from "../web/layout.js";
test("scene schedule skips missing artwork, crosses midnight and respects manual choice", () => {
  const w = { wall: "W", wallSky: { path: "W" } },
    c = {
      city: "杭州",
      autoScenes: true,
      sceneRules: [{ mode: "下雨", start: 21, end: 5, wall: w.wall }],
    };
  assert.equal(activeScene(c, [], { mode: "下雨" }, 23), c);
  for (const h of [23, 0, 4])
    assert.equal(activeScene(c, [w], { mode: "下雨" }, h).wall, w.wall);
  assert.equal(activeScene(c, [w], { mode: "下雨" }, 5), c);
  assert.equal(activeScene(c, [w], { mode: "下雨", stale: true }, 22), c);
  assert.equal(
    activeScene({ ...c, autoScenes: false }, [w], { mode: "下雨" }, 22).wall,
    undefined,
  );
});

test("phone grid keeps rail, targets, order and saved slots across folding", () => {
  const icons = Array.from({ length: 36 }, (_, i) => ({ id: "a" + i }));
  const layout = (width, saved) =>
    makeLayout(width, icons, [], saved, {}, { mobile: true, centered: false });
  const { cols, cells } = layout(358);
  assert.equal(cols, 4);
  const saved = { cols, cells };
  const before = structuredClone(saved);
  for (const width of [246, 288, 343, 358, 394, 568, 696, 810, 972, 1160]) {
    const grid = layout(width, saved);
    assert.ok(grid.inset > grid.rail && grid.cell >= 60);
    assert.ok(grid.sz >= 40 && grid.sz <= 60);
    assert.ok(Math.abs(grid.inset + grid.pitch * grid.cols - grid.gap - width) < 0.1);
    for (const [i, { id }] of icons.entries()) {
      const { x, y } = grid.cells[id];
      assert.equal(y * grid.cols + x, i);
    }
  }
  assert.deepEqual(saved, before);
  assert.deepEqual(layout(358, saved).cells, before.cells);
});

import { readFile } from "node:fs/promises";
test("the control mask leaves the daily quote as plain text over the scene", async () => {
  const code = await readFile(new URL("../web/homeBackground.js", import.meta.url), "utf8");
  const watch = code.match(/const watch\s*=\s*([\s\S]*?);/);
  assert.ok(watch, "the control mask selector should be found in homeBackground.js");
  assert.doesNotMatch(watch[1], /dailyQuote|quoteText/);
});


test("settings keep the NAS prefix and port on local and public links", () => {
  const base = "/app/com-cliang-cuesky";
  const hosts = [[192,168,1,2], [172,31,0,4], [100,64,0,5]].map(octets => octets.join("."));
  for (const host of [...hosts, "nas.home.arpa", "[fd01::b]"]) {
    const origin = new URL("https://example.com:8754");
    origin.hostname = host;
    assert.deepEqual(accessUrls(origin, base), { lan: origin.origin + base + "/", public: null });
    assert.deepEqual(accessUrls("https://example.com", base, {lanUrl:origin.href}), {
      public: "https://example.com" + base + "/", lan: origin.origin + base + "/",
    });
  }
});

test("settings do not advertise localhost or unsafe deployment links", () => {
  for (const value of ["http://127.0.0.1:8080", "http://localhost:8999"]) {
    for (const publicUrl of ["javascript:alert(1)", "https://name@invalid.example", "https://example.com/?q=a", "http://localhost"]) {
      assert.deepEqual(accessUrls(value, "", {publicUrl}), {lan:null, public:null});
    }
  }
  const publicUrl = "https://example.com/sky/";
  assert.deepEqual(accessUrls("http://localhost:8899", "", {publicUrl}), {lan:null,public:publicUrl});
});

import { removeBookmark } from "../web/categories.js";

test("bookmark removal preserves siblings, respects locks and cleans all layouts", () => {
  const link = { id: "a", folder: "pair", url: "https://example.com/" };
  const data = {
    items: [link, { ...link, id: "b" }], locks: { a: false, w: true },
    grids: {
      "phone-全部": { cells: { a: {}, pair: {}, w: {} } },
      "desk-工具": { cells: { b: {}, pair: {} } },
    },
  };
  for (const id of ["a", "pair"])
    assert.equal(removeBookmark({ ...data, locks: { [id]: true } }, "a"), null);
  assert.equal(removeBookmark(data, "missing"), null);
  const first = removeBookmark(data, "a");
  assert.deepEqual(first.items, [data.items[1]]);
  assert.deepEqual(first.locks, { w: true });
  assert.deepEqual(first.grids["phone-全部"].cells, { pair: {}, w: {} });
  const last = removeBookmark(first, "b");
  assert.deepEqual(last.grids["phone-全部"].cells, { w: {} });
  assert.deepEqual(last.grids["desk-工具"].cells, {});
  assert.equal(data.items.length, 2);
  assert.deepEqual(data.grids["phone-全部"].cells.a, {});
});
