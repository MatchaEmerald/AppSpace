const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".qt": "video/quicktime",
  ".webm": "video/webm",
};

// 生产环境前台由 frontend/ 的 Docker 独立部署；本地调试时顺带提供前台，素材直接读本地 resources/
const SERVE_FRONTEND = process.env.NODE_ENV !== "production";

// 浏览器路径 -> 磁盘相对路径（相对项目根目录）。返回 { redirect } 时发 302。
function locate(rel) {
  if (rel.includes("..")) return null;
  if (rel === "admin") return { redirect: "/admin/" };
  if (!rel) return SERVE_FRONTEND ? "frontend/index.html" : { redirect: "/admin/" };
  if (rel.endsWith("/")) rel += "index.html";
  if (rel.startsWith("admin/")) return "server/" + rel;
  if (rel.startsWith("resources/")) return rel;
  if (SERVE_FRONTEND && (rel === "index.html" || rel.startsWith("assets/"))) return "frontend/" + rel;
  return null;
}

// 支持 Range 请求（视频可拖动进度）
module.exports = serveStatic;
module.exports.SERVE_FRONTEND = SERVE_FRONTEND;

function serveStatic(req, res, pathname) {
  let rel;
  try {
    rel = decodeURIComponent(pathname).replace(/^\/+/, "");
  } catch {
    res.writeHead(400).end();
    return;
  }
  const located = locate(rel);
  if (located && located.redirect) {
    res.writeHead(302, { Location: located.redirect }).end();
    return;
  }
  if (!located) {
    res.writeHead(403).end("Forbidden");
    return;
  }
  const file = path.join(root, located);
  if (!file.startsWith(root + path.sep)) {
    res.writeHead(403).end("Forbidden");
    return;
  }

  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not Found");
      return;
    }
    const type = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
    const cache = /\.(html|json|css|js)$/i.test(file) ? "no-cache" : "public, max-age=86400";
    // Node 同时托管本地前台与 API，使用浏览器访问的地址（含自定义端口与代理）。
    if (located === "frontend/assets/js/config.js") {
      fs.readFile(file, "utf8", (err, config) => {
        if (err) return res.writeHead(500).end();
        res.writeHead(200, { "Content-Type": type, "Cache-Control": cache });
        res.end(req.method === "HEAD" ? undefined : config + "\nwindow.APPSPACE_CONFIG.localApiOrigin ??= location.origin;\n");
      });
      return;
    }
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");

    if (range && (range[1] || range[2])) {
      let start = range[1] ? Number(range[1]) : st.size - Number(range[2]);
      let end = range[1] && range[2] ? Number(range[2]) : st.size - 1;
      start = Math.max(0, start);
      end = Math.min(end, st.size - 1);
      if (start > end) {
        res.writeHead(416, { "Content-Range": `bytes */${st.size}` }).end();
        return;
      }
      res.writeHead(206, {
        "Content-Type": type,
        "Content-Length": end - start + 1,
        "Content-Range": `bytes ${start}-${end}/${st.size}`,
        "Accept-Ranges": "bytes",
        "Cache-Control": cache,
      });
      if (req.method === "HEAD") return res.end();
      fs.createReadStream(file, { start, end }).pipe(res);
      return;
    }

    res.writeHead(200, {
      "Content-Type": type,
      "Content-Length": st.size,
      "Accept-Ranges": "bytes",
      "Cache-Control": cache,
    });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(file).pipe(res);
  });
};
