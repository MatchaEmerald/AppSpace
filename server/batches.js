const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { randomUUID, createHash } = require("node:crypto");
const execFile = require("node:util").promisify(require("node:child_process").execFile);
const db = require("./db");
const { InputError } = db;
const items = require("./batch-items");
const media = require("./media");
const kimi = require("./kimi");
const oss = require("./oss");

const CHUNK = 768 * 1024;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const message = (e) => (e.message || "操作失败").slice(0, 250);
const types = { webp: "image/webp", png: "image/png", mp4: "video/mp4", webm: "video/webm" };
async function digest(file) {
  const hash = createHash("sha256");
  for await (const c of fs.createReadStream(file)) hash.update(c);
  return hash.digest("hex");
}
const requireValue = (value, msg = "参数不正确", code = 400) => {
  if (!value) throw new InputError(msg, code);
  return value;
};

class Batches {
  constructor({
    storage = oss,
    generate = kimi.generate,
    root = path.join(path.dirname(db.DB_FILE), "batch-work"),
  } = {}) {
    this.root = root;
    this.storage = storage;
    this.generate = generate;
    this.batches = new Map();
    this.active = new Set();
    this.lanes = { doc: 0, image: 0, video: 0, publish: 0 };
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    this.sql = new DatabaseSync(path.join(root, "jobs.db"));
    this.sql.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS assets(id TEXT PRIMARY KEY,batch TEXT NOT NULL,data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS assets_batch ON assets(batch);
      CREATE TABLE IF NOT EXISTS verified(url TEXT PRIMARY KEY,kind TEXT NOT NULL);`);
    this.job = this.sql.prepare("INSERT OR REPLACE INTO jobs VALUES (?,?)");
    this.asset = this.sql.prepare("INSERT OR REPLACE INTO assets VALUES (?,?,?)");
    for (const { data } of this.sql.prepare("SELECT data FROM jobs").all()) {
      const b = JSON.parse(data);
      b.files = {};
      for (const row of this.sql.prepare("SELECT data FROM assets WHERE batch=?").all(b.id)) {
        const f = JSON.parse(row.data);
        if (f.status === "working") f.status = "queued";
        if (f.status === "waiting") {
          const src = this.source(f);
          f.offset = fs.existsSync(src) ? fs.statSync(src).size : 0;
          if (f.offset === f.size) f.status = "queued";
        }
        b.files[f.id] = f;
      }
      this.batches.set(b.id, b);
    }
    this.expire();
    this.timer = setInterval(() => this.expire(), 3600000).unref();
    this.kick();
  }
  close() {
    clearInterval(this.timer);
    this.closed = true;
    this.sql.close();
  }
  source(f) {
    return path.join(this.root, f.id + ".src");
  }
  output(f) {
    return path.join(this.root, f.id + "." + f.ext);
  }
  save(b) {
    b.changed = Date.now();
    const { files, ...body } = b;
    this.job.run(b.id, JSON.stringify(body));
  }
  file(b, f) {
    this.asset.run(f.id, b.id, JSON.stringify(f));
  }
  expire() {
    for (const b of this.batches.values()) {
      if (Date.now() - b.changed < (b.single ? 1 : 14) * 86400000) continue;
      if (this.busy(b)) continue;
      this.remove(b);
    }
  }
  busy(b) {
    return (
      Object.values(b.files).some((f) => this.active.has(f.id) || ["working", "queued"].includes(f.status)) ||
      b.items.some((r) => r.state === "queued" || this.active.has(r.id))
    );
  }
  remove(b) {
    requireValue(!this.busy(b), "请等待当前处理完成后清理");
    this.batches.delete(b.id);
    this.sql.prepare("DELETE FROM jobs WHERE id=?").run(b.id);
    this.sql.prepare("DELETE FROM assets WHERE batch=?").run(b.id);
    for (const f of Object.values(b.files)) {
      for (const ext of ["src", "txt", ...Object.keys(types)])
        fs.promises.unlink(path.join(this.root, f.id + "." + ext)).catch(() => {});
    }
  }
  create({ title, single }, prepared) {
    const b = {
      id: randomUUID(),
      created: Date.now(),
      title: String(title || "新批次")
        .trim()
        .slice(0, 80),
      single: !!single,
      items: [],
      files: {},
    };
    if (prepared) {
      b.automation = prepared.automation;
      b.items = prepared.items;
      b.files = prepared.files;
      this.sql.exec("BEGIN");
      try {
        this.save(b);
        for (const f of Object.values(b.files)) this.file(b, f);
        this.sql.exec("COMMIT");
      } catch (e) {
        this.sql.exec("ROLLBACK");
        throw e;
      }
    } else this.save(b);
    this.batches.set(b.id, b);
    return b;
  }
  register(b, { files = [], records = [], to }) {
    requireValue(
      Array.isArray(files) && files.length <= 2500 && files.every((f) => f && typeof f === "object"),
      "一次最多登记 2500 个文件"
    );
    const target =
      to &&
      requireValue(
        b.items.find((r) => r.id === to && !r.state),
        "应用不可编辑"
      );
    if (!b.single) items.importRecords(b, records);
    const known = new Map(Object.values(b.files).map((f) => [JSON.stringify([f.path, f.size, f.mtime, f.kind]), f]));
    const accepted = [];
    const created = [];
    for (const raw of files) {
      const meta = items.describe(raw);
      if (!meta || (b.single && meta.kind === "doc")) {
        accepted.push(null);
        continue;
      }
      const key = JSON.stringify([meta.path, meta.size, meta.mtime, meta.kind]);
      let f = known.get(key);
      if (!f) {
        f = { ...meta, id: randomUUID(), offset: 0, status: "waiting" };
        known.set(key, f);
        b.files[f.id] = f;
        created.push(f);
        if (target) {
          target.files.push(f.id);
          target.revision++;
        } else if (!b.single) items.bind(b, f);
      }
      accepted.push({ id: f.id, offset: f.offset });
    }
    this.sql.exec("BEGIN");
    try {
      this.save(b);
      for (const f of created) this.file(b, f);
      this.sql.exec("COMMIT");
    } catch (e) {
      this.sql.exec("ROLLBACK");
      throw e;
    }
    return { accepted, chunk: CHUNK };
  }
  async receive(b, f, offset, req) {
    requireValue(req.headers["content-type"] === "application/octet-stream", "需要二进制分片", 415);
    const size = Number(req.headers["content-length"]);
    requireValue(
      Number.isInteger(size) && size > 0 && size <= CHUNK && offset + size <= f.size,
      "分片大小不正确",
      413
    );
    requireValue(
      !this.active.has(f.id) && offset === f.offset && f.status === "waiting",
      "分片位置已变化，请重新选择文件续传",
      409
    );
    this.active.add(f.id);
    try {
      const chunks = [];
      let n = 0;
      for await (const chunk of req) {
        n += chunk.length;
        requireValue(n <= size);
        chunks.push(chunk);
      }
      requireValue(n === size, "分片不完整");
      const dest = this.source(f);
      if (offset) await fs.promises.truncate(dest, offset);
      await fs.promises.writeFile(dest, Buffer.concat(chunks), { flag: offset ? "a" : "w", mode: 0o600 });
      f.offset += size;
      if (f.offset === f.size) {
        f.status = "queued";
        this.file(b, f);
        this.save(b);
      }
      return { offset: f.offset };
    } finally {
      this.active.delete(f.id);
      this.kick();
    }
  }
  kick() {
    if (this.scheduled || this.closed) return;
    this.scheduled = true;
    setImmediate(() => {
      this.scheduled = false;
      if (!this.closed) this.pump();
    });
  }
  schedule(lane, id, task) {
    const limit = { doc: 2, image: 2, video: 1, publish: 3 }[lane];
    if (this.lanes[lane] >= limit || this.active.has(id)) return;
    this.active.add(id);
    this.lanes[lane]++;
    task()
      .catch((err) => console.error("批次任务异常", message(err)))
      .finally(() => {
        this.active.delete(id);
        this.lanes[lane]--;
        this.kick();
      });
  }
  pump() {
    for (const b of this.batches.values()) {
      for (const f of Object.values(b.files)) {
        if (f.status === "queued")
          this.schedule(["doc", "video"].includes(f.kind) ? f.kind : "image", f.id, () => this.process(b, f));
      }
      for (const row of b.items) {
        if (row.state === "queued") this.schedule("publish", row.id, () => this.publish(b, row));
        if (row.state === "published" && row.later && !row.videoError) {
          const f = b.files[row.later];
          if (f?.status === "done") this.schedule("publish", row.id, () => this.attach(b, row, f));
        }
      }
    }
  }
  async process(b, f) {
    f.status = "working";
    const src = this.source(f);
    try {
      f.digest = await digest(src);
      if (f.expectedDigest && f.digest !== f.expectedDigest) throw Error("文件与清单不一致，请核对原文件");
      if (f.kind === "doc") {
        const { stdout } = await execFile(
          process.execPath,
          ["--max-old-space-size=256", path.join(__dirname, "doc-text.js"), src, f.format],
          {
            timeout: 35000,
            windowsHide: true,
            maxBuffer: 500000,
            env: { SystemRoot: process.env.SystemRoot || "", PATH: process.env.PATH },
          }
        );
        const { text, bundleId, app } = JSON.parse(stdout);
        f.bundleId = bundleId;
        f.app = app;
        await fs.promises.writeFile(path.join(this.root, f.id + ".txt"), text);
        const cached = Object.values(b.files).find(
          (x) => x !== f && x.kind === "doc" && x.ai && x.digest === f.digest
        );
        f.ai = cached?.ai || (await this.generate(text));
      } else {
        const same = Object.values(b.files).find(
          (x) => x !== f && x.digest === f.digest && x.verified && x.kind !== "doc"
        );
        if (same) {
          Object.assign(f, { ext: same.ext, bytes: same.bytes, method: same.method });
          await fs.promises.copyFile(this.output(same), this.output(f));
        } else {
          const run = f.kind === "video" ? media.video : media.image;
          Object.assign(f, await run(src, path.join(this.root, f.id)));
        }
        f.outputDigest = await digest(this.output(f));
        f.verified = true;
      }
      f.status = "done";
      f.error = "";
    } catch (e) {
      f.status = "failed";
      f.error = e.cmd ? "无法读取文档，请检查文件类型、正文和大小" : message(e).replaceAll(this.root, "临时区");
    }
    this.file(b, f);
    const row = b.items.find((r) => r.files.includes(f.id));
    if (row && !row.state && f.kind === "doc") {
      if (
        f.bundleId &&
        !row.bundleId &&
        !row.manual &&
        row.files.filter((id) => b.files[id].kind === "doc").length === 1
      )
        row.bundleId = f.bundleId;
      row.revision++;
    }
    this.save(b);
  }
  async store(b, f, position = 1) {
    requireValue(
      f && f.status === "done" && f.verified && f.kind !== "doc" && f.bytes < f.size,
      "素材未通过无损校验"
    );
    const name = (f.kind === "shot" ? String(position).padStart(3, "0") : f.kind) + "." + f.ext;
    if (f.url && f.filename === name) return f.url;
    requireValue(this.storage.enabled, "未配置 OSS");
    requireValue(f.outputDigest && (await digest(this.output(f))) === f.outputDigest, "临时文件发生变化，已阻止上传");
    for (let n = 0; ; n++) {
      try {
        f.url = await this.storage.upload(this.output(f), f, name);
        f.filename = name;
        this.sql.prepare("INSERT OR IGNORE INTO verified VALUES (?,?)").run(f.url, f.kind);
        this.file(b, f);
        return f.url;
      } catch (e) {
        if (n === 2 || e instanceof InputError) throw e;
        await wait((n + 1) * 1000);
      }
    }
  }
  submit(b, { rows, early }) {
    requireValue(this.storage.enabled, "服务端未配置 OSS", 503);
    requireValue(Array.isArray(rows) && rows.length, "请选择作品");
    let queued = 0;
    for (const sel of rows) {
      const row = b.items.find((r) => r.id === sel?.id);
      if (!row || row.state || row.revision !== sel.revision) continue;
      const x = items.inspect(b, row);
      if (
        x.issues.length ||
        x.pending.length ||
        ((!early || row.target) && x.selectedVideo && x.videoStatus !== "done")
      )
        continue;
      row.state = "queued";
      row.failed = "";
      row.later = early && x.selectedVideo && x.videoStatus !== "done" && !row.target ? x.selectedVideo.id : "";
      row.early = !!early;
      queued++;
    }
    this.save(b);
    this.kick();
    return { queued };
  }
  async publish(b, row) {
    try {
      const x = items.inspect(b, row);
      const receipt = db.publication(row.id);
      if (receipt) {
        row.state = "published";
        row.appId = receipt.app_id;
        return;
      }
      requireValue(!x.issues.length && !x.pending.length, "作品信息变化，请重新核对");
      const input = { ...row, product: x.product, shots: [], video: "", icon: "" };
      for (const f of x.required) {
        if (f.kind === "icon") input.icon = await this.store(b, f);
        else input.shots.push(await this.store(b, f, input.shots.length + 1));
      }
      if (!row.later && x.selectedVideo) {
        try {
          input.video = await this.store(b, x.selectedVideo);
        } catch (e) {
          if (!row.early || row.target) throw e;
          row.later = x.selectedVideo.id;
          row.videoError = message(e);
        }
      }
      const result = db.publishItem(row.id, input, row.target);
      row.state = "published";
      row.appId = result.id;
    } catch (e) {
      row.state = "";
      row.failed = message(e);
    } finally {
      this.save(b);
    }
  }
  async attach(b, row, f) {
    try {
      const url = await this.store(b, f);
      db.attachVideo(row.id, url);
      row.later = "";
    } catch (e) {
      row.videoError = message(e);
    }
    this.save(b);
  }
  retry(b, { ids, rows }) {
    requireValue(Array.isArray(ids) && Array.isArray(rows));
    for (const f of Object.values(b.files)) {
      if (!ids.includes(f.id) || this.active.has(f.id)) continue;
      if (
        f.status === "failed" ||
        (f.kind === "doc" && f.status === "done" && !b.items.some((r) => r.state && r.files.includes(f.id)))
      ) {
        f.status = "queued";
        delete f.ai;
        f.error = "";
        this.file(b, f);
      }
    }
    for (const r of b.items) if (rows.includes(r.id) && r.later) r.videoError = "";
    this.save(b);
    this.kick();
    return { ok: true };
  }
  view(b) {
    const details = b.items.map((r) => {
      if (r.state) {
        const product = r.product || r.files.map((id) => b.files[id]).find((f) => f.kind === "doc")?.ai?.product;
        return { ...r, product };
      }
      const { issues, pending, product, review, match, videoStatus } = items.inspect(b, r);
      const generated = r.product
        ? r.files.map((id) => b.files[id]).find((f) => f.kind === "doc")?.ai?.product
        : null;
      return { ...r, issues, pending, review, match, videoStatus, product, generated };
    });
    const files = {};
    for (const f of Object.values(b.files)) {
      const { ai, digest, outputDigest, ...publicFile } = f;
      files[f.id] = publicFile;
    }
    return { id: b.id, title: b.title, items: details, files, busy: this.busy(b), automated: !!b.automation };
  }
  validateSingle(a, previous) {
    requireValue(a && typeof a === "object" && (!a.shots || Array.isArray(a.shots)), "作品资料格式错误");
    const check = (kind, value, old) => {
      if (!value || old.includes(value)) return;
      requireValue(
        typeof value === "string" &&
          this.sql.prepare("SELECT 1 FROM verified WHERE url=? AND kind=?").get(value, kind),
        "新增素材必须通过后台无损处理，请使用上传按钮"
      );
    };
    for (const v of a.shots || []) check("shot", v, previous?.shots || []);
    check("icon", a.icon, [previous?.icon]);
    check("video", a.video, [previous?.video]);
    if (
      a.visible !== false &&
      (!previous?.visible ||
        (previous.shots.length && !a.shots?.length) ||
        (previous.product?.tagline && !a.product?.tagline?.trim()) ||
        (previous.icon && !a.icon))
    ) {
      requireValue(
        a.shots?.length && a.product?.tagline?.trim() && (a.icon || (previous && require("./icons").get(a.folder))),
        "上架需要图标、至少一张截图和一句话介绍"
      );
    }
  }
}
Batches.CHUNK = CHUNK;
module.exports = Batches;
