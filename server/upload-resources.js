#!/usr/bin/env node
/**
 * 把 resources/ 原样上传到 OSS，对象键与站内路径一致（resources/...）。
 * 不上传 resources/_unmatched/。
 * 用法（在项目根目录）：node server/upload-resources.js
 * 中断后重跑会跳过 tmp/oss-uploaded.txt 里已完成的文件。
 */
const fs = require("fs");
const path = require("path");
const https = require("https");
const crypto = require("crypto");

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "resources");
const DONE_FILE = path.join(ROOT, "tmp", "oss-uploaded.txt");
process.loadEnvFile(path.join(ROOT, ".env"));

const bucket = "appspace-assets";
const host = `${bucket}.oss-cn-beijing.aliyuncs.com`;
const id = process.env.OSS_ACCESS_KEY_ID || "";
const secret = process.env.OSS_ACCESS_KEY_SECRET || "";
if (!id || !secret) {
  console.error("缺少 OSS_ACCESS_KEY_ID 或 OSS_ACCESS_KEY_SECRET");
  process.exit(1);
}

const MIME = {
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".json": "application/json",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
};

const sign = (type, date, key) =>
  crypto.createHmac("sha1", secret).update(`PUT\n\n${type}\n${date}\n/${bucket}/${key}`).digest("base64");

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else acc.push(full);
  }
  return acc;
}

function put(file, key) {
  const type = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
  const date = new Date().toUTCString();
  const size = fs.statSync(file).size;
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host,
        method: "PUT",
        path: "/" + key.split("/").map(encodeURIComponent).join("/"),
        headers: {
          Date: date,
          "Content-Type": type,
          "Content-Length": size,
          "Cache-Control": "public, max-age=2592000",
          Authorization: `OSS ${id}:${sign(type, date, key)}`,
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          if (res.statusCode >= 200 && res.statusCode < 300) resolve(size);
          else reject(new Error(`${res.statusCode} ${Buffer.concat(chunks).toString("utf8").slice(0, 240)}`));
        });
      }
    );
    req.on("error", reject);
    fs.createReadStream(file).pipe(req);
  });
}

async function putRetry(file, key) {
  let last;
  for (let i = 1; i <= 3; i++) {
    try {
      return await put(file, key);
    } catch (err) {
      last = err;
      await new Promise((r) => setTimeout(r, i * 2000));
    }
  }
  throw last;
}

async function pool(items, n, worker) {
  let cursor = 0;
  const runners = Array.from({ length: n }, async () => {
    while (cursor < items.length) await worker(items[cursor++]);
  });
  await Promise.all(runners);
}

(async () => {
  const done = new Set(fs.existsSync(DONE_FILE) ? fs.readFileSync(DONE_FILE, "utf8").split(/\r?\n/).filter(Boolean) : []);
  const files = walk(SRC)
    .map((file) => ({ file, key: path.relative(ROOT, file).replace(/\\/g, "/") }))
    .filter((item) => !item.key.startsWith("resources/_unmatched/"));
  const pending = files.filter((f) => !done.has(f.key));
  const total = pending.reduce((s, f) => s + fs.statSync(f.file).size, 0);
  console.log(`共 ${files.length} 个，待上传 ${pending.length} 个，${(total / 1048576).toFixed(0)} MB`);

  fs.mkdirSync(path.dirname(DONE_FILE), { recursive: true });
  const log = fs.createWriteStream(DONE_FILE, { flags: "a" });
  let ok = 0;
  let bytes = 0;
  const failed = [];
  const started = Date.now();

  await pool(pending, 6, async (item) => {
    try {
      bytes += await putRetry(item.file, item.key);
      log.write(item.key + "\n");
      ok++;
      if (ok % 100 === 0 || item.key.endsWith(".mp4") || item.key.endsWith(".mov")) {
        const pct = total ? ((bytes / total) * 100).toFixed(1) : 100;
        console.log(`${ok}/${pending.length}  ${pct}%  ${item.key}`);
      }
    } catch (err) {
      failed.push(`${item.key}  ${err.message}`);
      console.error(`失败 ${item.key}  ${err.message.split("\n")[0]}`);
    }
  });

  log.end();
  const sec = ((Date.now() - started) / 1000).toFixed(0);
  console.log(`完成 ${ok} 个，失败 ${failed.length} 个，用时 ${sec}s`);
  if (failed.length) {
    fs.writeFileSync(path.join(ROOT, "tmp", "oss-failed.txt"), failed.join("\n") + "\n");
    process.exit(1);
  }
})();
