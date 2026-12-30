import React from "react";
import {
  HardDrive,
  Server,
  Router,
  Boxes,
  Play,
  Download,
  House,
  Camera,
  Database,
  Network,
  Cloud,
  Shield,
} from "lucide-react";

// Offline category art, not official trademarks. Keys are persisted, labels
// can change. Match names/host labels only; never send a LAN URL to a lookup.
export const services = [
  [
    "nas",
    "存储",
    HardDrive,
    "#008576",
    /飞牛|fnos|群晖|synology|qnap|truenas|nas/i,
  ],
  ["virtual", "虚拟化", Server, "#e26410", /proxmox|pve|esxi/i],
  ["router", "路由", Router, "#2672ce", /istoreos|路由|openwrt|ikuai|爱快/i],
  ["container", "容器", Boxes, "#096bd5", /docker|portainer|容器/i],
  ["media", "影音", Play, "#8840bb", /emby|jellyfin|plex|影音/i],
  [
    "transfer",
    "下载",
    Download,
    "#3267c9",
    /qbittorrent|transmission|下载|aria2/i,
  ],
  ["home", "智能家居", House, "#058ab6", /home[ -]?assistant|智能家居/i],
  ["album", "照片", Camera, "#c3487a", /immich|photoprism/i],
  ["data", "数据库", Database, "#2c72b3", /数据库|mysql|redis/i],
  ["network", "网络", Network, "#546289", /交换机|拓扑/i],
  ["cloud", "云端", Cloud, "#047dc2", /nextcloud|owncloud/i],
  ["guard", "安全", Shield, "#37765d", /安全|防火墙|firewall/i],
];
export function suggestedService({ name, url }) {
  let host = "";
  try {
    host = new URL(url).hostname.split(".")[0];
  } catch {}
  return (
    services.find((s) => s[4].test(name || "")) ||
    services.find((s) => s[4].test(host))
  );
}
export function ServiceMark({ entry, glass }) {
  const [, , Symbol, ink] = entry;
  return glass ? (
    <Symbol className="symbol" color={ink} strokeWidth={2} aria-hidden="true" />
  ) : (
    <span className="serviceArt" style={{ "--accent": ink }} aria-hidden="true">
      <Symbol size="60%" strokeWidth={2} />
    </span>
  );
}
