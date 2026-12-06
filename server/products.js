// 产品主表存放标量属性，有序的功能和场景按作品分别存储。
const scalarFields = ["tagline", "summary", "category", "audience", "source"];

function createTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS products (
      app_id INTEGER PRIMARY KEY REFERENCES apps(id) ON DELETE CASCADE,
      tagline TEXT, summary TEXT, category TEXT, audience TEXT, source TEXT
    );
    CREATE TABLE IF NOT EXISTS product_features (
      app_id INTEGER NOT NULL REFERENCES products(app_id) ON DELETE CASCADE,
      position INTEGER NOT NULL, title TEXT NOT NULL, description TEXT,
      PRIMARY KEY (app_id, position)
    );
    CREATE TABLE IF NOT EXISTS product_scenarios (
      app_id INTEGER NOT NULL REFERENCES products(app_id) ON DELETE CASCADE,
      position INTEGER NOT NULL, scenario TEXT NOT NULL,
      PRIMARY KEY (app_id, position)
    );
  `);
}

function validate(product, ErrorType) {
  if (product == null) return;
  if (typeof product !== "object" || Array.isArray(product)) throw new ErrorType("产品信息必须是对象");
  for (const [key, value] of Object.entries(product)) {
    if (scalarFields.includes(key) && typeof value === "string") continue;
    if (key === "features" && Array.isArray(value) && value.every((f) =>
      f && typeof f.title === "string" && (f.desc === undefined || typeof f.desc === "string") &&
      Object.keys(f).every((field) => field === "title" || field === "desc"))) continue;
    if (key === "scenarios" && Array.isArray(value) && value.every((s) => typeof s === "string")) continue;
    throw new ErrorType(`产品字段 ${key} 格式不受支持`);
  }
}

function write(db, id, product) {
  db.prepare("DELETE FROM products WHERE app_id = ?").run(id);
  if (!product) return;
  db.prepare("INSERT INTO products(app_id, tagline, summary, category, audience, source) VALUES (?, ?, ?, ?, ?, ?)")
    .run(id, ...scalarFields.map((k) => product[k] ?? null));
  const feature = db.prepare("INSERT INTO product_features VALUES (?, ?, ?, ?)");
  (product.features || []).forEach((f, i) => feature.run(id, i, f.title, f.desc ?? null));
  const scenario = db.prepare("INSERT INTO product_scenarios VALUES (?, ?, ?)");
  (product.scenarios || []).forEach((s, i) => scenario.run(id, i, s));
}

function read(db, id) {
  const rows = (table, order = "") => db.prepare(`SELECT * FROM ${table}${id == null ? "" : " WHERE app_id = ?"} ${order}`)
    .all(...(id == null ? [] : [id]));
  const products = new Map();
  for (const row of rows("products")) {
    const p = Object.fromEntries(scalarFields.filter((k) => row[k] !== null).map((k) => [k, row[k]]));
    products.set(row.app_id, { ...p, features: [], scenarios: [] });
  }
  for (const row of rows("product_features", "ORDER BY app_id, position")) {
    const f = { title: row.title };
    if (row.description !== null) f.desc = row.description;
    products.get(row.app_id).features.push(f);
  }
  for (const row of rows("product_scenarios", "ORDER BY app_id, position")) {
    products.get(row.app_id).scenarios.push(row.scenario);
  }
  return products;
}

module.exports = { createTables, validate, write, read };
