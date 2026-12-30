const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { once } = require("node:events");
const { execFile, execFileSync } = require("node:child_process");
const run = require("node:util").promisify(execFile);
const sharp = require("sharp");
const script = path.resolve(__dirname, "../../skills/appspace-publish/scripts/publish.cjs");
const scan = require("../../skills/appspace-publish/scripts/scan.cjs");
const ff = process.env.FFMPEG_PATH || "ffmpeg";
const token = crypto.randomBytes(32).toString("hex");

test("Skill 本地归组，截图按序号排序，有歧义的素材进入待核对列表", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "appspace-scan-"));
  try {
    for (const name of [
      "图标/山行.png",
      "图标/山行.jpg",
      "商店图/山行/10.png",
      "商店图/山行/2.png",
      "拾页/icon.png",
      "拾页/截图/01.png",
      "拾页/README.md",
      "未知.png",
    ]) {
      fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      fs.writeFileSync(path.join(dir, name), "fixture");
    }
    const report = scan(dir);
    assert.equal(report.items.length, 2);
    assert.equal(report.unmatched.length, 2);
    const mountain = report.items.find((r) => r.name === "山行");
    assert.ok(mountain.review);
    assert.deepEqual(mountain.shots, ["商店图/山行/2.png", "商店图/山行/10.png"]);
    const book = report.items.find((r) => r.name === "拾页");
    assert.equal(book.doc, "拾页/README.md");
    assert.equal(book.icon, "拾页/icon.png");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Skill 从 CLI 经 HTTP 分片到作品馆，原文不外传、旧应用不变、重复运行不重发", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "appspace-api-"));
  const resource = path.join(root, "待发布");
  const manifest = path.join(root, "manifest.json");
  const config = path.join(root, "preview.env");
  const original = global.fetch;
  const objects = new Map();
  let external = 0,
    uploads = 0;
  global.fetch = async (url, opt) => {
    if (String(url).startsWith("http://127.0.0.1:")) return original(url, opt);
    if (String(url).startsWith("https://appspace-assets.oss-cn-beijing.aliyuncs.com")) {
      if (opt.method === "POST") {
        const key = opt.body.get("key");
        assert.match(key, /^resources\/uploads\/verified\//);
        assert.ok(opt.body.get("x-oss-signature"));
        objects.set(key, Buffer.from(await opt.body.get("file").arrayBuffer()));
        uploads++;
        return new Response(null, { status: 204 });
      }
      if (opt.method === "HEAD") {
        const file = objects.get(new URL(url).pathname.slice(1));
        return new Response(null, { headers: { "content-length": String(file.length) } });
      }
    }
    external++;
    throw Error("禁止外部服务");
  };
  Object.assign(process.env, {
    DB_FILE: path.join(root, "preview.db"),
    APPSPACE_PUBLISH_TOKEN: token,
    APPSPACE_BIND: "127.0.0.1",
    PORT: "0",
    ADMIN_PASSWORD: "test-local",
    KIMI_API_KEY: "",
    OSS_ACCESS_KEY_ID: "test",
    OSS_ACCESS_KEY_SECRET: "test",
  });
  const db = require("../db");
  const old = db.createApp({
    name: "旧应用",
    folder: "legacy",
    tech: "Swift",
    bundleId: "com.example.legacy",
    visible: false,
    product: { tagline: "保持旧简介" },
  });
  const before = db.getApp(old);
  const server = require("../index");
  t.after(async () => {
    global.fetch = original;
    await new Promise((done) => server.close(done));
    db.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  fs.writeFileSync(config, "APPSPACE_API_ORIGIN=" + origin + "\nAPPSPACE_PUBLISH_TOKEN=" + token);
  const base = origin + "/api/v1/publish/";
  async function post(endpoint, data, secret = token) {
    return fetch(base + endpoint, {
      method: "POST",
      headers: { Authorization: "Bearer " + secret, "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  }
  async function cli(args, code = 0) {
    const res = await run(process.execPath, [script, ...args], { windowsHide: true, timeout: 60000 }).catch((e) => e);
    assert.equal(res.code || 0, code, res.stderr || res.message);
    return JSON.parse(res.stdout);
  }
  const png = await sharp({ create: { width: 540, height: 860, channels: 3, background: "#4455bb" } })
    .png({ compressionLevel: 0 })
    .toBuffer();
  const icon = await sharp({ create: { width: 160, height: 160, channels: 4, background: "#33aa77" } })
    .png({ compressionLevel: 0 })
    .toBuffer();
  for (const name of ["拾页", "山行", "花笺", "旧应用", "坏图"]) {
    for (const folder of ["产品文档", "图标", "商店图/" + name, "录屏"])
      fs.mkdirSync(path.join(resource, folder), { recursive: true });
    if (name !== "花笺") fs.writeFileSync(path.join(resource, "图标", name + ".png"), name === "坏图" ? "bad" : icon);
    fs.writeFileSync(path.join(resource, "商店图", name, "01.png"), png);
    fs.writeFileSync(path.join(resource, "产品文档", name + ".md"), "应用名：" + name + "\n内部信息不外传。");
  }
  let video = true;
  try {
    execFileSync(ff, ["-version"], { windowsHide: true });
    execFileSync(process.env.FFPROBE_PATH || "ffprobe", ["-version"], { windowsHide: true });
  } catch {
    video = false;
    t.diagnostic("缺少 FFmpeg，跳过录屏样本");
  }
  if (video)
    execFileSync(
      ff,
      [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=duration=1:size=240x360:rate=20",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=44100:cl=stereo",
        "-t",
        "1",
        "-c:v",
        "libx264",
        "-c:a",
        "aac",
        "-metadata",
        "comment=" + "test".repeat(1500),
        path.join(resource, "录屏", "拾页.mov"),
      ],
      { windowsHide: true }
    );
  const plan = await cli(["scan", resource]);
  for (const item of plan.items)
    item.product = {
      tagline: item.name === "拾页" ? "记录书页摘录" : "测试应用简介",
      features: [{ title: "笔记", desc: "保存摘录" }],
    };
  assert.equal(plan.items.length, 5);
  fs.writeFileSync(manifest, JSON.stringify(plan));
  const args = [resource, "--manifest", manifest, "--config", config];
  const preview = await cli(["check", ...args], 2);
  assert.ok(
    preview.sharedMedia.some((group) => group.some((f) => f.name === "拾页") && group.some((f) => f.name === "山行"))
  );
  assert.deepEqual(preview.counts, { eligible: 3, needs_input: 1, skipped: 1 });
  assert.equal(uploads, 0);
  assert.equal(db.countApps(), 1);
  assert.equal((await post("check", {}, "wrong")).status, 401);
  assert.equal(
    (await post("batches", { version: 1, items: [{ name: "不可更新", target: old }] }).then((r) => r.json())).items[0]
      .status,
    "needs_input"
  );
  assert.equal(
    (await fetch(origin + "/api/admin/apps", { headers: { Authorization: "Bearer " + token } })).status,
    401
  );
  const result = await cli(["publish", ...args], 2);
  assert.deepEqual(result.counts, { published: 2, failed: 1, needs_input: 1, skipped: 1 });
  assert.equal(uploads, video ? 5 : 4);
  assert.ok(result.savedBytes > 0);
  const book = result.items.find((x) => x.name === "拾页");
  const detail = await fetch(origin + "/api/apps/" + book.folder).then((r) => r.json());
  assert.equal(detail.item.product.tagline, "记录书页摘录");
  assert.equal(!!detail.item.video, video);
  assert.equal(detail.item.shots.length, 1);
  assert.ok(detail.item.icon);
  assert.equal((await cli(["status", result.batchId, "--config", config], 2)).counts.published, 2);
  const replay = await cli(["publish", ...args], 2);
  assert.equal(replay.batchId, result.batchId);
  assert.equal(replay.reused, true);
  assert.equal(uploads, video ? 5 : 4);
  assert.equal(db.countApps(), 3);
  assert.equal(external, 0);
  assert.deepEqual(db.getApp(old), before);
  assert.ok(!JSON.stringify(result).includes("内部信息"));
  const login = await fetch(origin + "/api/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "test-local" }),
  });
  const headers = { cookie: login.headers.get("set-cookie").split(";")[0], "Content-Type": "application/json" };
  const admin = origin + "/api/admin/batches";
  const current = await fetch(admin + "/" + result.batchId, { headers }).then((r) => r.json());
  assert.ok(current.automated);
  assert.ok(Object.values(current.files).every((f) => f.kind !== "doc" && !f.path.endsWith(".md")));
  assert.equal(
    (await fetch(admin + "/" + result.batchId + "/edit", { method: "POST", headers, body: "{}" })).status,
    403
  );
  const web = await fetch(admin, { method: "POST", headers, body: "{}" }).then((r) => r.json());
  assert.equal((await post("batches/" + web.id + "/publish", {})).status, 404);
  const descriptor = { path: "icon.png", size: icon.length, sha256: "0".repeat(64) };
  const input = {
    version: 1,
    items: [
      { name: "校验测试", icon: descriptor, shots: [{ ...descriptor, path: "1.png" }], product: { tagline: "测试" } },
    ],
  };
  const first = await post("batches", input).then((r) => r.json());
  const receive = (u, offset, body) =>
    fetch(base + "batches/" + first.batchId + "/files/" + u.id + "?offset=" + offset, {
      method: "PUT",
      body,
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/octet-stream" },
    });
  await receive(first.uploads[0], 0, icon.subarray(0, 35));
  const restarted = await post("batches", input).then((r) => r.json());
  assert.equal(restarted.uploads[0].offset, 35);
  await receive(first.uploads[0], 35, icon.subarray(35));
  for (let i = 0; i < 100; i++) {
    const status = await fetch(base + "batches/" + first.batchId, {
      headers: { Authorization: "Bearer " + token },
    }).then((r) => r.json());
    if (!status.busy) {
      assert.equal(status.items[0].status, "failed");
      assert.match(status.items[0].reasons[0], /不一致/);
      break;
    }
    await new Promise((done) => setTimeout(done, 10));
  }
  assert.equal(db.countApps(), 3);
  t.diagnostic(
    "Skill 报告 " +
      JSON.stringify(result.counts) +
      "，模拟 OSS 写入 " +
      uploads +
      " 个文件，Kimi 请求 " +
      external +
      " 次"
  );
});
