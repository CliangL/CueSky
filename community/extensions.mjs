// SPDX-License-Identifier: MPL-2.0
import {open} from "node:fs/promises";
import {constants} from "node:fs";
import {join} from "node:path";
import {deviceURL} from "../web/deviceLinks.js";

// Optional operator shortcuts only. No credentials, proxy or server-side fetch.
export async function extensions(folder) {
  if (!folder) return {};
  const file=await open(join(folder,"services.json"),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(error=>{
      if (error.code !== "ENOENT") throw Error("无法读取 services.json");
    });
  if (!file) return {};
  try {
    const info=await file.stat();
    if (!info.isFile() || info.size>4096) throw Error();
    const values=JSON.parse(await file.readFile("utf8"));
    if (!values || Array.isArray(values) || typeof values!=="object") throw Error();
    const result={};
    for(const [key,address] of Object.entries(values)){
      if (!["monitor","topology","music"].includes(key)) throw Error();
      const url=new URL(deviceURL(address,""));
      if (url.search || url.hash) throw Error();
      result[key]=url.href;
    }
    return result;
  } catch {
    throw Error("请检查 services.json 服务名称及地址");
  } finally {await file.close()}
}
