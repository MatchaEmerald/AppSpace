const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Readable } = require("node:stream");
const { execFileSync } = require("node:child_process");
const sharp = require("sharp");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "appspace-publish-"));
process.env.DB_FILE = path.join(dir, "fixture.db");
const db = require("../db");
require.cache[require.resolve("../icons")] = { exports: { get: () => "", version: () => 1 } };
const catalog = require("../catalog");
const Batches = require("../batches");
const items = require("../batch-items");
const kimi = require("../kimi");
const media = require("../media");
const product = {
  tagline: "按书名整理摘录和阅读感想",
  category: "学习阅读",
  audience: "读者",
  features: [{ title: "摘录", desc: "拍照摘录" }],
  scenarios: ["读书时"],
  summary: "摘录管理工具",
  source: "doc",
};
const png = async () =>
  sharp({ create: { width: 83, height: 100, channels: 4, background: "#813422" } })
    .png({ compressionLevel: 0 })
    .toBuffer();
const uploads = [];
const storage = {
  enabled: true,
  upload: async (file, f, name) => {
    assert.equal(f.verified, true);
    assert.ok(fs.statSync(file).size < f.size);
    uploads.push(f.id);
    return "https://example.invalid/" + f.id + "/" + name;
  },
};
const generate = async (text) => ({ name: text.split(" ")[0], product, review: "" });
async function idle(service, b) {
  for (let i = 0; i < 1500; i++) {
    if (!service.busy(b) && !b.items.some((r) => r.later && b.files[r.later]?.status === "done" && !r.videoError))
      return;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw Error("任务未完成");
}
const chunk = (buf) =>
  Object.assign(Readable.from([buf]), {
    headers: { "content-type": "application/octet-stream", "content-length": String(buf.length) },
  });
async function add(service, b, entries) {
  const { accepted } = service.register(b, { files: entries.map(([path, data]) => ({ path, size: data.length })) });
  for (const [i, f] of accepted.entries()) {
    assert.ok(f, entries[i][0]);
    if (!f.offset) await service.receive(b, b.files[f.id], 0, chunk(entries[i][1]));
  }
  await idle(service, b);
}
test.after(async () => {
  db.close();
  await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 4 });
});

test("Kimi 约束输出，模型不能写入上架及媒体字段", () => {
  const x = kimi.parse(
    JSON.stringify({ ...product, review: "", name: "拾页", visible: true, icon: "external", source: "other" })
  );
  assert.deepEqual(x.product, product);
  assert.equal(x.visible, undefined);
  assert.throws(() => kimi.parse("无效"));
  assert.throws(() => kimi.parse('{"features":"bad"}'));
});

test("50 款分批接收、仅发布 46 款、补齐后重试，不修改旧作品或重复上传", async (t) => {
  const service = new Batches({ storage, generate });
  t.after(() => service.close());
  const id = db.createApp({
    name: "已下架作品",
    folder: "before",
    product,
    sortWeight: 31,
    visible: false,
    shots: ["old.png"],
    video: "old.mov",
    inReel: true,
  });
  const before = db.getApp(id);
  const b = service.create({ title: "五十款" });
  const image = await png();
  const docs = [],
    shots = [],
    icons = [];
  for (let n = 1; n <= 50; n++) {
    const name = "测试应用" + n;
    if (n !== 47) docs.push(["文档/" + name + ".md", Buffer.from(name + " 为读者整理摘录")]);
    if (n !== 48) shots.push(["商店图/" + name + "/01.png", image]);
    if (n < 49) icons.push(["图标/" + name + ".png", image]);
  }
  await add(service, b, [...docs, ...shots, ...icons]);
  assert.equal(uploads.length, 0);
  const rows = service.view(b).items;
  assert.equal(rows.length, 50);
  assert.equal(rows.filter((r) => !r.issues.length).length, 46);
  assert.equal(service.submit(b, { rows, early: true }).queued, 46);
  assert.equal(service.submit(b, { rows, early: true }).queued, 0);
  await idle(service, b);
  assert.equal(db.countApps(), 47);
  assert.equal(uploads.length, 92);
  const published = service.view(b).items.filter((row) => row.state === "published");
  assert.equal(published.length, 46);
  assert.ok(published.every((row) => row.product?.tagline === product.tagline));
  assert.equal(catalog.list(new URLSearchParams()).total, 46);
  assert.deepEqual(db.getApp(id), before);
  await add(service, b, [
    ["文档/测试应用47.md", Buffer.from("测试应用47 整理摘录")],
    ["商店图/测试应用48/2.png", image],
    ["图标/测试应用49.png", image],
    ["图标/测试应用50.png", image],
  ]);
  assert.equal(service.submit(b, { rows: service.view(b).items, early: true }).queued, 4);
  await idle(service, b);
  assert.equal(db.countApps(), 51);
  assert.equal(uploads.length, 100);
  assert.equal(new Set(uploads).size, 100);
  const a = db.getApp(b.items[0].appId);
  assert.ok(a.icon.endsWith("icon.webp"));
  assert.equal(catalog.detail(a.folder, new URLSearchParams()).item.icon, a.icon);
  assert.deepEqual(db.getApp(id), before);
  const cold = service.create({});
  await add(service, cold, [["图标/已下架作品.png", image]]);
  const [existing] = service.view(cold).items;
  assert.equal(existing.match.id, id);
  assert.equal(service.submit(cold, { rows: [existing], early: true }).queued, 0);
  assert.deepEqual(db.getApp(id), before);
  items.edit(cold, cold.items[0], {
    revision: existing.revision,
    fill: true,
    matchId: before.projectId,
    matchRevision: before.updatedAt,
  });
  assert.equal(service.submit(cold, { rows: service.view(cold).items, early: true }).queued, 1);
  await idle(service, cold);
  const filled = db.getApp(id);
  assert.ok(filled.icon);
  assert.deepEqual({ ...filled, updatedAt: before.updatedAt, icon: "" }, before);
  service.remove(cold);
  assert.deepEqual(db.getApp(id), filled);
});

test("失败隔离、分片续传、后台恢复、禁止外链绕过、发布后不覆盖修改", async (t) => {
  const root = path.join(dir, "resume");
  let service = new Batches({ storage, generate, root });
  const b = service.create({});
  const img = await png();
  const [file] = service.register(b, { files: [{ path: "图标/恢复.png", size: img.length }] }).accepted;
  const f = b.files[file.id];
  await service.receive(b, f, 0, chunk(img.subarray(0, 233)));
  await assert.rejects(service.receive(b, f, 0, chunk(img.subarray(0, 233))));
  await assert.rejects(service.store(b, f));
  service.close();
  service = new Batches({ storage, generate, root });
  t.after(() => service.close());
  const restored = service.batches.get(b.id);
  const resumed = restored.files[file.id];
  assert.equal(resumed.offset, 233);
  await service.receive(restored, resumed, 233, chunk(img.subarray(233)));
  await add(service, restored, [
    ["商店图/恢复/10.png", img],
    ["商店图/恢复/2.png", img],
    ["图标/损坏.png", Buffer.from("bad file")],
  ]);
  assert.equal(resumed.verified, true);
  const broken = Object.values(restored.files).find((f) => f.name === "损坏");
  assert.equal(broken.status, "failed");
  await assert.rejects(service.store(restored, broken));
  assert.throws(() => service.validateSingle({ icon: "https://external.invalid", visible: false }));
  const row = restored.items[0];
  assert.deepEqual(
    row.files
      .map((id) => restored.files[id])
      .filter((f) => f.kind === "shot")
      .map((f) => f.path),
    ["商店图/恢复/2.png", "商店图/恢复/10.png"]
  );
  items.edit(restored, row, { revision: row.revision, product });
  assert.equal(service.submit(restored, { rows: [row], early: true }).queued, 1);
  await idle(service, restored);
  const published = db.getApp(row.appId);
  assert.equal(db.publishItem(row.id, {}).id, published.id);
  db.setFlags([row.appId], { visible: false });
  assert.throws(() => db.attachVideo(row.id, "https://example.invalid/test.mp4"));
  assert.equal(db.getApp(row.appId).video, null);
});

test("无损图片逐像素校验，已经最小的图不允许原件直传", async () => {
  const input = path.join(dir, "src.png"),
    out = path.join(dir, "checked");
  fs.writeFileSync(input, await png());
  const r = await media.image(input, out);
  const rgba = (file) => sharp(file).ensureAlpha().raw().toBuffer();
  assert.ok((await rgba(input)).equals(await rgba(out + "." + r.ext)));
  await assert.rejects(media.image(out + "." + r.ext, out + "2"), /未减小/);
});
test("无损录屏保留时间线、视频及音频，损坏文件被拦截", async (t) => {
  const ff = process.env.FFMPEG_PATH || "ffmpeg";
  try {
    execFileSync(ff, ["-version"], { stdio: "ignore" });
  } catch {
    t.skip("未安装 FFmpeg");
    return;
  }
  const src = path.join(dir, "clip.mov");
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
      src,
    ],
    { windowsHide: true }
  );
  const out = await media.video(src, path.join(dir, "checked-video"));
  assert.equal(out.ext, "mp4");
  assert.ok(out.bytes < fs.statSync(src).size);
  fs.writeFileSync(src, "not a video");
  await assert.rejects(media.video(src, path.join(dir, "bad")));
});

test("预览前后缀匹配，手填简介优先，冲突不可直接上架", async (t) => {
  const service = new Batches({ storage, generate, root: path.join(dir, "pair") });
  t.after(() => service.close());
  const b = service.create({});
  const image = await png();
  await add(service, b, [
    ["图标/iOS_春分.png", image],
    ["商店图/春分/01.png", image],
    ["产品文档/春分.txt", Buffer.from("春分 整理阅读感想")],
  ]);
  const preview = items.aliases(b, { prefix: "iOS_" });
  assert.equal(preview.length, 1);
  assert.equal(b.items.length, 2);
  items.aliases(b, { prefix: "iOS_", apply: true, expected: preview });
  assert.equal(b.items.length, 1);
  const r = b.items[0];
  assert.equal(service.view(b).items[0].issues.length, 0);
  items.edit(b, r, { revision: r.revision, product: { ...product, tagline: "手填文案" } });
  const doc = Object.values(b.files).find((f) => f.kind === "doc");
  service.retry(b, { ids: [doc.id], rows: [] });
  await idle(service, b);
  assert.equal(service.view(b).items[0].product.tagline, "手填文案");
  await add(service, b, [["另一组图标/春分.png", image]]);
  assert.equal(service.submit(b, { rows: [r], early: true }).queued, 0);
});

test("图文先发，模拟晚到录屏，仅在校验后绑定", async (t) => {
  const service = new Batches({ storage, generate, root: path.join(dir, "delayed") });
  t.after(() => service.close());
  const b = service.create({});
  const image = await png();
  await add(service, b, [
    ["图标/晚风.png", image],
    ["商店图/晚风/01.png", image],
    ["产品文档/晚风.txt", Buffer.from("晚风 整理阅读感想")],
  ]);
  const [entry] = service.register(b, { files: [{ path: "录屏/晚风.mov", size: 5000 }] }).accepted;
  const row = b.items[0];
  assert.equal(service.submit(b, { rows: [row], early: false }).queued, 0);
  assert.equal(service.submit(b, { rows: [row], early: true }).queued, 1);
  await idle(service, b);
  assert.equal(row.later, entry.id);
  assert.equal(db.getApp(row.appId).video, null);
  const f = b.files[entry.id];
  await service.receive(b, f, 0, chunk(Buffer.alloc(f.size)));
  await idle(service, b);
  assert.equal(f.status, "failed");
  assert.equal(db.getApp(row.appId).video, null);
  assert.ok(!uploads.includes(f.id));
  const approved = "https://example.invalid/video.mp4";
  db.attachVideo(row.id, approved);
  db.attachVideo(row.id, approved);
  assert.equal(db.getApp(row.appId).video, approved);
});

test("单项上传失败不建半成品，重试复用已完成的上传", async (t) => {
  let fail = true;
  const mock = {
    enabled: true,
    upload: async (file, f, name) => {
      if (f.kind === "shot" && fail) throw new db.InputError("模拟 OSS 失败");
      return storage.upload(file, f, name);
    },
  };
  const service = new Batches({ storage: mock, generate, root: path.join(dir, "retry") });
  t.after(() => service.close());
  const b = service.create({});
  const image = await png(),
    before = db.countApps();
  await add(service, b, [
    ["图标/明月.png", image],
    ["商店图/明月/01.png", image],
    ["产品文档/明月.txt", Buffer.from("明月 阅读工具")],
  ]);
  const r = b.items[0];
  const icon = Object.values(b.files).find((f) => f.kind === "icon");
  service.submit(b, { rows: [r], early: true });
  await idle(service, b);
  assert.equal(db.countApps(), before);
  assert.match(r.failed, /模拟 OSS/);
  fail = false;
  service.submit(b, { rows: [r], early: true });
  await idle(service, b);
  assert.equal(db.countApps(), before + 1);
  assert.equal(uploads.filter((id) => id === icon.id).length, 1);
});
