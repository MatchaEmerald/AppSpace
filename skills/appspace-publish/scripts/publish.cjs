#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { parseArgs, parseEnv } = require("node:util");
const { createHash } = require("node:crypto");
const { setTimeout: sleep } = require("node:timers/promises");
const scan = require("./scan.cjs");

function ensure(value, message) {
  if (!value) throw Error(message);
}
function resolveFile(root, relative) {
  ensure(
    typeof relative === "string" &&
      relative.length <= 700 &&
      !/[:\\\x00-\x1f]/.test(relative) &&
      relative.split("/").every((p) => p && p !== "." && p !== ".."),
    "请使用目录内的相对路径，分隔符用 /"
  );
  const file = fs.realpathSync(path.resolve(root, relative));
  const loc = path.relative(root, file);
  ensure(loc && !loc.startsWith(".." + path.sep) && loc !== ".." && !path.isAbsolute(loc), "文件不在指定资料目录内");
  return file;
}
async function manifest(root, source) {
  ensure(
    source?.version === 1 && Array.isArray(source.items) && source.items.length && source.items.length <= 500,
    "清单需包含 version=1 和 1 至 500 个 items"
  );
  const files = new Map();
  async function describe(relative, video = false) {
    if (!relative) return null;
    if (files.has(relative)) return files.get(relative).meta;
    ensure(
      typeof relative === "string" &&
        (video ? /\.(mp4|mov|m4v|webm|qt)$/i : /\.(png|jpe?g|avif|webp)$/i).test(relative),
      "媒体类型错误"
    );
    const file = resolveFile(root, relative);
    const stat = fs.statSync(file);
    ensure(
      stat.isFile() && stat.size > 0 && stat.size <= (video ? 2048 : 40) * 1024 * 1024,
      "文件为空、过大或不是普通文件"
    );
    const hash = createHash("sha256");
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
    const meta = { path: relative, size: stat.size, sha256: hash.digest("hex") };
    files.set(relative, { file, meta });
    return meta;
  }
  const body = { version: 1, title: source.title, items: [] };
  for (const entry of source.items) {
    const { doc, icon, shots, video, ...app } = entry || {};
    // Only user-approved structured fields and media descriptors cross the API boundary.
    ensure(
      Object.keys(app).every((k) =>
        ["name", "folder", "bundleId", "tech", "group", "product", "storeListShots", "review"].includes(k)
      ),
      "清单含有未识别的应用字段，请检查格式"
    );
    try {
      if (!app.review) {
        app.icon = await describe(icon);
        ensure(!shots || Array.isArray(shots), "shots 必须是数组");
        app.shots = [];
        for (const shot of shots || []) app.shots.push(await describe(shot));
        if (video) app.video = await describe(video, true);
      }
    } catch (e) {
      app.review = e.code ? "本地媒体不可读取，请核对文件路径" : e.message;
    }
    body.items.push(app);
  }
  // Identical images can be intentional, so surface them for human/AI review without
  // merging, reassigning, or excluding otherwise distinct applications.
  const owners = new Map();
  for (const [index, app] of body.items.entries()) {
    for (const m of [app.icon, ...(app.shots || []), app.video]) {
      if (!m) continue;
      const list = owners.get(m.sha256) || [];
      list.push({ index, name: app.name, path: m.path });
      owners.set(m.sha256, list);
    }
  }
  const sharedMedia = [...owners.values()].filter((list) => new Set(list.map((m) => m.index)).size > 1);
  return { body, files, sharedMedia };
}
function connect(options) {
  const env = options.config ? parseEnv(fs.readFileSync(options.config, "utf8")) : process.env;
  const token = env.APPSPACE_PUBLISH_TOKEN;
  ensure(token?.length >= 32, "缺少 APPSPACE_PUBLISH_TOKEN（至少 32 字符）");
  function origin(raw) {
    const url = new URL(raw);
    ensure(
      !url.username &&
        !url.password &&
        url.pathname === "/" &&
        !url.search &&
        !url.hash &&
        (url.protocol === "https:" ||
          (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))),
      "只允许 HTTPS 或本机 HTTP 服务根地址"
    );
    return url.origin;
  }
  ensure(env.APPSPACE_API_ORIGIN, "请在可信配置中指定 APPSPACE_API_ORIGIN");
  const host = origin(env.APPSPACE_API_ORIGIN);
  const web = origin(env.APPSPACE_PUBLIC_ORIGIN || host);
  const deadline = Date.now() + Number(options.timeout) * 1000;
  async function request(method, endpoint, data) {
    const remaining = deadline - Date.now();
    ensure(remaining > 0, "已达到等待上限，请按批次号查询或用原清单续传");
    const binary = Buffer.isBuffer(data);
    const headers = { Authorization: "Bearer " + token };
    if (data !== undefined) headers["Content-Type"] = binary ? "application/octet-stream" : "application/json";
    const response = await fetch(host + "/api/v1/publish/" + endpoint, {
      method,
      headers,
      body: binary ? data : JSON.stringify(data),
      redirect: "error",
      signal: AbortSignal.timeout(Math.ceil(Math.min(90000, remaining))),
    });
    const value = await response.json().catch(() => null);
    if (!response.ok)
      throw Object.assign(
        Error("HTTP " + response.status + " " + String(value?.error || "接口不可用").slice(0, 300)),
        { status: response.status }
      );
    ensure(value, "接口未返回 JSON，请检查服务地址和版本");
    return value;
  }
  return { host, web, request };
}

async function transfer(job, files, request) {
  const endpoint = "batches/" + job.batchId;
  ensure(
    Number.isSafeInteger(job.chunkBytes) && job.chunkBytes > 0 && job.chunkBytes <= 4 * 1024 * 1024,
    "上传分片大小无效"
  );
  let index = 0;
  async function worker() {
    while (index < job.uploads.length) {
      const remote = job.uploads[index++];
      const local = files.get(remote.path);
      ensure(
        local && local.meta.sha256 === remote.sha256 && local.meta.size === remote.size,
        "服务端文件清单与本地不一致"
      );
      const fd = await fs.promises.open(local.file, "r");
      try {
        let offset = remote.offset;
        ensure(Number.isSafeInteger(offset) && offset >= 0 && offset < remote.size, "服务端续传位置无效");
        const buffer = Buffer.alloc(job.chunkBytes);
        while (offset < remote.size) {
          const count = Math.min(buffer.length, remote.size - offset);
          const { bytesRead } = await fd.read(buffer, 0, count, offset);
          ensure(bytesRead === count, "原文件已变化，请重新检查清单");
          for (let attempt = 0; ; attempt++) {
            try {
              const saved = await request(
                "PUT",
                endpoint + "/files/" + remote.id + "?offset=" + offset,
                buffer.subarray(0, count)
              );
              ensure(saved.offset === offset + count, "服务端分片偏移不匹配");
              offset = saved.offset;
              break;
            } catch (e) {
              if (attempt >= 2 || (e.status && e.status < 500 && ![409, 429].includes(e.status))) throw e;
              await sleep(500 * (attempt + 1));
              const state = await request("GET", endpoint);
              const found = state.uploads.find((f) => f.id === remote.id);
              if (!found) {
                offset = remote.size;
                break;
              }
              if (found.offset !== offset) {
                offset = found.offset;
                break;
              }
            }
          }
        }
      } finally {
        await fd.close();
      }
    }
  }
  const results = await Promise.allSettled([worker(), worker(), worker()]);
  const error = results.find((r) => r.status === "rejected");
  if (error) throw error.reason;
}

let batchId;
async function main() {
  const {
    values: options,
    positionals: [mode, arg, ...extra],
  } = parseArgs({
    allowPositionals: true,
    options: {
      config: { type: "string" },
      manifest: { type: "string" },
      out: { type: "string" },
      timeout: { type: "string", default: "3600" },
      retry: { type: "boolean" },
    },
  });
  ensure(
    ["scan", "check", "publish", "status"].includes(mode) && arg && !extra.length,
    "用法 scan 资料目录 | check / publish 资料目录 --manifest 清单 | status 批次号。可选 --config 配置文件 --out 结果文件"
  );
  ensure(
    Number.isInteger(+options.timeout) && +options.timeout > 0 && +options.timeout <= 86400,
    "timeout 范围 1–86400 秒"
  );
  if (options.out) {
    ensure(!fs.existsSync(options.out), "输出文件已存在，请指定新的结果文件");
    fs.mkdirSync(path.dirname(options.out), { recursive: true });
    fs.accessSync(path.dirname(options.out), fs.constants.W_OK);
  }
  function output(value) {
    const text = JSON.stringify(value, null, 2) + "\n";
    if (options.out) {
      fs.writeFileSync(options.out, text, { flag: "wx", mode: 0o600 });
      console.log(
        JSON.stringify({
          file: options.out,
          batchId: value.batchId,
          total: value.total ?? value.items.length,
          counts: value.counts,
          unmatched: value.unmatched?.length,
          sharedMedia: value.sharedMedia?.length,
        })
      );
    } else process.stdout.write(text);
  }
  if (mode === "scan") return output(scan(fs.realpathSync(arg)));
  const { request, host, web } = connect(options);
  let result, unmatched, reused, sharedMedia;
  if (mode === "status") {
    ensure(/^[a-f0-9-]{36}$/.test(arg), "批次号不正确");
    batchId = arg;
    result = await request("GET", "batches/" + arg);
  } else {
    ensure(options.manifest, "请指定 --manifest 清单文件");
    const source = JSON.parse(fs.readFileSync(options.manifest, "utf8").replace(/^\uFEFF/, ""));
    unmatched = source.unmatched;
    const plan = await manifest(fs.realpathSync(arg), source);
    const { body, files } = plan;
    sharedMedia = plan.sharedMedia;
    result = await request("POST", mode === "check" ? "check" : "batches", body);
    if (mode === "publish" && result.batchId) {
      batchId = result.batchId;
      reused = !!result.reused;
      console.error("批次 " + batchId + " · 本次需传 " + result.uploads.length + " 份媒体");
      const endpoint = "batches/" + batchId;
      await transfer(result, files, request);
      let retry = !!options.retry;
      do {
        result = await request("GET", endpoint);
        if (result.counts.ready || retry) {
          result = await request("POST", endpoint + "/publish", { retry });
          retry = false;
        }
        if (!result.busy) break;
        await sleep(1000);
      } while (true);
    }
  }
  const { uploads, ...report } = result;
  report.origin = host;
  report.reused = reused;
  report.unmatched = unmatched;
  report.sharedMedia = sharedMedia;
  report.remainingFiles = uploads?.length;
  if (result.batchId) report.admin = host + "/admin/batches.html?batch=" + result.batchId;
  for (const app of report.items) if (app.href) app.url = web + app.href;
  output(report);
  if (
    report.items.some((r) => !["eligible", "skipped", "published"].includes(r.status) || r.warnings?.length) ||
    unmatched?.length
  )
    process.exitCode = 2;
}
main().catch((e) => {
  console.error(JSON.stringify({ batchId, error: e.message, detail: e.cause?.code }));
  process.exitCode = 1;
});
