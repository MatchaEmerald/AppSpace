"use strict";
const { createHash, randomUUID, timingSafeEqual } = require("node:crypto");
const Batches = require("./batches");
const items = require("./batch-items");
const { InputError } = require("./db");

function check(ok, message, status) {
  if (!ok) throw new InputError(message, status);
}
function fields(obj, allowed, label) {
  check(obj && typeof obj === "object" && !Array.isArray(obj), label + " 必须为对象");
  for (const key of Object.keys(obj)) check(allowed.includes(key), label + " 不支持字段 " + key.slice(0, 60));
}
function str(value = "", max = 200) {
  check(typeof value === "string" && value.length <= max && !value.includes("\0"), "文本字段格式错误或过长");
  return value.trim();
}
function product(p) {
  check(p?.tagline, "缺少简介");
  fields(p, ["tagline", "summary", "category", "audience", "features", "scenarios"], "产品资料");
  const tagline = str(p.tagline, 120);
  check(tagline, "缺少简介");
  const features = p.features ?? [],
    scenarios = p.scenarios ?? [];
  check(
    Array.isArray(features) && features.length <= 12 && Array.isArray(scenarios) && scenarios.length <= 12,
    "功能和场景应各为最多 12 项的数组"
  );
  return {
    tagline,
    summary: str(p.summary, 1600),
    category: str(p.category, 60),
    audience: str(p.audience, 300),
    source: "doc",
    features: features.map((f) => {
      fields(f, ["title", "desc"], "功能");
      const title = str(f.title, 100);
      check(title, "缺少功能名称");
      return { title, desc: str(f.desc, 400) };
    }),
    scenarios: scenarios.map((x) => str(x, 300)).filter(Boolean),
  };
}
function media(m, kind) {
  fields(m, ["path", "size", "sha256"], "媒体");
  const path = str(m.path, 700);
  check(
    path && !/[:\\\x00-\x1f]/.test(path) && !path.split("/").some((x) => !x || x === "." || x === ".."),
    "请使用相对媒体路径"
  );
  check(typeof m.sha256 === "string" && /^[0-9a-f]{64}$/.test(m.sha256), "缺少正确的 SHA-256");
  const meta = items.describe({ kind, path, size: m.size });
  check(meta, "不支持的格式或文件大小 " + path);
  return { ...meta, id: randomUUID(), expectedDigest: m.sha256, offset: 0, status: "waiting" };
}
const normal = (s) => s.normalize("NFKC").toLowerCase();
function prepare(data) {
  fields(data, ["version", "title", "items"], "清单");
  check(data.version === 1, "仅支持 version=1");
  const title = str(data.title, 70);
  check(Array.isArray(data.items) && data.items.length > 0 && data.items.length <= 500, "一批需要 1 至 500 款应用");
  const files = {},
    accepted = [],
    skipped = [],
    candidates = [],
    counts = new Map();
  for (const [index, x] of data.items.entries()) {
    let name = "";
    try {
      name = str(x?.name);
      check(name, "缺少应用名");
      fields(
        x,
        [
          "name",
          "folder",
          "bundleId",
          "tech",
          "group",
          "product",
          "icon",
          "shots",
          "video",
          "storeListShots",
          "review",
        ],
        "应用"
      );
      const tech = str(x.tech, 20);
      check(["", "Swift", "OC", "Flutter", "RN", "Other"].includes(tech), "技术栈不支持");
      const row = items.makeItem(name, {
        folder: str(x.folder),
        bundleId: str(x.bundleId),
        group: str(x.group, 100),
        tech,
      });
      check(/^(?!\.{1,2}$)[\w.-]{1,200}$/.test(row.folder), "项目目录格式不正确");
      row.index = index;
      const keys = ["name", "folder", "bundleId"].filter((k) => row[k]).map((k) => k + "=" + normal(row[k]));
      for (const key of keys) counts.set(key, (counts.get(key) || 0) + 1);
      candidates.push({ x, row, keys });
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
      skipped.push({ index, name, status: "needs_input", reasons: [e.message] });
    }
  }
  for (const { x, row, keys } of candidates) {
    const { index, name } = row;
    if (items.existing(row).length) {
      skipped.push({ index, name, status: "skipped", reasons: ["已有同名、同目录或同 Bundle ID 作品"] });
      continue;
    }
    const reasons = [];
    if (keys.some((key) => counts.get(key) > 1)) reasons.push("批内重名、同目录或 Bundle ID 冲突");
    try {
      const review = str(x.review, 500);
      if (review) reasons.push(review);
      else {
        if (!x.icon) reasons.push("缺图标");
        if (!Array.isArray(x.shots) || !x.shots.length) reasons.push("缺截图");
        if (!x.product?.tagline) reasons.push("缺简介");
      }
      if (!reasons.length) {
        row.product = product(x.product);
        row.storeListShots = x.storeListShots ?? [];
        check(
          Array.isArray(row.storeListShots) &&
            row.storeListShots.every((i) => Number.isInteger(i) && i >= 1 && i <= x.shots.length),
          "价目页序号超出截图范围"
        );
        const assets = [media(x.icon, "icon"), ...x.shots.map((m) => media(m, "shot"))];
        if (x.video) assets.push(media(x.video, "video"));
        check(new Set(assets.map((f) => f.path)).size === assets.length, "同一应用重复引用同一文件");
        for (const f of assets) {
          files[f.id] = f;
          row.files.push(f.id);
        }
        accepted.push(row);
      }
    } catch (e) {
      if (!(e instanceof InputError)) throw e;
      reasons.push(e.message);
    }
    if (reasons.length) skipped.push({ index, name, status: "needs_input", reasons });
  }
  check(Object.keys(files).length <= 2500, "一批最多 2500 份媒体，请拆分");
  return { title: "Skill · " + (title || "批量上架"), items: accepted, files, automation: { skipped } };
}
function summarize(rows) {
  const counts = {};
  for (const r of rows) counts[r.status] = (counts[r.status] || 0) + 1;
  return { total: rows.length, counts, items: rows.sort((a, b) => a.index - b.index) };
}
function result(service, b) {
  const uploads = [];
  let savedBytes = 0;
  const rows = b.items.map((row) => {
    const app = {
      index: row.index,
      name: row.name,
      folder: row.folder,
      tagline: row.product.tagline,
      reasons: [],
      warnings: [],
    };
    const assets = row.files.map((id) => b.files[id]);
    for (const f of assets) {
      if (f.verified) savedBytes += f.size - f.bytes;
      if (f.error) (f.kind === "video" ? app.warnings : app.reasons).push(f.path + " · " + f.error);
    }
    if (row.videoError) app.warnings.push(row.videoError);
    if (row.state === "published") {
      app.href = "/#/app/" + encodeURIComponent(row.folder);
      app.status = "published";
      if (row.later && !app.warnings.length) app.warnings.push("录屏仍在处理");
    } else if (row.state === "queued") app.status = "publishing";
    else if (items.existing(row).length) {
      app.status = "skipped";
      app.reasons.push("库中已存在，跳过");
    } else if (row.failed || app.reasons.length) {
      if (row.failed) app.reasons.push(row.failed);
      app.status = "failed";
    } else if (assets.some((f) => f.status === "waiting")) {
      app.status = "uploading";
      for (const f of assets.filter((f) => f.status === "waiting"))
        uploads.push({ id: f.id, path: f.path, size: f.size, sha256: f.expectedDigest, offset: f.offset });
    } else if (assets.some((f) => ["working", "queued"].includes(f.status))) app.status = "processing";
    else {
      const { issues, pending } = items.inspect(b, row);
      app.reasons.push(...issues, ...pending);
      app.status = app.reasons.length ? "needs_input" : "ready";
    }
    return app;
  });
  return {
    version: 1,
    batchId: b.id,
    busy: service.busy(b),
    chunkBytes: Batches.CHUNK,
    uploads,
    savedBytes,
    ...summarize([...b.automation.skipped, ...rows]),
  };
}
module.exports = function publishAPI(service, token = process.env.APPSPACE_PUBLISH_TOKEN || "") {
  const secret = Buffer.from("Bearer " + token);
  return async function route(req, res, pathname, params, read, send) {
    check(token.length >= 32, "未启用 Skill 上架接口", 503);
    const header = Buffer.from(req.headers.authorization || "");
    check(header.length === secret.length && timingSafeEqual(header, secret), "发布凭证不正确", 401);
    const ok = (value) => send(res, 200, value);
    const path = pathname.slice("/api/v1/publish/".length);
    if (req.method === "POST" && (path === "check" || path === "batches")) {
      const body = await read(req);
      const prepared = prepare(body);
      const { skipped } = prepared.automation;
      if (path === "check")
        return ok({
          version: 1,
          oss: service.storage.enabled,
          ...summarize([
            ...skipped,
            ...prepared.items.map(({ index, name }) => ({ index, name, status: "eligible", reasons: [] })),
          ]),
        });
      const key = createHash("sha256").update(JSON.stringify(body.items)).digest("hex");
      const existing = [...service.batches.values()].find((b) => b.automation?.key === key);
      if (existing) return ok({ ...result(service, existing), reused: true });
      if (!prepared.items.length)
        return ok({ version: 1, batchId: null, uploads: [], busy: false, ...summarize(skipped) });
      check(service.storage.enabled, "服务端未配置 OSS", 503);
      prepared.automation.key = key;
      const batch = service.create({ title: prepared.title }, prepared);
      return ok(result(service, batch));
    }
    const match = /^batches\/([a-f0-9-]+)(?:\/(publish|files\/([a-f0-9-]+)))?$/.exec(path);
    const b = match && service.batches.get(match[1]);
    check(b?.automation, "未找到 Skill 批次，可能已过期", 404);
    if (req.method === "GET" && !match[2]) return ok(result(service, b));
    if (req.method === "PUT" && match[3]) {
      const file = b.files[match[3]];
      check(file, "找不到媒体", 404);
      const offset = params.get("offset");
      check(offset !== null && /^\d+$/.test(offset), "需要分片偏移量");
      return ok(await service.receive(b, file, Number(offset), req));
    }
    if (req.method === "POST" && match[2] === "publish") {
      const body = await read(req);
      fields(body, ["retry"], "提交");
      check(body.retry === undefined || typeof body.retry === "boolean", "retry 应为布尔值");
      const rows = b.items.filter(
        (row) =>
          !row.state &&
          !row.target &&
          (!row.failed || body.retry) &&
          row.files.every((id) => ["done", "failed"].includes(b.files[id].status))
      );
      if (rows.length) service.submit(b, { rows, early: true });
      return ok(result(service, b));
    }
    throw new InputError("不支持此操作", 405);
  };
};
