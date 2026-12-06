/**
 * 作品图标清单（folder -> 图标路径）。优先读本地 resources/；服务器上没有素材目录时启动后从 OSS 拉取一次。
 */
const fs = require("fs");
const path = require("path");

const REL = "resources/app-icons-web/manifest.json";
const LOCAL = path.join(path.resolve(__dirname, ".."), REL);
const REMOTE = "https://appspace-assets.oss-cn-beijing.aliyuncs.com/" + REL;

let map = {};
let version = 0;

function use(m) {
  if (!m || typeof m !== "object" || Array.isArray(m)) throw new Error("格式不正确");
  map = m;
  version++;
}

if (fs.existsSync(LOCAL)) {
  try {
    use(JSON.parse(fs.readFileSync(LOCAL, "utf8")));
  } catch (err) {
    console.warn(`图标清单 ${REL} 读取失败：${err.message}`);
  }
} else {
  fetch(REMOTE, { signal: AbortSignal.timeout(10000) })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then(use)
    .catch((err) => console.warn(`图标清单从 OSS 读取失败（${err.message}），作品将不显示图标`));
}

module.exports = {
  get: (id) => map[id] || "",
  version: () => version,
};
