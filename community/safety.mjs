// Offline release boundary. Keep the approved binary inventory independent
// from the exporter's copy list. Never auto-approve a new export or emit
// matched content. Requires a clean standalone staging directory.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { publicKey, sha } from "./gallery/store.mjs";

// SHA256 of the sorted paths under web (except sample), sky, preview, cities,
// separated by LF. Update only after reviewing a changed public module list.
const clientList =
  "dbd6b24b20ed1a13d4172413ef7f74d6d4244e170977373907bf1db3fae4cec1";
const pins = {
  "community/gallery/samples.json":
    "e8c2a266b00c6c7dff07a9972ac6388039f9ad39ec611d097272ccb496b63d3d",
  "docs/screenshots/demo-bookmarks.webp":
    "1b0c539ec1257b4f5c8f26fabbfca839b41a1ad09d1b6e0cfd51a483b3e3e574",
  "docs/screenshots/demo-hosting.webp":
    "adb758bbdc86969b743cc80086963bf18cdf55de22fe03daa3aedd89243f0372",
  "docs/screenshots/demo-network.webp":
    "6e788d8ab65ad93c20da31816f302383b4f6132d2f44391b6f7e40917c313d4f",
  "docs/screenshots/demo-probe.webp":
    "25834409d82c3111b02ed444c576e573079ac3c1fa686762925ef36bdebccbd9",
  "docs/screenshots/demo-seasons.webp":
    "de7d195ae8fade378dc67098f997a4430ce12665d25720c4a5165a41ef2503d1",
  "docs/screenshots/demo-sync.webp":
    "0420d3b9a76744edf23a35605f4b91b7d592b07491553f6e1090523c05265042",
  "docs/screenshots/demo-systems.webp":
    "3e09fe9c1423ba7ab169768403154030070f5fe19394c0e42b5392c104e41af7",
  "docs/screenshots/demo-weather.webp":
    "552d1686e36f1c68ea26dec55d63ed97d1167dda8632606d9cdfb54776a7c127",
  "docs/screenshots/demo-widgets.webp":
    "f0b1c10bd7ea5abde2a4de100872c4113226232fdcf810ecfc3a305b99021486",
  "docs/screenshots/film.webp":
    "3d917f7af628fb4bd1df1080a20e4764119fcb670ec7012ba3d593a3aec94205",
  "docs/qq.png":
    "3f80988b2b6151b4d01e98e79509d3a724d227952f440014affd29c41d5aaa09",
  "docs/telegram.jpg":
    "3e5c8baba63c74ea6c389c13284bb9c93eb14bebad3fb01b5d5fab1c4aafc744",
  "docs/screenshots/preview.webp":
    "0ce5d9502ef412646d90ad7f391f7e3e98c17a572f0de47dc3f677b88d0e2927",
  "web/public/jiangnan.webp":
    "08ca57855c461b46c842bd4f2ae70ae40ddde0483935af345088bb4d26d86af9",
  "docs/screenshots/alpine-night.webp":
    "a9bd4f5c3549b1e26861b0afe9e08d318a71151652cd7037263b33b69168cb47",
  "docs/screenshots/desktop.webp":
    "dde31cfb72bc6402f88eb4a1542e6185bb029f68612bcd273583509dde0884a3",
  "docs/screenshots/jiangnan-autumn.webp":
    "1ab69cb1107eff0edc7eb64f1955fa650bd0df15c51ff67ee6d0a0bf5131450c",
  "docs/screenshots/jiangnan-dawn.webp":
    "188f39f27b7cd2e45de38793f018965c1fdd7afdd247df95c14ba71e94a9130a",
  "docs/screenshots/jiangnan-rain.webp":
    "d126c3f0064196d9239fc7c52e55a577248e9f009fff1e62c95583c4950efe3e",
  "docs/screenshots/jiangnan-spring.webp":
    "bfef1cb3e4e7c56d6ad5a9fb8eced098855ead26d024140ba1e87925961c2c46",
  "docs/screenshots/jiangnan-winter.webp":
    "b3dcd55b244baf69e7866e088cf7ccf8231eb714dead32a4c11afcee6cead68b",
  "community/public-icons.json":
    "2828418f1c4d1d13245fced3ad4803bc2b295a8d1c9fd1365634eb4876e7cd45",
  "cities-cn.json":
    "e96766e22053f2fd99e2e63c3993309333cb94ab0e88767dfd2e20daa2727687",
  "web/cuesky.svg":
    "15eda7369d7c485e9fdda9a0697a88a289858bc453ea4c3310ed83a27dbfdbf4",
  "web/landscape/hyg-faint.txt":
    "6c4b58f854fd76f401b330b62161300da03838d5ce2fcf2d71561fed4fb26392",
  "web/landscape/hyg.txt":
    "f1f8c6849829aad853191eaad3420ba66e1809080f96a98f298b4fa1716cc717",
  "web/landscape/milkyway.jpg":
    "502c9bda2077536dab0cee4588e73d353d7c1b0543b30863a7a8448d43f0fe8a",
  "web/landscape/storm-deck.webp":
    "08bf8a4e4d35a9827a7feec48b2c29ce95c73153e50a570d25f798bcdb3dd4f1",
  "web/landscape/takram/local_weather.png":
    "b84daef855dc5eebcc9b174fe832ba75a98e44b846dde201bce354417cc08031",
  "web/landscape/takram/shape.bin":
    "ef65cf6156894720c00bf572c49e3e254f8899c4b5158246e5a35a1922e2519c",
  "web/landscape/takram/shape_detail.bin":
    "c09112199c6e0281b74ff5283c11c2943ae082650b9b67978cf5d59ed2956e4f",
  "web/public/album.svg":
    "7adfb202c54a53aa1af67e210416b73937c8ccbaaa2e17c9c8e87de1b577f94b",
  "web/public/apple-touch-icon.png":
    "f96f11b063074ca336e98c8233297abfce1beeec90c80cc2fbff91095496526e",
  "web/public/cuesky-share.png":
    "d206a6f3c67fc11aa7d46d46c75e4511958e3c699d4191415309a086320932a7",
  "web/public/favicon.ico":
    "db9d13fd06ba31b98cb8a4453ed53f8fc7f29e6039265ede64f4f68ac29ca7d8",
  "web/public/inter-numeric/OFL.txt":
    "25bfe67509d04770616da95137b1baf7d39d56511ff5f68f110c77be41b891f2",
  "web/public/mark.svg":
    "c95b8d6a01a2f9732015fddc52da8c1ebb8ccee00d0719c1aba782c1cd726b72",
  "web/sample/catalog.json":
    "4018bd415af8ca2e51f74b343b1b44c67856ff241107c18e17c2229ef2533d24",
  "web/sample/lake.png":
    "c6a8cd091382f0ea3a65c64ef772e2c8bed13e682ad5f8fba4598e150a777b33",
  "web/sample/runtime/map/5f2da921752a8333a0933270240ec1f73cff22ef5357628932ca136e8b66d5d6.png":
    "5f2da921752a8333a0933270240ec1f73cff22ef5357628932ca136e8b66d5d6",
  "web/sample/runtime/map/61273ff1e8cece5c9414d8ca47b575b9da962bbade34ec09eb7a1b5e4d1d0a6f.png":
    "61273ff1e8cece5c9414d8ca47b575b9da962bbade34ec09eb7a1b5e4d1d0a6f",
  "web/sample/runtime/map/77651dbd988beef9967a81033e485b4d7087d1aed936b01848bfd04574226f32.png":
    "77651dbd988beef9967a81033e485b4d7087d1aed936b01848bfd04574226f32",
  "web/sample/runtime/map/904954ced5ffd9def9971d85a1fbc553c6e04ba7024446b91bf2c73ab22a507c.png":
    "904954ced5ffd9def9971d85a1fbc553c6e04ba7024446b91bf2c73ab22a507c",
  "web/sample/runtime/map/9dee57ce71288b00bf77539c5d1623a97279413ad875f4fde544b10aa503930d.png":
    "9dee57ce71288b00bf77539c5d1623a97279413ad875f4fde544b10aa503930d",
  "web/sample/runtime/map/d32f5d20101560cf2105d35e316275873bc5d634e6de92969839e5108c26049e.png":
    "d32f5d20101560cf2105d35e316275873bc5d634e6de92969839e5108c26049e",
  "fnos/ICON.PNG":
    "713045da6f03abd4c651ef77b6bb692966d8c098a9b7c87a220ad6a73f9cec40",
  "fnos/ICON_256.PNG":
    "6dd82f2ce9c325152399cf333039200d659eb50e0f89e99b5e5df4980cbdab60",
  "fnos/app/ui/images/icon_64.png":
    "713045da6f03abd4c651ef77b6bb692966d8c098a9b7c87a220ad6a73f9cec40",
  "fnos/app/ui/images/icon_256.png":
    "6dd82f2ce9c325152399cf333039200d659eb50e0f89e99b5e5df4980cbdab60",
  "fnos/screenshots/desktop.webp":
    "dde31cfb72bc6402f88eb4a1542e6185bb029f68612bcd273583509dde0884a3",
  "fnos/screenshots/jiangnan-spring.webp":
    "bfef1cb3e4e7c56d6ad5a9fb8eced098855ead26d024140ba1e87925961c2c46",
  "fnos/screenshots/alpine-night.webp":
    "a9bd4f5c3549b1e26861b0afe9e08d318a71151652cd7037263b33b69168cb47",
  "fnos/screenshots/preview.webp":
    "0ce5d9502ef412646d90ad7f391f7e3e98c17a572f0de47dc3f677b88d0e2927",
};
const inline = new Set(
  Object.entries(pins)
    .filter(
      ([name]) => name.startsWith("web/landscape/") && !name.endsWith(".txt"),
    )
    .map(([, hash]) => hash),
);
// Only the pre-blurred 1920 x 1080 startup poster is inline in the document.
inline.add("b6fb11acaa0d4f594d09db4fa0da8bb2632087e4e6ebc58f13fb390576cb839f");
const folders = new Set([
  "docs",
  "docs/screenshots",
  ".github",
  ".github/workflows",
  "community",
  "community/gallery",
  "community/rights",
  "preview",
  "preview/full",
  "sky",
  "web",
  "web/landscape",
  "web/landscape/takram",
  "web/landscape/prague",
  "web/landscape/photo-surfaces",
  "web/landscape/tsparticles",
  "web/public",
  "web/public/inter-numeric",
  "web/sample",
  "web/sample/runtime",
  "web/sample/runtime/map",
  "dist",
  "dist/assets",
  "dist/catalog",
  "dist/inter-numeric",
  "dist/runtime",
  "dist/runtime/map",
  "wallpapers",
  "library",
  "fnos",
  "fnos/app",
  "fnos/app/ui",
  "fnos/app/ui/images",
  "fnos/cmd",
  "fnos/config",
  "fnos/wizard",
  "fnos/screenshots",
]);
const permitted = [
  /^(?:\.dockerignore|\.gitignore|package(?:-lock)?\.json|AGENTS\.md|README(?:\.en)?\.md|CONTENT\.md|NOTICE(?:\.md|\.txt)?|LICENSE(?:\.md|\.txt)?|\.github\/workflows\/(?:ci|fnos-image)\.ya?ml)$/,
  /^community\/(?:\.dockerignore|Dockerfile|compose(?:\.(?:folders|lan|release|config|music|photos))?\.yaml|UPGRADE\.md|upgrade\.sh|migrate\.sh|lan-https\.sh|SERVER\.md|README\.md|publisher\.pub)$/,
  /^community\/(?:accounts|profiles|music|metrics|broker|control|native|extensions|updates|system-update|update-host|version|build|mount|news|server|sessions|starter|validate|startup|safety)(?:\.test)?\.mjs$/,
  /^community\/(?:gateway-check|gateway-client\.test|fnos-access(?:\.test)?)\.mjs$/,
  /^community\/(?:assets|desktop|environment|environment-passes|first-frame|playback-cache|weather-edge|cloud-volume|river-reflection|dusk|ground-radiance|incident|optical-column|photo-surfaces|window-field|render-features|demand|light-catalog|city-schedule|road-trails|winter-demand)\.test\.mjs$/,
  /^community\/gallery\/(?:samples\.mjs|catalog-refresh\.test\.mjs)$/,
  /^community\/gallery\/(?:(?:channel|cli|github|manager|notices|sealed|sources|store|transfer)(?:\.test)?\.mjs|README\.md)$/,
  /^community\/rights\/(?:audit(?:\.test)?\.mjs|README\.md|credits\.txt)$/,
  /^dist\/(?:index\.html|_worker\.js|credits\.txt|LICENSE\.txt|NOTICE\.txt)$/,
  /^dist\/assets\/city-(?:atlas|schedule)-[\w-]{8}\.js$/,
  /^fnos\/(?:Dockerfile|build-native\.py|music_acl\.py|test_acceptance\.py|acceptance\.py|test-native\.sh|smoke\.mjs|README\.md|manifest)$/,
  /^fnos\/(?:config\/(?:privilege|resource)|app\/ui\/config|wizard\/(?:install|upgrade|uninstall|config))$/,
  /^fnos\/cmd\/(?:main|install_init|install_callback|upgrade_init|upgrade_callback|uninstall_init|uninstall_callback|config_init|config_callback)$/,
  /^dist\/assets\/(?:alpine-source|assets|cityDirectory|city-lights|scene-player|road-pass|light-catalog|cloud-irradiance|cloud-state|rainfall|data|index|landscape|material|numeric-worker|regions|river-wave|river-material|river-bank|Reflector|photo-segment|photo-surfaces|waves|identity|season-assets|sky-tables|cloud-volume|season-player|segment|sky-light|surface-player|smoke|stars|storm-deck|twilight|weatherScene)-[\w-]{8}\.(?:js|css)$/,
];
// Only origins explicitly reviewed for public services, libraries and credits.
// The check does not make requests or retain a list of encountered values.
const hosts = new Set(
  `
127.0.0.1 localhost example.invalid example.com preview.invalid invalid.example
traffic-simulation.de eclipse.dev aa.usno.navy.mil aaron212.top api.met.no beneb.info book.douban.com
chatgpt.com cloud.tencent.com www.aliyun.com www.cloudflare.com www.feishu.cn www.youtube.com
creativecommons.org sources.debian.org docs.docker.com docs.qq.com fpsunflower.github.io
github.com release-assets.githubusercontent.com jquery.org lucide.dev lukeed.com mathiasbynens.be music.163.com
api.open-meteo.com open-meteo.com opencollective.com openfontlicense.org opensource.org
paulmillr.com power.larc.nasa.gov react.dev registry.npmjs.org
science.nasa.gov sindresorhus.com svs.gsfc.nasa.gov tidelift.com
underscorejs.org www.amap.com www.apache.org www.baidu.com www.bilibili.com
www.bing.com www.geonames.org www.google.com www.mozilla.org mozilla.org www.nasa.gov
weibo.com s.weibo.com raw.githubusercontent.com www.chinanews.com.cn
www.solidot.org sspai.com www.bbc.com feeds.bbci.co.uk
www.w3.org www.zhihu.com
`
    .trim()
    .split(/\s+/),
);

function check(ok, reason) {
  if (!ok) throw Error(reason);
}

// Public binary16 sky tables only. Match the exact payload in source and bundled chunks.
const skyTables = new Set([
  "8394e2a511ebaf805b2e479f9b1e58e7a7a34040f4a85f08bb1a33f84da85111",
  "0c7850d645a950f147ba70aa600b15a13055d3ea27a3e77b28c95efbd36e0002",
  "e025c68ab2189dfea09b6c35649311aeb1869a5547349285c183c091cfcb0a13",
  "9ff1f3d2f4f99b934be9cbdd8271f0cf20447957848049448054dab03a6665be",
]);
function scanText(text) {
  const clean = text.replace(
    /data:[^\s;,]{1,48};base64,([A-Za-z0-9+/=]+)/g,
    (_, encoded) => {
      const data = Buffer.from(encoded, "base64");
      check(
        data.toString("base64") === encoded && inline.has(sha(data)),
        "未登记的内联素材",
      );
      return "";
    },
  ).replace(/[\w+/-]{400,}/g, (table) => skyTables.has(sha(table)) ? "" : table)
    .replace(/https:\/\/zenodo[.]org\/records\/19140728(?=\s|$)/g, "")
    .replace(/https:\/\/jcgt[.]org\/published\/0007\/04\/01\/(?=\s|$)/g, "")
    .replace(/https:\/\/google[.]github[.]io\/filament\/main\/filament[.]html#specular-occlusion(?=\s|$)/g, "")
    .replace(/https:\/\/gpuopen[.]com\/manuals\/fidelityfx_sdk\/techniques\/stochastic-screen-space-reflections\/(?=\s|$)/g, "");
  check(
    !/[\x00-\x08\x0b\x0c\x0e-\x1f]|[\w+/-]{400,}|sourceMappingURL\s*=/u.test(
      clean,
    ),
    "未知二进制、嵌入数据或源码映射",
  );
  check(
    !/-----BEGIN [A-Z0-9 ]*(?:PRIVATE KEY|CERTIFICATE)-----|-----BEGIN PUBLIC KEY-----\s+[A-Za-z0-9+/]|\b(?:gh[pousr]_|github_pat_|sk-[a-z]*-?|AKIA)[\w-]{16,}|\b(?:api[_-]?key|password|secret|access[_-]?token)\s*[:=]\s*["'][^"']{8,}["']/i.test(
      clean,
    ),
    "密钥或访问凭证",
  );
  check(
    !/(?:^|[^\d.])(?:192\.168|172\.(?:1[6-9]|2\d|3[01])|10\.\d{1,3}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d{1,3}\.\d{1,3}(?![\d.])|\.(?:fun|pages\.dev)\b|["'\x60][a-z0-9.-]+\.(?:lan|internal|local)["'\x60]/im.test(
      clean,
    ),
    "私有网络或站点标识",
  );
  check(
    !/(?:\/Users\/|\/Volumes\/|\/home\/|\/srv\/|[A-Za-z]:\\+Users\\+|\/api\/(?:vps|auth|login|topology|password)|-home[:]quote-index|globalThis\.__\w+Slots|\.scene-map\.png|\b(?:lakeSky|sceneFiles|wallpaperLibrary)\b(?=[\s(.;])|generated\/wallpapers)/.test(
      clean,
    ),
    "制作端、私有账户或部署路径",
  );
  // Keep verification and installation public. Reject the packaging and
  // signing primitives even if copied into an otherwise permitted module.
  check(
    !/\b(?:generateKeyPairSync|generateKeyPair|createCipheriv|createPrivateKey|createSign|privateKey|keygen|splitPackages|deliveryPlan)\s*(?:[,(:=}.;]|as\b)|\bseal\s*\(|\bsign\s*\(\s*null\b|["'\x60]pkcs8["'\x60]/.test(
      clean,
    ),
    "私有制包或签发实现",
  );
  // Match CLI invocations, dispatch tables and release examples, without
  // confusing the HTML keygen element or unrelated publish callbacks.
  check(
    !/\b(?:publish|plan)-parts\b|\b(?:channel|cli)\.mjs\s+(?:publish|keygen)\b|[(=\[,:]\s*["'\x60](?:publish|keygen)["'\x60]|\bpublish\s*:\s*\d|--(?:allow-distribution|local-preview)\b/.test(
      clean,
    ),
    "私有发行命令",
  );
  for (const match of clean.matchAll(
    /(?:https?|wss?|ssh|ftp):\/\/([^\s\x22\x27\x60\\/<>?#]+)/gi,
  )) {
    const authority = match[1]
      .replace(/[),]+$/, "")
      .replace(/:\d*$/, "")
      .toLowerCase();
    check(
      hosts.has(authority) || authority === "name@invalid.example",
      "出现未经审核的地址",
    );
  }
}

function alias(name) {
  if (!name.startsWith("dist/")) return name;
  const path = name.slice(5);
  if (["catalog/hyg.txt", "catalog/hyg-faint.txt"].includes(path))
    return "web/landscape/" + path.slice(8);
  if (
    ["catalog.json", "lake.png"].includes(path) ||
    path.startsWith("runtime/")
  )
    return "web/sample/" + path;
  return "web/public/" + path;
}

async function scanFile(name, absolute, info, frontend, archived) {
  check(
    info.isFile() &&
      info.nlink === 1 &&
      info.size > 0 &&
      info.size < 16 * 1024 ** 2,
    "链接、文件类型或大小异常",
  );
  const source =
    /^(?:web\/(?!sample\/)|sky\/|preview\/|cities(?:\.js|-cn\.json)$)/.test(
      name,
    );
  if (source) frontend.push(name);
  const key = alias(name);
  const pin = Object.hasOwn(pins, key) && pins[key];
  check(
    pin ||
      (source && /(?:\.(?:jsx?|glsl|css|html)|LICENSE|_headers)$/.test(name)) ||
      permitted.some((re) => re.test(name)),
    "文件不在交付清单",
  );
  const bytes = archived ?? await readFile(absolute);
  if (pin) {
    check(sha(bytes) === pin, "静态资产与已核验样例不一致");
    return;
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (name === "community/publisher.pub") {
    const normalized = publicKey(text).export({ type: "spki", format: "pem" });
    check(normalized === text, "发行公钥必须是唯一、规范的 Ed25519 公钥");
  } else if (name === "README.md" || name === "README.en.md") {
    // Only exact, reviewed Markdown destinations on the project pages.
    scanText(
      text
        .replace(/\]\(https:\/\/cuesky\.pages\.dev\/(?:#preview-(?:jiangnan|alpine))?\)/g, "]()")
        .replace(/\]\(https:\/\/cliangl\.github\.io\/CueSky\/(?:\?lang=en)?\)/g, "]()")
        .replace(/\]\(https:\/\/cuesky[.]cliang[.]fun\/(?:#demo-(?:weather|bookmarks|widgets|seasons|sync|hosting|probe|network|systems)|wallpapers[.]html|viewer[.]html#preview-(?:alpine|jiangnan|jiangwan))?\)/g, "]()")
        .replace(/\]\(https:\/\/qm[.]qq[.]com\/q\/VMA8IoHxOU\)/g, "]()")
        .replace(/\]\(https:\/\/t\.me\/\+oIwRaWavrcQ3ZTM9\)/g, "]()"),
    );
  } else if (name === "fnos/build-native.py") {
    scanText(text.replace(/https:\/\/nodejs\.org\/dist\/v24\.24\.0\//g, ""));
  } else if (name === "community/gallery/sources.mjs") {
    scanText(text.replace(
      /^export const officialCenter = "https:\/\/cueskyupdates[.]cliang[.]fun\/";$/m,
      "",
    ));
  } else scanText(text);
}

// The film is a separate, immutable, previously reviewed static site.
// Scan every other reachable commit, including changes later deleted.
const filmCommit = "2b46475cb0215c674be01f30aa87ffe848baa6d5";
const privacyEmail =
  /^(?:(?:\d+\+)?[a-z\d]+(?:-[a-z\d]+)*(?:\[bot\])?@users\.noreply\.github\.com|noreply@github\.com)$/i;

export function checkCommitIdentities(log) {
  const records = log ? log.split("\n") : [];
  for (const record of records) {
    const fields = record.split("\0");
    const [hash, author, authorEmail, committer, committerEmail] = fields;
    check(fields.length === 5 && /^[a-f0-9]{40}$/.test(hash), "提交身份记录无效");
    for (const [role, name, email] of [
      ["作者", author, authorEmail],
      ["提交者", committer, committerEmail],
    ]) {
      check(
        name.trim() && !/[@/\\\x00-\x1f]|\.(?:local|lan|internal)\b/i.test(name) &&
          privacyEmail.test(email),
        "提交 " + hash.slice(0, 12) + " 的" + role + "身份不符合公开要求",
      );
    }
  }
  return records.length;
}

export async function checkHistory(root) {
  const git = (args, binary = false) => {
    try {
      return execFileSync("git", ["--no-replace-objects", ...args], {
        cwd: root, encoding: binary ? "buffer" : "utf8",
        env: { ...process.env, GIT_NO_LAZY_FETCH: "1" },
        maxBuffer: 32 * 1024 ** 2,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      throw Error("提交检查需要完整 Git 历史");
    }
  };
  check(
    git(["rev-parse", "--is-shallow-repository"]).trim() === "false" &&
      !existsSync(join(root, ".git/info/grafts")),
    "提交检查需要完整 Git 历史",
  );
  const refs = git(["for-each-ref", "--format=%(refname) %(objecttype)"]);
  for (const line of refs.trimEnd().split("\n").filter(Boolean)) {
    check(line.endsWith(" commit") && !line.startsWith("refs/replace/"),
      "引用含未审核的对象或附加身份");
  }
  const ids = git(["rev-list", "--all", "HEAD"]).trimEnd().split("\n");
  const scanned = new Set();
  // Two removed, owner-only provisioning jobs. Never allow their path in
  // a checkout, a different revision or with different bytes.
  const retired = new Map([
    ["1eb27250f9b610ab4347104bb7751062dfc0c44a",
      "130e25dec90457f9de74cb1b3e1f01449cbdf8fcb265e0254b148293b991afde"],
    ["c8582ed15b76d36bb3e7b2716e94e9646e94e66a",
      "f7807a5c912e4f7243e05deb4983ec4530986837d6c045f8faf5e2b1a5f39cbd"],
  ]);
  const head = git(["rev-parse", "HEAD"]).trim();
  const files = (id) => git(["ls-tree", "-rz", id]).split("\0").filter(Boolean);
  check(!git(["diff-index", "--no-ext-diff", "--no-textconv", "--name-only", head, "--"]).trim(),
    "公开审核需要干净的工作区");
  const current = new Set(files(head));
  check(head !== filmCommit, "不允许以宣传页为播放器");
  for (const id of ids) {
    if (id === filmCommit) continue;
    const identity = git(["show", "--no-show-signature", "--no-use-mailmap",
      "-s", "--format=%H%x00%an%x00%ae%x00%cn%x00%ce", id]).trimEnd();
    checkCommitIdentities(identity);
    const raw = git(["cat-file", "commit", id]);
    const boundary = raw.indexOf("\n\n");
    const headers = raw.slice(0, boundary).split("\n");
    check(boundary > 0 && headers.every((line) =>
      /^(?:tree|parent) [0-9a-f]{40}$/.test(line) ||
      /^(?:author|committer) CueSky <[^<>\s]+> \d+ [+-]\d{4}$/.test(line)),
      "提交含未批准的署名或附加身份");
    const message = raw.slice(boundary + 2);
    check(message.trim() && message.length < 4096 &&
      !/[@\\\x00-\x09\x0b-\x1f]|\.(?:local|lan|internal)\b|\b1[3-9]\d{9}\b/i.test(message),
      "提交说明含未批准的联系信息");
    scanText(message);
    if (id === head) continue; // the checked-out tree goes through visit()
    for (const row of files(id)) {
      if (current.has(row) || scanned.has(row)) continue;
      const entry = /^100(?:644|755) blob ([a-f0-9]{40})\t([a-zA-Z0-9._/-]+)$/.exec(row);
      check(entry && !entry[2].includes(".."), "历史文件类型或路径未经审核");
      const bytes = git(["cat-file", "blob", entry[1]], true);
      if (entry[2] === ".github/workflows/package-setup.yml") {
        check(row.startsWith("100644 ") && retired.get(id) === sha(bytes),
          "历史配置任务与已审核内容不一致");
        scanText(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
        continue; // Check every occurrence, even when identical across commits.
      }
      await scanFile(entry[2], null, {
        isFile: () => true, nlink: 1, size: bytes.length,
      }, [], bytes);
      scanned.add(row);
    }
  }
  return ids.length;
}

export async function checkSafety(
  root,
  { sourceOnly = false, requireHistory = false } = {},
) {
  let commits = null;
  const base = resolve(root),
    frontend = [],
    seen = new Set();
  check((await lstat(base)).isDirectory(), "请使用独立交付目录");
  async function visit(dir, prefix) {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      const element = item.name,
        file = join(dir, element),
        name = prefix + element;
      check(
        /^[a-zA-Z0-9_.-]+$/.test(element) &&
          !element.includes("..") &&
          !element.endsWith("."),
        "不安全的目录项",
      );
      const info = await lstat(file);
      check(!info.isSymbolicLink(), "禁止符号链接");
      if (info.isDirectory()) {
        if (name === ".git") {
          commits = await checkHistory(base);
          continue;
        }
        if (name === "node_modules" || (sourceOnly && name === "dist")) continue;
        check(folders.has(name), "禁止非交付目录");
        await visit(file, name + "/");
      } else {
        try {
          await scanFile(name, file, info, frontend);
        } catch (error) {
          // Never print unknown paths, input data, filesystem diagnostics or private keys.
          const id = sha(name).slice(0, 8);
          throw Error(
            "文件 " +
              id +
              " 未通过检查，" +
              (error.code ? "读取或格式错误" : error.message),
          );
        }
        seen.add(name);
      }
    }
  }
  await visit(base, "");
  check(!requireHistory || commits !== null, "缺少公开仓库的 Git 历史");
  check(
    sha(frontend.sort().join("\n")) === clientList,
    "前端模块清单已改变，请先复核",
  );
  for (const name of [
    "package.json",
    "package-lock.json",
    "LICENSE",
    "NOTICE.txt",
    "community/music.mjs",
    "community/compose.music.yaml",
    "community/compose.photos.yaml",
    "community/news.mjs",
    "community/server.mjs",
    "community/fnos-access.mjs",
    "community/starter.mjs",
    "community/gallery/manager.mjs",
    "community/gallery/samples.mjs",
    "community/gallery/transfer.mjs",
    "community/gallery/notices.mjs",
    "community/gallery/channel.mjs",
    "community/validate.mjs",
    "community/startup.mjs",
    "community/safety.mjs",
    ...Object.keys(pins),
  ]) {
    check(seen.has(name), "缺少必需源码或已登记素材");
  }
  if (!sourceOnly) {
    for (const name of [
      "dist/index.html",
      "dist/_worker.js",
      "dist/credits.txt",
      "dist/LICENSE.txt",
      "dist/NOTICE.txt",
      ...Object.keys(pins)
        .filter(
          (s) => s.startsWith("web/sample/") || s.startsWith("web/public/"),
        )
        .map((s) => s.replace(/^web\/(sample|public)\//, "dist/")),
      "dist/catalog/hyg.txt",
      "dist/catalog/hyg-faint.txt",
    ]) {
      check(seen.has(name), "缺少构建产物或样例");
    }
    check(
      [...seen].some((name) => /^dist\/assets\/index-[\w-]+\.js$/.test(name)),
      "缺少客户端入口",
    );
  }
  return {
    commits,
    files: seen.size,
    client: frontend.length,
    pinned: Object.keys(pins).length,
    dist: !sourceOnly,
  };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { source: { type: "boolean" } } });
  try {
    console.log(
      await checkSafety(resolve(import.meta.dirname, ".."), {
        sourceOnly: values.source,
      }),
    );
  } catch (error) {
    console.error(error.code ? "交付检查无法读取文件" : error.message);
    process.exitCode = 1;
  }
}
