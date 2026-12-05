#!/usr/bin/env node
/**
 * 从 ios-apps/<folder> 源码中提取 AppIcon，输出为 256px WebP：
 *   resources/app-icons-web/<folder>.webp
 *   resources/app-icons-web/manifest.json   { "<folder>": "resources/app-icons-web/<folder>.webp" }
 *
 * 用法（在项目根目录）：node frontend/scripts/extract-icons.js [--force]
 */
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..", "..");
let sharp;
try {
  sharp = require("sharp");
} catch {
  sharp = require(path.join(root, "ios-apps", "node_modules", "sharp"));
}

const SIZE = 256;
const force = process.argv.includes("--force");
const outDir = path.join(root, "resources", "app-icons-web");
const SKIP_DIRS = new Set(["Pods", "build", "node_modules", ".git", "DerivedData", ".dart_tool", "Carthage", ".symlinks"]);

function findIconSets(dir, depth = 0, acc = []) {
  if (depth > 8) return acc;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const e of entries) {
    if (!e.isDirectory() || SKIP_DIRS.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (/^AppIcon.*\.appiconset$/i.test(e.name)) acc.push(full);
    else findIconSets(full, depth + 1, acc);
  }
  return acc;
}

function rankSet(p) {
  const name = path.basename(p);
  let score = 0;
  if (/^AppIcon\.appiconset$/i.test(name)) score += 10;
  if (/dev|debug|beta|test|staging/i.test(name)) score -= 5;
  if (/Runner/.test(p)) score += 1;
  return score;
}

async function pickLargest(setDir) {
  const files = fs.readdirSync(setDir).filter((f) => /\.(png|jpe?g)$/i.test(f));
  let best = null;
  for (const f of files) {
    const full = path.join(setDir, f);
    try {
      const { width = 0, height = 0 } = await sharp(full).metadata();
      if (width !== height) continue;
      if (!best || width > best.width) best = { full, width };
    } catch {}
  }
  return best;
}

(async () => {
  const data = JSON.parse(fs.readFileSync(path.join(root, "cloned-ios-apps.json"), "utf8"));
  fs.mkdirSync(outDir, { recursive: true });
  const manifest = {};
  let made = 0, reused = 0, missing = [];

  for (const item of data.items) {
    const rel = `resources/app-icons-web/${item.folder}.webp`;
    const out = path.join(root, rel);
    if (!force && fs.existsSync(out)) {
      manifest[item.folder] = rel;
      reused++;
      continue;
    }
    const sets = findIconSets(path.join(root, item.localPath || `ios-apps/${item.folder}`)).sort((a, b) => rankSet(b) - rankSet(a));
    let src = null;
    for (const s of sets) {
      src = await pickLargest(s);
      if (src) break;
    }
    if (!src) {
      missing.push(item.folder);
      continue;
    }
    await sharp(src.full)
      .resize(SIZE, SIZE, { fit: "cover", kernel: "lanczos3" })
      .flatten({ background: "#ffffff" })
      .webp({ quality: 88, effort: 6, smartSubsample: true })
      .toFile(out);
    manifest[item.folder] = rel;
    made++;
    if (made % 50 === 0) console.log(`  ${made} icons...`);
  }

  fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log(`icons: made=${made} reused=${reused} missing=${missing.length}`);
  if (missing.length) console.log("missing:", missing.join(", "));
})();
