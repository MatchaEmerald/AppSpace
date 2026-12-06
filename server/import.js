#!/usr/bin/env node
/**
 * 把 JSON 数据集合并进数据库（按 folder 匹配）。
 * 用法（在项目根目录）：node server/import.js [文件，默认 cloned-ios-apps.json] [--overwrite]
 *   默认只插入新作品；--overwrite 同时用 JSON 覆盖已有作品的数据字段（上下架、影院选择、排序保持不变）。
 */
const fs = require("fs");
const path = require("path");
const db = require("./db");

const args = process.argv.slice(2);
const overwrite = args.includes("--overwrite");
const file = path.resolve(args.find((a) => !a.startsWith("--")) || path.join(__dirname, "..", "cloned-ios-apps.json"));

const data = JSON.parse(fs.readFileSync(file, "utf8"));
const items = Array.isArray(data) ? data : data.items || [];

try {
  const s = db.importItems(items, overwrite);
  console.log(`新增 ${s.inserted}，更新 ${s.updated}，跳过 ${s.skipped}（共 ${db.countApps()} 条）`);
} catch (err) {
  console.error(`导入失败，数据库未改动：${err.message}`);
  process.exit(1);
}
