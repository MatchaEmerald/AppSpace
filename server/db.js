const fs = require("fs");
const path = require("path");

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
    product          TEXT,
    store_list_shots TEXT,
    visible          INTEGER NOT NULL DEFAULT 1,
    featured         INTEGER NOT NULL DEFAULT 0,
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

function tx(fn) {
  db.exec("BEGIN");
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
function toItem(row, media, internal) {
  const { shots, video } = media || EMPTY_MEDIA;
  const item = {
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
    product: parseJSON(row.product, null),
  });
  const listShots = parseJSON(row.store_list_shots, null);
  if (listShots) item.storeListShots = listShots;
  if (!internal) {
    if (row.featured) item.featured = true;
    if (row.sort_weight) item.sortWeight = row.sort_weight;
  }
  return item;
}

function lastUpdated() {
  return db.prepare("SELECT max(updated_at) AS t FROM apps").get().t || new Date().toISOString();
}

function listPublic() {
  const rows = db.prepare("SELECT * FROM apps WHERE visible = 1 ORDER BY sort_weight DESC, id").all();
  const media = mediaByApp();
  const items = rows.map((r) => toItem(r, media.get(r.id), false));
  return { generatedAt: lastUpdated(), count: items.length, items };
}

function exportAll() {
  const rows = db.prepare("SELECT * FROM apps ORDER BY id").all();
  const media = mediaByApp();
  const items = rows.map((r) => toItem(r, media.get(r.id), true));
  return { generatedAt: lastUpdated(), count: items.length, items };
}

function listAdmin() {
  const rows = db
    .prepare(
      `SELECT a.id, a.folder, a.name, a.bundle_id, a.tech, a.grp, a.visible, a.featured, a.sort_weight, a.updated_at,
              json_extract(a.product, '$.tagline') AS tagline,
              (SELECT count(*) FROM media m WHERE m.app_id = a.id AND m.type = 'shot')  AS shots,
              (SELECT count(*) FROM media m WHERE m.app_id = a.id AND m.type = 'video') AS videos
       FROM apps a ORDER BY a.sort_weight DESC, a.id`
    )
    .all();
  return rows.map((r) => ({
    id: r.id,
    folder: r.folder,
    name: r.name,
    bundleId: r.bundle_id,
    tech: r.tech,
    group: r.grp,
    tagline: r.tagline || "",
    shots: r.shots,
    hasVideo: r.videos > 0,
    visible: !!r.visible,
    featured: !!r.featured,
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
    folder: row.folder,
    name: row.name,
    bundleId: row.bundle_id,
    tech: row.tech,
    group: row.grp,
    repoUrl: row.repo_url,
    csvUrl: row.csv_url,
    localPath: row.local_path,
    product: parseJSON(row.product, null),
    storeListShots: parseJSON(row.store_list_shots, []),
    visible: !!row.visible,
    featured: !!row.featured,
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
  if (product !== null && (typeof product !== "object" || Array.isArray(product))) throw new InputError("product 必须是对象");

  const listShots = input.storeListShots == null ? [] : input.storeListShots;
  if (!Array.isArray(listShots) || !listShots.every((n) => Number.isInteger(n) && n > 0)) throw new InputError("storeListShots 必须是正整数数组");

  const shots = input.shots == null ? [] : input.shots;
  if (!Array.isArray(shots)) throw new InputError("shots 必须是数组");

  const weight = Number(input.sortWeight || 0);
  if (!Number.isInteger(weight) || Math.abs(weight) > 1e6) throw new InputError("sortWeight 必须是整数");

  return {
    folder,
    name,
    bundle_id: str(input.bundleId, "bundleId", 200),
    tech,
    grp: str(input.group, "group", 100),
    repo_url: str(input.repoUrl, "repoUrl"),
    csv_url: str(input.csvUrl, "csvUrl"),
    local_path: str(input.localPath, "localPath"),
    product: product ? JSON.stringify(product) : null,
    store_list_shots: listShots.length ? JSON.stringify(listShots) : null,
    visible: input.visible === false ? 0 : 1,
    featured: input.featured ? 1 : 0,
    sort_weight: weight,
    shots: shots.map((p, i) => mediaPath(p, `shots[${i}]`)).filter(Boolean),
    video: mediaPath(input.video, "video") || null,
  };
}

const DATA_COLS = ["folder", "name", "bundle_id", "tech", "grp", "repo_url", "csv_url", "local_path", "product", "store_list_shots"];
const FLAG_COLS = ["visible", "featured", "sort_weight"];
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

function writeMedia(appId, shots, video) {
  db.prepare("DELETE FROM media WHERE app_id = ?").run(appId);
  const ins = db.prepare("INSERT INTO media (app_id, type, path, position) VALUES (?, ?, ?, ?)");
  shots.forEach((p, i) => ins.run(appId, "shot", p, i));
  if (video) ins.run(appId, "video", video, 0);
}

function insertRow(c, cols) {
  const sql = `INSERT INTO apps (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`;
  const id = Number(db.prepare(sql).run(...cols.map((k) => c[k])).lastInsertRowid);
  writeMedia(id, c.shots, c.video);
  return id;
}

function updateRow(id, c, cols) {
  const sql = `UPDATE apps SET ${cols.map((k) => `${k} = ?`).join(", ")}, updated_at = ${NOW} WHERE id = ?`;
  db.prepare(sql).run(...cols.map((k) => c[k]), id);
  writeMedia(id, c.shots, c.video);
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
  if (!db.prepare("SELECT 1 FROM apps WHERE id = ?").get(id)) return false;
  uniqueGuard(() => tx(() => updateRow(id, c, [...DATA_COLS, ...FLAG_COLS])));
  return true;
}

function deleteApp(id) {
  return db.prepare("DELETE FROM apps WHERE id = ?").run(id).changes > 0;
}

function setFlags(ids, flags) {
  if (!Array.isArray(ids) || !ids.length || !ids.every(Number.isInteger)) throw new InputError("ids 必须是非空整数数组");
  const sets = [];
  const vals = [];
  if (typeof flags.visible === "boolean") sets.push("visible = ?"), vals.push(flags.visible ? 1 : 0);
  if (typeof flags.featured === "boolean") sets.push("featured = ?"), vals.push(flags.featured ? 1 : 0);
  if (!sets.length) throw new InputError("至少指定 visible 或 featured");
  const sql = `UPDATE apps SET ${sets.join(", ")}, updated_at = ${NOW} WHERE id IN (${ids.map(() => "?").join(", ")})`;
  return db.prepare(sql).run(...vals, ...ids).changes;
}

// 按 folder 合并：新记录直接插入；已有记录在 overwrite 时更新数据字段，保留上下架、精选和排序
function importItems(items, overwrite) {
  const find = db.prepare("SELECT id FROM apps WHERE folder = ?");
  const stats = { inserted: 0, updated: 0, skipped: 0 };
  tx(() => {
    for (const raw of items) {
      const c = clean({
        ...raw,
        tech: TECHS.includes(raw.tech) ? raw.tech : "",
        shots: raw.storeScreenshots,
        video: raw.demoRecording,
      });
      const hit = find.get(c.folder);
      if (!hit) insertRow(c, DATA_COLS), stats.inserted++;
      else if (overwrite) updateRow(hit.id, c, DATA_COLS), stats.updated++;
      else stats.skipped++;
    }
  });
  return stats;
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
  listPublic,
  listAdmin,
  exportAll,
  getApp,
  createApp,
  updateApp,
  deleteApp,
  setFlags,
  importItems,
  countApps,
  dataVersion,
  sessions,
};
