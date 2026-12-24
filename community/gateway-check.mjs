// Keep browser writes in one place. This is a source lint, not an access
// control: the server must enforce origin, session and resource permissions.
import { readdir, readFile } from "node:fs/promises";
import { parseSync } from "vite";

function readOnly(options) {
  if (!options) return true;
  if (options.type !== "ObjectExpression") return false;
  return options.properties.every(p => {
    if (p.type !== "Property" || p.computed || p.kind !== "init") return false;
    const key = p.key.name ?? p.key.value;
    if (key === "method") return p.value.type === "Literal" && /^(GET|HEAD)$/i.test(p.value.value);
    return key !== "body" && key !== "__proto__";
  });
}

export function inspectClient(name, source) {
  const { program, errors } = parseSync(name, source);
  if (errors.length) return [`${name}: 无法解析客户端源码`];
  const issues = new Set();
  function visit(node, parent) {
    if (!node || typeof node.type !== "string") return;
    const report = () => issues.add(`${name}:${source.slice(0, node.start).split("\n").length}: 写请求请使用 postApi`);
    const text = node.type === "Literal" ? node.value : node.type === "TemplateElement" ? node.value.cooked : null;
    if (typeof text === "string" && /^x-cuesky-(action|csrf|origin)$/i.test(text)) report();
    const id = node.type === "Identifier" ? node.name : text;
    const member = parent?.type === "MemberExpression" && parent.property === node;
    if (node.type === "Identifier" || member) {
      if (["XMLHttpRequest", "sendBeacon", "Request", "writeHeaders"].includes(id)) report();
      // Also reject aliases and computed globalThis["fetch"] calls. Accept
      // only direct reads with statically checkable options, never spreads.
      if (id === "fetch") {
        if (parent?.type !== "CallExpression" || parent.callee !== node ||
            parent.arguments.length > 2 || parent.arguments[0]?.type === "SpreadElement" ||
            !readOnly(parent.arguments[1])) report();
      }
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) for (const item of child) visit(item, node);
      else if (child && typeof child === "object") visit(child, node);
    }
  }
  visit(program);
  return [...issues];
}

if (import.meta.main) {
  const names = ["cities.js"];
  for (const dir of ["web", "preview", "sky"]) {
    for (const entry of await readdir(dir, { recursive: true })) {
      const name = dir + "/" + entry.replaceAll("\\", "/");
      if (/\.[cm]?[jt]sx?$/.test(name) && name !== "web/appPath.js" &&
          name !== "preview/full/weather-edge.js") names.push(name);
    }
  }
  for (const name of names) {
    for (const issue of inspectClient(name, await readFile(name, "utf8"))) {
      console.error(issue);
      process.exitCode = 1;
    }
  }
  if (!process.exitCode) console.log(`Gateway: ${names.length} client modules checked`);
}
