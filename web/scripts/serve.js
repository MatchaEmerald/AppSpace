#!/usr/bin/env node
/**
 * 零依赖静态服务器，支持 Range 请求（视频可拖动进度）。
 * 站点挂在端口根路径：/ 即 web/index.html，/assets 与 /admin 对应 web/ 下同名目录，
 * /resources 与 /cloned-ios-apps.json 仍从项目根目录读取。
 * 用法（在项目根目录）：node web/scripts/serve.js      固定端口 3000
 */
const http = require("http");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..", "..");
const port = 3000;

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

// 浏览器路径 -> 磁盘相对路径。返回 { redirect } 时发 302。
function locate(rel) {
  if (rel.includes("..")) return null;
  if (rel === "web" || rel === "web/" || rel === "web/index.html") return { redirect: "/" };
  if (rel === "web/admin" || rel === "web/admin/" || rel === "web/admin/index.html") return { redirect: "/admin/" };
  if (rel.startsWith("web/")) return { redirect: "/" + rel.slice(4) };
  if (rel === "admin") return { redirect: "/admin/" };
  if (!rel || rel === "index.html") return "web/index.html";
  if (rel.endsWith("/")) rel += "index.html";
  if (rel.startsWith("assets/") || rel.startsWith("admin/")) return "web/" + rel;
  if (rel.startsWith("resources/") || rel === "cloned-ios-apps.json") return rel;
  return null;
}

http
  .createServer((req, res) => {
    let rel;
    try {
      rel = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/+/, "");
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
  })
  .on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      console.error(`端口 ${port} 已被占用，请先关闭占用该端口的进程后再启动。`);
      process.exit(1);
    }
    throw err;
  })
  .listen(port, () => {
    console.log(`Appspace 已启动：http://localhost:${port}/`);
  });
