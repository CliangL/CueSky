// SPDX-License-Identifier: MPL-2.0
// Opt-in host process. The only operation accepted over the private poll is
// installation of the independently checked release or the recorded rollback.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { realpath, readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { createUpdates, newerVersion } from "./updates.mjs";
import { officialCenter } from "./gallery/sources.mjs";

const run = promisify(execFile);
const digest = /^[0-9a-f]{64}$/;
const validVersion = v => !!newerVersion(v, "0.0.0");
async function docker(...args) {
  return (await run("docker",args,{timeout:40000,maxBuffer:8192})).stdout.trim();
}
async function label(image) {
  const v = await docker("image","inspect","--format",
    '{{index .Config.Labels "org.opencontainers.image.version"}}',image);
  if (!validVersion(v)) throw Error("无法识别发行版");
  return v;
}
async function instance(dir) {
  const id = await docker("ps","-q","--no-trunc","--filter","label=com.docker.compose.project=cuesky",
    "--filter","label=com.docker.compose.service=cuesky","--filter","health=healthy");
  if (!digest.test(id)) throw Error("未找到唯一健康实例");
  const config = await docker("inspect","--format",
    '{{index .Config.Labels "com.docker.compose.project.config_files"}}',id);
  if (config.split(",")[0] !== join(dir,"community/compose.release.yaml")) throw Error("安装目录不符");
  const image = await docker("inspect","--format","{{.Image}}",id);
  const version = await label(image);
  let previous = null, previousId;
  try {
    const selected = await readFile(join(dir,"community/compose.selected.yaml"),"utf8");
    const [,format,,current,,prev] = selected.split("\n")[0].split(" ");
    if (["CueSky-v1","CueSky-v2"].includes(format) && "sha256:"+current === image && digest.test(prev)) {
      previous = await label("cuesky-kept:"+prev);
      previousId = prev;
    }
  } catch { /* No local rollback available. */ }
  return {id,version,previous,previousId};
}

export async function approved(job, current, base) {
  if (!job || Object.keys(job).sort().join(",") !== "action,id,version" ||
      typeof job.id !== "string" || !/^[a-f0-9-]{36}$/.test(job.id) || !validVersion(job.version)) return false;
  if (job.action === "rollback")
    return digest.test(current.previousId) && job.version === current.previous;
  if (job.action !== "install" || !newerVersion(job.version,current.version)) return false;
  const checker = createUpdates({base,version:current.version});
  try {
    await checker.check();
    return checker.version() === job.version;
  } finally { checker.stop(); }
}

async function work(dir, job, current) {
  if (!await approved(job,current,process.env.CUESKY_CENTER_URL || officialCenter))
    return {state:"rejected"};
  const action = job.action === "install" ? job.version : "rollback";
  const env = {...process.env,CUESKY_INSTALL_DIR:dir,CUESKY_EXPECT_CONTAINER:current.id,
    CUESKY_EXPECT_PREVIOUS:current.previousId || "",CUESKY_MIGRATE:""};
  try {
    const {stdout} = await run("sh",[join(import.meta.dirname,"upgrade.sh"),action],{env,maxBuffer:16*1024*1024});
    return {state:"success",backup:stdout.includes("已核验冷备卷")};
  } catch (err) {
    // Docker/Compose output may contain private configuration. Never forward it.
    if (err.code === 2) return {state:"manual"};
    const restored = /已恢复 .*健康检查通过/.test(err.stderr || "");
    return {state:restored ? "restored" : "failed",backup:restored};
  }
}
if (import.meta.main) {
  if (process.argv.length !== 3) throw Error("请指定唯一的原安装根目录");
  const dir = await realpath(process.argv[2]);
  let result = null, disconnected = false;
  for (;;) {
    try {
      const current = await instance(dir);
      const raw = await docker("exec","-i",current.id,"node","community/system-update.mjs",
        JSON.stringify({previous:current.previous,result}));
      disconnected = false;
      const job = JSON.parse(raw);
      if (job.id) {
        const ack = await docker("exec","-i",current.id,"node","community/system-update.mjs",
          JSON.stringify({claim:job.id}));
        if (!JSON.parse(ack).ok) continue;
        const report = await work(dir,job,current).catch(()=>({state:"rejected"}));
        result = {id:job.id,at:Date.now(),...report};
        console.log("CueSky",report.state);
      }
    } catch {
      if (!disconnected) console.warn("等待原安装目录中的 CueSky 更新通道");
      disconnected = true;
      await delay(3000);
    }
  }
}
