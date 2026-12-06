const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

test("旧库迁移、片单、全库名次与导出恢复", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "appspace-catalog-"));
  const file = path.join(dir, "test.db");
  const seed = path.join(dir, "seed.json");
  process.env.DB_FILE = file;
  const legacy = new DatabaseSync(file);
  legacy.exec(`
    CREATE TABLE apps (
      id INTEGER PRIMARY KEY, folder TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      bundle_id TEXT DEFAULT '', tech TEXT DEFAULT '', grp TEXT DEFAULT '',
      repo_url TEXT DEFAULT '', csv_url TEXT DEFAULT '', local_path TEXT DEFAULT '',
      product TEXT, store_list_shots TEXT, visible INTEGER DEFAULT 1, featured INTEGER DEFAULT 0,
      sort_weight INTEGER DEFAULT 0, created_at TEXT DEFAULT '', updated_at TEXT DEFAULT ''
    );
    CREATE TABLE media (id INTEGER PRIMARY KEY, app_id INTEGER REFERENCES apps(id) ON DELETE CASCADE,
      type TEXT, path TEXT, position INTEGER DEFAULT 0);
    INSERT INTO apps (id, folder, name, featured) VALUES
      (1, 'first', 'First', 1), (2, 'second', 'Second', 0), (3, 'third', 'Third', 0);
    INSERT INTO media (app_id, type, path) VALUES (1, 'video', 'one.mp4'), (2, 'video', 'two.mp4');
  `);
  const product = {
    tagline: "阅读", summary: "整理阅读记录", audience: "读者", category: "学习阅读", source: "doc",
    features: [{ title: "笔记", desc: "保存摘录" }, { title: "标签" }], scenarios: ["阅读时", "阅读后"],
  };
  legacy.prepare("UPDATE apps SET product = ? WHERE id = 1").run(JSON.stringify(product));
  legacy.close();

  const db = require("../db");
  // 这里只验证目录，隔离外部的 OSS 图标清单。
  const icons = require.resolve("../icons");
  require.cache[icons] = { exports: { get: () => "", version: () => 1 } };
  const catalog = require("../catalog");
  t.after(() => {
    db.close();
    fs.rmSync(seed, { force: true });
    for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(file + suffix, { force: true });
    fs.rmdirSync(dir);
  });

  const check = new DatabaseSync(file, { readOnly: true });
  assert.ok(!check.prepare("PRAGMA table_info(apps)").all().some((c) => c.name === "product"));
  assert.equal(check.prepare("SELECT count(*) AS n FROM product_features").get().n, 2);
  assert.deepEqual(check.prepare("PRAGMA foreign_key_check").all(), []);
  check.close();
  assert.deepEqual(db.getApp(1).product, product);
  const id = db.getApp(1).projectId;
  assert.match(id, /^[0-9A-F]{8}$/);
  assert.equal(new Set(db.listAdmin().map((a) => a.projectId)).size, 3);

  const films = () => catalog.reel().items.map((a) => a.folder);
  const listed = () => catalog.list(new URLSearchParams()).items.map((a) => a.folder);
  assert.deepEqual(films(), ["first"]);
  assert.throws(() => db.setFlags([2, 3], { inReel: true }), /录屏/);
  assert.deepEqual(films(), ["first"]);
  db.setFlags([2], { inReel: true });
  db.moveApp(2, 1);
  assert.deepEqual(films(), ["second", "first"]);
  assert.deepEqual(listed(), ["second", "first", "third"]);
  db.setFlags([2], { visible: false });
  db.moveApp(3, 2);
  assert.deepEqual(listed(), ["third", "first"]);
  assert.equal(catalog.detail("third", new URLSearchParams()).next.folder, "first");
  const before = db.exportAll();
  assert.throws(() => db.moveApp(1, 4), /名次/);
  assert.deepEqual(db.exportAll(), before);

  const edit = db.getApp(1);
  db.updateApp(1, { ...edit, folder: "renamed", product: { ...product, scenarios: ["旅行时"] } });
  assert.equal(db.getApp(1).projectId, id);
  assert.deepEqual(db.getApp(1).product.scenarios, ["旅行时"]);
  assert.throws(() => db.updateApp(1, edit), /重新打开/);
  db.setFlags([1, 2], { inReel: false });
  assert.deepEqual(films(), []);
  const exported = db.exportAll().items;
  for (const a of db.listAdmin()) db.deleteApp(a.id);
  db.importItems(exported, false);
  assert.deepEqual(db.exportAll().items, exported);
  assert.deepEqual(films(), []);
  assert.deepEqual(catalog.dashboard().collection.map((a) => a.folder), listed());

  for (const a of db.listAdmin()) db.deleteApp(a.id);
  fs.writeFileSync(seed, "{}");
  assert.throws(() => db.initializeCatalog(seed), /items/);
  fs.writeFileSync(seed, JSON.stringify({ items: exported }));
  assert.equal(db.initializeCatalog(seed).inserted, exported.length);
  for (const a of db.listAdmin()) db.deleteApp(a.id);
  db.initializeCatalog(seed);
  assert.equal(db.countApps(), 0);
});
