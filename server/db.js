const fs = require("fs");
const path = require("path");
const { createHash } = require("crypto");
const products = require("./products");
const picks = require("./spotlight");

// node:sqlite 在 Node 24 仍标记为实验特性，加载时会打印一条警告
const emitWarning = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/.test(String(w)) ? undefined : emitWarning.call(process, w, ...rest));
let DatabaseSync;
try {
  ({ DatabaseSync } = require("node:sqlite"));
} catch {
  console.error(`当前 Node ${process.version} 不支持内置 SQLite，请升级到 Node 22.13 或更高版本`);
  process.exit(1);
}
process.emitWarning = emitWarning;

const ROOT = path.resolve(__dirname, "..");
const DB_FILE = process.env.DB_FILE ? path.resolve(ROOT, process.env.DB_FILE) : path.join(ROOT, "data", "appspace.db");
const TECHS = ["Swift", "OC", "Flutter", "RN", "Other", ""];

fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
const db = new DatabaseSync(DB_FILE);

db.exec(`
  PRAGMA busy_timeout = 5000;
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS apps (
    id               INTEGER PRIMARY KEY,
    folder           TEXT    NOT NULL UNIQUE,
    name             TEXT    NOT NULL,
    bundle_id        TEXT    NOT NULL DEFAULT '',
    tech             TEXT    NOT NULL DEFAULT '',
    grp              TEXT    NOT NULL DEFAULT '',
    repo_url         TEXT    NOT NULL DEFAULT '',
    csv_url          TEXT    NOT NULL DEFAULT '',
    local_path       TEXT    NOT NULL DEFAULT '',
    project_id       TEXT    NOT NULL,
    store_list_shots TEXT,
    visible          INTEGER NOT NULL DEFAULT 1,
    in_reel          INTEGER NOT NULL DEFAULT 0,
    sort_weight      INTEGER NOT NULL DEFAULT 0,
    created_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS media (
    id       INTEGER PRIMARY KEY,
    app_id   INTEGER NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
    type     TEXT    NOT NULL CHECK (type IN ('shot', 'video')),
    path     TEXT    NOT NULL,
    position INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS media_by_app ON media(app_id, type, position);

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT    PRIMARY KEY,
    expires_at INTEGER NOT NULL
  );
`);

class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function tx(fn, write = true) {
  db.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

const parseJSON = (s, fallback) => {
  if (s == null) return fallback;
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
};

// 保留旧版推荐列表同权重时的视频、截图优先规则。列表与全局移位使用同一顺序。
const GLOBAL_ORDER = `sort_weight DESC,
  EXISTS (SELECT 1 FROM media m WHERE m.app_id = a.id AND m.type = 'video') DESC,
  EXISTS (SELECT 1 FROM media m WHERE m.app_id = a.id AND m.type = 'shot') DESC, a.id`;

function allocateCode(folder) {
  const exists = db.prepare("SELECT 1 FROM apps WHERE project_id = ?");
  for (let attempt = 0; ; attempt++) {
    const code = createHash("sha256").update(folder + ":" + attempt).digest("hex").slice(0, 8).toUpperCase();
    if (!exists.get(code)) return code;
  }
}

function initializeReel() {
  db.exec(`UPDATE apps SET in_reel = 1 WHERE id IN (
    SELECT a.id FROM apps a WHERE visible = 1 AND EXISTS (
      SELECT 1 FROM media WHERE app_id = a.id AND type = 'video'
    ) ORDER BY ${GLOBAL_ORDER} LIMIT 20)`);
}

tx(() => {
  products.createTables(db);
  const columns = db.prepare("PRAGMA table_info(apps)").all().map((c) => c.name);
  if (!columns.includes("icon")) db.exec("ALTER TABLE apps ADD COLUMN icon TEXT NOT NULL DEFAULT ''");
  db.exec(`CREATE TABLE IF NOT EXISTS batch_publications (
    item TEXT PRIMARY KEY, app_id INTEGER NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
    revision TEXT NOT NULL
  )`);
  if (!columns.includes("spotlight_position")) {
    db.exec(`ALTER TABLE apps ADD COLUMN spotlight_position INTEGER CHECK (spotlight_position BETWEEN 1 AND ${picks.LIMIT})`);
  }
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS apps_spotlight_position ON apps(spotlight_position) WHERE spotlight_position IS NOT NULL");
  if (columns.includes("product")) {
    for (const row of db.prepare("SELECT id, folder, product FROM apps WHERE product IS NOT NULL").all()) {
      try {
        const p = JSON.parse(row.product);
        products.validate(p, Error);
        products.write(db, row.id, p);
      } catch (err) {
        throw new Error(`作品 ${row.folder} 迁移失败：${err.message}`, { cause: err });
      }
    }
    db.exec("ALTER TABLE apps DROP COLUMN product");
  }
  if (!columns.includes("project_id")) {
    db.exec("ALTER TABLE apps ADD COLUMN project_id TEXT NOT NULL DEFAULT ''");
    const assign = db.prepare("UPDATE apps SET project_id = ? WHERE id = ?");
    for (const row of db.prepare("SELECT id, folder FROM apps ORDER BY id").all()) {
      assign.run(allocateCode(row.folder), row.id);
    }
  }
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS apps_project_id ON apps(project_id)");
  if (columns.includes("featured")) {
    db.exec("ALTER TABLE apps RENAME COLUMN featured TO in_reel");
    db.exec("UPDATE apps SET in_reel = 0 WHERE NOT EXISTS (SELECT 1 FROM media WHERE app_id = apps.id AND type = 'video')");
    if (!db.prepare("SELECT 1 FROM apps WHERE in_reel = 1 LIMIT 1").get()) initializeReel();
  }
});

function mediaByApp(appId) {
  const sql = "SELECT app_id, type, path FROM media" + (appId ? " WHERE app_id = ?" : "") + " ORDER BY app_id, type, position";
  const rows = appId ? db.prepare(sql).all(appId) : db.prepare(sql).all();
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.app_id)) map.set(r.app_id, { shots: [], video: null });
    const m = map.get(r.app_id);
    if (r.type === "shot") m.shots.push(r.path);
    else if (!m.video) m.video = r.path;
  }
  return map;
}

const EMPTY_MEDIA = { shots: [], video: null };

// 与 cloned-ios-apps.json 中单条记录的结构一致；internal 为 true 时带上仓库、本地路径等内部字段
function toItem(row, media, product, internal) {
  const { shots, video } = media || EMPTY_MEDIA;
  const item = {
    projectId: row.project_id,
    ...(row.icon ? { icon: row.icon } : {}),
    name: row.name,
    folder: row.folder,
    bundleId: row.bundle_id,
    tech: row.tech,
    group: row.grp,
  };
  if (internal) Object.assign(item, { csvUrl: row.csv_url, repoUrl: row.repo_url, localPath: row.local_path });
  Object.assign(item, {
    storeScreenshots: shots,
    demoRecording: video,
    demoPoster: video && shots.length ? shots[0] : null,
    product: product || null,
  });
  const listShots = parseJSON(row.store_list_shots, null);
  if (listShots) item.storeListShots = listShots;
  if (row.spotlight_position != null) item.spotlightPosition = row.spotlight_position;
  item.inReel = !!row.in_reel;
  item.sortWeight = row.sort_weight;
  if (internal) item.visible = !!row.visible;
  return item;
}

function lastUpdated() {
  return db.prepare("SELECT max(updated_at) AS t FROM apps").get().t || new Date().toISOString();
}

function listPublic() {
  const rows = db.prepare(`SELECT * FROM apps a WHERE visible = 1 ORDER BY ${GLOBAL_ORDER}`).all();
  const media = mediaByApp();
  const details = products.read(db);
  const items = rows.map((r) => toItem(r, media.get(r.id), details.get(r.id), false));
  return { generatedAt: lastUpdated(), count: items.length, items };
}

function exportAll() {
  const rows = db.prepare("SELECT * FROM apps ORDER BY id").all();
  const media = mediaByApp();
  const details = products.read(db);
  const items = rows.map((r) => toItem(r, media.get(r.id), details.get(r.id), true));
  return { generatedAt: lastUpdated(), count: items.length, items };
}

function listAdmin() {
  const rows = db
    .prepare(
      `SELECT a.id, a.project_id, a.folder, a.name, a.icon, a.bundle_id, a.tech, a.grp, a.visible, a.in_reel, a.sort_weight, a.updated_at,
              p.tagline,
              (SELECT count(*) FROM media m WHERE m.app_id = a.id AND m.type = 'shot')  AS shots,
              (SELECT count(*) FROM media m WHERE m.app_id = a.id AND m.type = 'video') AS videos
       FROM apps a LEFT JOIN products p ON p.app_id = a.id ORDER BY ${GLOBAL_ORDER}`
    )
    .all();
  return rows.map((r) => ({
    id: r.id,
    projectId: r.project_id,
    icon: r.icon,
    folder: r.folder,
    name: r.name,
    bundleId: r.bundle_id,
    tech: r.tech,
    group: r.grp,
    tagline: r.tagline || "",
    shots: r.shots,
    hasVideo: r.videos > 0,
    visible: !!r.visible,
    inReel: !!r.in_reel,
    sortWeight: r.sort_weight,
    updatedAt: r.updated_at,
  }));
}

function getApp(id) {
  const row = db.prepare("SELECT * FROM apps WHERE id = ?").get(id);
  if (!row) return null;
  const { shots, video } = mediaByApp(id).get(id) || EMPTY_MEDIA;
  return {
    id: row.id,
    projectId: row.project_id,
    icon: row.icon,
    folder: row.folder,
    name: row.name,
    bundleId: row.bundle_id,
    tech: row.tech,
    group: row.grp,
    repoUrl: row.repo_url,
    csvUrl: row.csv_url,
    localPath: row.local_path,
    product: products.read(db, id).get(id) || null,
    storeListShots: parseJSON(row.store_list_shots, []),
    visible: !!row.visible,
    inReel: !!row.in_reel,
    sortWeight: row.sort_weight,
    shots,
    video,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/* ---------- 写入 ---------- */

const str = (v, field, max = 500) => {
  if (v == null) return "";
  if (typeof v !== "string") throw new InputError(`${field} 必须是字符串`);
  const s = v.trim();
  if (s.length > max) throw new InputError(`${field} 过长`);
  return s;
};

const mediaPath = (v, field) => {
  const s = str(v, field);
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith("/") || s.includes("\\") || s.split("/").includes("..")) throw new InputError(`${field} 必须是项目内的相对路径或 http(s) 地址`);
  return s;
};

function clean(input) {
  if (!input || typeof input !== "object") throw new InputError("请求体必须是对象");
  const folder = str(input.folder, "folder", 200);
  if (!/^[\w.\-]+$/.test(folder)) throw new InputError("folder 只能包含字母、数字、点、下划线和短横线");
  const name = str(input.name, "name", 200);
  if (!name) throw new InputError("name 不能为空");
  const tech = str(input.tech, "tech", 20);
  if (!TECHS.includes(tech)) throw new InputError(`tech 只能是 ${TECHS.filter(Boolean).join(" / ")}`);

  const product = input.product == null ? null : input.product;
  products.validate(product, InputError);

  const listShots = input.storeListShots == null ? [] : input.storeListShots;
  if (!Array.isArray(listShots) || !listShots.every((n) => Number.isInteger(n) && n > 0)) throw new InputError("storeListShots 必须是正整数数组");

  const shots = input.shots == null ? [] : input.shots;
  if (!Array.isArray(shots)) throw new InputError("shots 必须是数组");

  const video = mediaPath(input.video, "video") || null;
  const weight = Number(input.sortWeight || 0);
  if (!Number.isInteger(weight) || Math.abs(weight) > 1e6) throw new InputError("sortWeight 必须是整数");

  return {
    folder,
    name,
    icon: mediaPath(input.icon, "icon"),
    bundle_id: str(input.bundleId, "bundleId", 200),
    tech,
    grp: str(input.group, "group", 100),
    repo_url: str(input.repoUrl, "repoUrl"),
    csv_url: str(input.csvUrl, "csvUrl"),
    local_path: str(input.localPath, "localPath"),
    product,
    store_list_shots: listShots.length ? JSON.stringify(listShots) : null,
    visible: input.visible === false ? 0 : 1,
    in_reel: input.inReel && video ? 1 : 0,
    sort_weight: weight,
    shots: shots.map((p, i) => mediaPath(p, `shots[${i}]`)).filter(Boolean),
    video,
  };
}

const DATA_COLS = ["folder", "name", "icon", "bundle_id", "tech", "grp", "repo_url", "csv_url", "local_path", "store_list_shots"];
const FLAG_COLS = ["visible", "in_reel", "sort_weight"];
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

function writeMedia(appId, shots, video) {
  db.prepare("DELETE FROM media WHERE app_id = ?").run(appId);
  const ins = db.prepare("INSERT INTO media (app_id, type, path, position) VALUES (?, ?, ?, ?)");
  shots.forEach((p, i) => ins.run(appId, "shot", p, i));
  if (video) ins.run(appId, "video", video, 0);
}

function insertRow(c, cols, projectId) {
  cols = [...cols, "project_id"];
  c.project_id = projectId || allocateCode(c.folder);
  const sql = `INSERT INTO apps (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`;
  const id = Number(db.prepare(sql).run(...cols.map((k) => c[k])).lastInsertRowid);
  writeMedia(id, c.shots, c.video);
  products.write(db, id, c.product);
  return id;
}

function updateRow(id, c, cols) {
  const sql = `UPDATE apps SET ${cols.map((k) => `${k} = ?`).join(", ")}, updated_at = ${NOW} WHERE id = ?`;
  db.prepare(sql).run(...cols.map((k) => c[k]), id);
  writeMedia(id, c.shots, c.video);
  products.write(db, id, c.product);
  if ((cols.includes("visible") && !c.visible) || !picks.eligible(c.video, picks.prepareShots(c.shots, parseJSON(c.store_list_shots, [])).showcase)) {
    db.prepare("UPDATE apps SET spotlight_position = NULL WHERE id = ? AND spotlight_position IS NOT NULL").run(id);
  }
}

function uniqueGuard(fn) {
  try {
    return fn();
  } catch (err) {
    if (/UNIQUE constraint failed: apps\.folder/.test(err.message)) throw new InputError("folder 已存在", 409);
    throw err;
  }
}

function createApp(input) {
  const c = clean(input);
  return uniqueGuard(() => tx(() => insertRow(c, [...DATA_COLS, ...FLAG_COLS])));
}

function updateApp(id, input) {
  const c = clean(input);
  return uniqueGuard(() => tx(() => {
    const row = db.prepare("SELECT updated_at,icon FROM apps WHERE id = ?").get(id);
    if (!row) return false;
    if (input.icon === undefined) c.icon = row.icon;
    if (input.updatedAt && input.updatedAt !== row.updated_at) throw new InputError("作品已更新，请重新打开编辑", 409);
    updateRow(id, c, [...DATA_COLS, ...FLAG_COLS]);
    return true;
  }));
}

// 发布回执与作品同一事务提交，进程在写完作品后异常退出也能安全重放。
function publishItem(key, input, target) {
  return uniqueGuard(() => tx(() => {
    const old = db.prepare("SELECT * FROM batch_publications WHERE item=?").get(key);
    if (old) return { id:old.app_id, updatedAt:old.revision };
    let id;
    if (target) {
      const a = getApp(target.id);
      if (!a || a.projectId !== target.projectId || a.updatedAt !== target.updatedAt)
        throw new InputError("已有作品发生变更，请重新确认补充内容",409);
      // 补缺模式只添加缺失内容，永不切换上下架或替换已有媒体。
      id = a.id;
      const c = clean(input);
      const icon = a.icon || require("./icons").get(a.folder) ? a.icon : c.icon;
      const list = a.shots.length ? undefined : c.store_list_shots;
      const add = db.prepare("INSERT INTO media(app_id,type,path,position) VALUES (?,?,?,?)");
      if (!a.shots.length) c.shots.forEach((url, pos) => add.run(id, "shot", url, pos));
      if (!a.video && c.video) add.run(id, "video", c.video, 0);
      if (!a.product) products.write(db, id, c.product);
      else if (!a.product.tagline?.trim() && c.product?.tagline?.trim()) {
        db.prepare("UPDATE products SET tagline=? WHERE app_id=?").run(c.product.tagline, id);
      }
      db.prepare(`UPDATE apps SET icon=?,store_list_shots=CASE WHEN ? THEN store_list_shots ELSE ? END,
                  updated_at=${NOW} WHERE id=?`).run(icon, a.shots.length, list ?? null, id);
    } else {
      const c = clean({...input, visible:true, inReel:false, sortWeight:0});
      if (!c.shots.length || !c.icon || !c.product?.tagline?.trim()) throw new InputError("图文资料不完整");
      if (db.prepare("SELECT 1 FROM apps WHERE lower(folder)=lower(?) OR lower(name)=lower(?) OR (?<>'' AND lower(bundle_id)=lower(?))")
        .get(c.folder,c.name,c.bundle_id,c.bundle_id)) throw new InputError("已有同名、同目录或同 Bundle ID 的作品，已跳过",409);
      id = insertRow(c,[...DATA_COLS,...FLAG_COLS]);
    }
    const updatedAt = getApp(id).updatedAt;
    db.prepare("INSERT INTO batch_publications VALUES (?,?,?)").run(key,id,updatedAt);
    return {id,updatedAt};
  }));
}

function attachVideo(key, url) {
  tx(()=>{
    const receipt = db.prepare("SELECT * FROM batch_publications WHERE item=?").get(key);
    const a = receipt && getApp(receipt.app_id);
    if (a && a.video === url) return;
    if (!a || !a.visible || a.video || a.updatedAt !== receipt.revision)
      throw new InputError("作品已修改、删除或下架，已停止自动补录屏",409);
    db.prepare("INSERT INTO media(app_id,type,path,position) VALUES (?,'video',?,0)").run(a.id,url);
    db.prepare(`UPDATE apps SET updated_at=${NOW} WHERE id=?`).run(a.id);
  });
}

function deleteApp(id) {
  return db.prepare("DELETE FROM apps WHERE id = ?").run(id).changes > 0;
}

function updateFlags(ids, flags) {
  if (!Array.isArray(ids) || !ids.length || !ids.every(Number.isInteger)) throw new InputError("ids 必须是非空整数数组");
  const sets = [];
  const vals = [];
  if (typeof flags.visible === "boolean") sets.push("visible = ?"), vals.push(flags.visible ? 1 : 0);
  if (flags.visible === false) sets.push("spotlight_position = NULL");
  if (typeof flags.inReel === "boolean") {
    if (flags.inReel && db.prepare(`SELECT 1 FROM apps WHERE id IN (${ids.map(() => "?").join(",")})
      AND NOT EXISTS (SELECT 1 FROM media WHERE app_id = apps.id AND type = 'video') LIMIT 1`).get(...ids)) {
      throw new InputError("只有带演示录屏的作品可以加入影院");
    }
    sets.push("in_reel = ?");
    vals.push(flags.inReel ? 1 : 0);
  }
  if (!sets.length) throw new InputError("至少指定 visible 或 inReel");
  const sql = `UPDATE apps SET ${sets.join(", ")}, updated_at = ${NOW} WHERE id IN (${ids.map(() => "?").join(", ")})`;
  return db.prepare(sql).run(...vals, ...ids).changes;
}

function setFlags(ids, flags) {
  return tx(() => updateFlags(ids, flags));
}

function writeSpotlight(selected, previous, positions) {
  const validList = (ids) => Array.isArray(ids) && ids.length <= picks.LIMIT && new Set(ids).size === ids.length &&
    ids.every((id) => typeof id === "string" && /^[0-9A-F]{8}$/.test(id));
  if (!validList(selected) || !validList(previous)) throw new InputError(`请选择最多 ${picks.LIMIT} 款不同的作品`);
  const current = db.prepare("SELECT project_id FROM apps WHERE spotlight_position IS NOT NULL ORDER BY spotlight_position").all();
  if (current.length !== previous.length || current.some((r, i) => r.project_id !== previous[i])) {
    throw new InputError("精选名单已变更，请重新载入后编辑", 409);
  }
  const find = db.prepare("SELECT id, visible, store_list_shots FROM apps WHERE project_id = ?");
  for (const code of selected) {
    const row = find.get(code);
    const media = row?.visible && mediaByApp(row.id).get(row.id);
    if (!media || !picks.eligible(media.video, picks.prepareShots(media.shots, parseJSON(row.store_list_shots, [])).showcase)) {
      throw new InputError(`作品 ${code} 已不可选，请重新载入候选作品`, 409);
    }
  }
  db.exec("UPDATE apps SET spotlight_position = NULL WHERE spotlight_position IS NOT NULL");
  const assign = db.prepare("UPDATE apps SET spotlight_position = ? WHERE project_id = ?");
  selected.forEach((code, i) => assign.run(positions ? positions[i] : i + 1, code));
}

// 排名相对于全库，包括下架作品和其他筛选页中的作品。
function moveApp(id, position) {
  if (!Number.isInteger(position)) throw new InputError("请输入整数名次");
  return tx(() => {
    const rows = db.prepare(`SELECT id, sort_weight FROM apps a ORDER BY ${GLOBAL_ORDER}`).all();
    const from = rows.findIndex((r) => r.id === id);
    if (from < 0) throw new InputError("作品不存在", 404);
    if (position < 1 || position > rows.length) throw new InputError(`名次须在 1 到 ${rows.length} 之间`);
    if (from === position - 1) return;
    rows.splice(position - 1, 0, rows.splice(from, 1)[0]);
    const update = db.prepare(`UPDATE apps SET sort_weight = ?, updated_at = ${NOW} WHERE id = ?`);
    rows.forEach((row, i) => {
      const weight = rows.length - i;
      if (weight !== row.sort_weight) update.run(weight, row.id);
    });
  });
}

// 按 folder 合并：新记录直接插入；已有记录在 overwrite 时更新数据字段，保留上下架、影院选择和排序
function mergeItems(items, overwrite) {
  const find = db.prepare("SELECT id FROM apps WHERE folder = ?");
  const stats = { inserted: 0, updated: 0, skipped: 0 };
  const firstImport = countApps() === 0;
  for (const raw of items) {
    const c = clean({
      ...raw,
      tech: TECHS.includes(raw.tech) ? raw.tech : "",
      shots: raw.storeScreenshots,
      video: raw.demoRecording,
    });
    const hit = find.get(c.folder);
    if (!hit) {
      if (raw.projectId != null && !/^[0-9A-F]{8}$/.test(raw.projectId)) throw new InputError("项目 ID 格式不正确");
      insertRow(c, [...DATA_COLS, ...FLAG_COLS], raw.projectId);
      stats.inserted++;
    } else if (overwrite) {
      updateRow(hit.id, c, raw.icon === undefined ? DATA_COLS.filter(k=>k!=="icon") : DATA_COLS);
      if (!c.video) db.prepare("UPDATE apps SET in_reel = 0 WHERE id = ?").run(hit.id);
      stats.updated++;
    } else stats.skipped++;
  }
  if (firstImport && !items.some((item) => Object.hasOwn(item, "inReel"))) initializeReel();
  if (firstImport) {
    const selected = items.filter((item) => item.spotlightPosition != null).sort((a, b) => a.spotlightPosition - b.spotlightPosition);
    if (selected.some(({ spotlightPosition: pos }, i) => !Number.isInteger(pos) || pos < 1 || pos > picks.LIMIT || pos === selected[i - 1]?.spotlightPosition)) {
      throw new InputError("今日精选名次无效或重复");
    }
    if (selected.length) writeSpotlight(selected.map((item) => item.projectId), [], selected.map((item) => item.spotlightPosition));
  }
  return stats;
}

function importItems(items, overwrite) {
  return tx(() => mergeItems(items, overwrite));
}

// 版本 1 表示作品库已初始化。与种子数据一起提交，清空作品后重启也会保留空库。
function initializeCatalog(seedFile) {
  return tx(() => {
    if (db.prepare("PRAGMA user_version").get().user_version !== 0) return;
    let stats;
    if (countApps() === 0) {
      if (!fs.existsSync(seedFile)) return;
      const seed = JSON.parse(fs.readFileSync(seedFile, "utf8"));
      if (!Array.isArray(seed?.items)) throw new Error("初始作品文件缺少 items 数组");
      stats = mergeItems(seed.items, false);
    }
    db.exec("PRAGMA user_version = 1");
    return stats;
  });
}

function countApps() {
  return db.prepare("SELECT count(*) AS n FROM apps").get().n;
}

// 本连接或其他进程（如导入脚本）写入后都会变化，用于让读缓存失效
function dataVersion() {
  return `${db.prepare("SELECT total_changes() AS n").get().n}:${db.prepare("PRAGMA data_version").get().data_version}`;
}

/* ---------- 会话 ---------- */

const sessions = {
  create(tokenHash, ttlMs) {
    db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now());
    db.prepare("INSERT INTO sessions (token_hash, expires_at) VALUES (?, ?)").run(tokenHash, Date.now() + ttlMs);
  },
  valid(tokenHash) {
    return !!db.prepare("SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ?").get(tokenHash, Date.now());
  },
  remove(tokenHash) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
  },
};

module.exports = {
  DB_FILE,
  InputError,
  listPublic: () => tx(listPublic, false),
  listAdmin,
  exportAll: () => tx(exportAll, false),
  getApp: (id) => tx(() => getApp(id), false),
  createApp,
  publishItem, attachVideo,
  publication: key=>db.prepare("SELECT * FROM batch_publications WHERE item=?").get(key),
  updateApp,
  deleteApp,
  setFlags,
  setSpotlight: (selected, previous) => tx(() => writeSpotlight(selected, previous)),
  moveApp,
  importItems,
  initializeCatalog,
  countApps,
  dataVersion,
  sessions,
  close: () => db.close(),
};
