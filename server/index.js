#!/usr/bin/env node
/**
 * Appspace 后端：/api（SQLite）+ 后台页面 /admin/。需 Node 24、FFmpeg。
 * 用法（在项目根目录）：node server/index.js [port]      默认 3001，也可用环境变量 PORT
 * 后台密码通过环境变量 ADMIN_PASSWORD 设置，或写在项目根目录的 .env 中。
 * 未设置 NODE_ENV=production 时同时提供前台页面（素材读本地 resources/），用于本地联调。
 */
const fs = require("fs");
const path = require("path");
const http = require("http");
const zlib = require("zlib");

const ROOT = path.resolve(__dirname, "..");
const ENV_FILE = path.join(ROOT, ".env");
if (fs.existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const db = require("./db");
const icons = require("./icons");
const catalog = require("./catalog");
const auth = require("./auth");
const oss = require("./oss");
const serveStatic = require("./static");

const requestedPort = Number(process.argv[2] || process.env.PORT || 3001);
const SEED_FILE = path.join(ROOT, "cloned-ios-apps.json");
const BODY_LIMIT = 2 * 1024 * 1024;

const initialized = db.initializeCatalog(SEED_FILE);
const batches = require("./batch-routes")();
const publishing = require("./publish-api")(batches.service);
if (initialized) console.log(`已从 cloned-ios-apps.json 初始化 ${initialized.inserted} 条作品`);

function send(res, status, data, headers = {}) {
  let body = data === undefined ? "" : JSON.stringify(data);
  const extra = {};
  if (body.length > 1024 && /\bgzip\b/.test(res.req.headers["accept-encoding"] || "")) {
    body = zlib.gzipSync(body);
    extra["Content-Encoding"] = "gzip";
    extra.Vary = "Accept-Encoding";
  }
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extra,
    ...headers,
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) {
      return reject(new db.InputError("Content-Type 必须是 application/json", 415));
    }
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > BODY_LIMIT) {
        reject(new db.InputError("请求体过大", 413));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
      } catch {
        reject(new db.InputError("请求体不是合法的 JSON"));
      }
    });
    req.on("error", reject);
  });
}

// 前台公开接口，按页面区块拆分
const PUBLIC = {
  "/api/stats": catalog.stats,
  "/api/home/wall": catalog.wall,
  "/api/home/spotlight": catalog.spotlight,
  "/api/home/reel": catalog.reel,
  "/api/apps": catalog.list,
  "/api/search": catalog.search,
};

async function handleApi(req, res, pathname, params) {
  const m = req.method;

  if (pathname.startsWith("/api/v1/publish/")) {
    return publishing(req, res, pathname, params, readBody, send);
  }

  // 允许独立部署的前台读取公开目录。登录与后台接口保持同源。
  const one = /^\/api\/apps\/([^/]+)$/.exec(pathname);
  if (m === "GET" && (PUBLIC[pathname] || one)) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    if (PUBLIC[pathname]) return send(res, 200, PUBLIC[pathname](params), { "Cache-Control": "no-cache" });
    let folder;
    try {
      folder = decodeURIComponent(one[1]);
    } catch {
      return send(res, 400, { error: "作品标识不合法" });
    }
    const data = catalog.detail(folder, params);
    return data ? send(res, 200, data, { "Cache-Control": "no-cache" }) : send(res, 404, { error: "作品不存在" });
  }

  if (pathname === "/api/login" && m === "POST") {
    const body = await readBody(req);
    const r = auth.login(req, body.password);
    return r.ok ? send(res, 200, { ok: true }, { "Set-Cookie": r.cookie }) : send(res, r.status, { error: r.error });
  }

  if (pathname === "/api/logout" && m === "POST") {
    return send(res, 200, { ok: true }, { "Set-Cookie": auth.logout(req) });
  }

  if (!pathname.startsWith("/api/admin/")) return send(res, 404, { error: "接口不存在" });
  if (!auth.isAdmin(req)) return send(res, 401, { error: "请先登录" });

  const sub = pathname.slice("/api/admin".length);

  if (sub === "/me" && m === "GET") return send(res, 200, { ok: true, upload: oss.enabled });

  if (sub === "/dashboard" && m === "GET") return send(res, 200, catalog.dashboard());
  if (sub === "/spotlight") {
    if (m === "PUT") {
      const body = await readBody(req);
      db.setSpotlight(body?.selected, body?.previous);
    }
    if (m === "GET" || m === "PUT") return send(res, 200, catalog.spotlightEditor());
  }
  if (sub === "/apps/move" && m === "POST") {
    const { id, position } = await readBody(req);
    db.moveApp(id, position);
    return send(res, 200, { ok: true });
  }

  if (sub === "/batches" || sub.startsWith("/batches/")) return batches.route(req,res,sub,params,readBody,send);

  if (sub === "/export" && m === "GET") {
    const name = `cloned-ios-apps-${new Date().toISOString().slice(0, 10)}.json`;
    return send(res, 200, db.exportAll(), { "Content-Disposition": `attachment; filename="${name}"` });
  }

  if (sub === "/apps") {
    if (m === "GET") {
      const items = db.listAdmin().map((app) => ({ ...app, icon: app.icon || icons.get(app.folder) }));
      return send(res, 200, { items });
    }
    if (m === "POST") {
      const body=await readBody(req);
      batches.service.validateSingle(body);
      const id = db.createApp(body);
      return send(res, 201, db.getApp(id));
    }
  }

  if (sub === "/apps/batch" && m === "POST") {
    const body = await readBody(req);
    if (body.visible === true && Array.isArray(body.ids)) {
      for (const id of body.ids) {
        const a = Number.isInteger(id) && db.getApp(id);
        if (a && !a.visible) batches.service.validateSingle({...a,visible:true},a);
      }
    }
    return send(res, 200, { changed: db.setFlags(body.ids, body) });
  }

  const hit = /^\/apps\/(\d+)$/.exec(sub);
  if (hit) {
    const id = Number(hit[1]);
    if (m === "GET") {
      const app = db.getApp(id);
      return app ? send(res, 200, app) : send(res, 404, { error: "作品不存在" });
    }
    if (m === "PUT") {
      const body=await readBody(req);
      batches.service.validateSingle(body,db.getApp(id));
      const ok = db.updateApp(id, body);
      return ok ? send(res, 200, db.getApp(id)) : send(res, 404, { error: "作品不存在" });
    }
    if (m === "DELETE") {
      return db.deleteApp(id) ? send(res, 200, { ok: true }) : send(res, 404, { error: "作品不存在" });
    }
  }

  return send(res, 404, { error: "接口不存在" });
}

module.exports = http
  .createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url, "http://x");
    } catch {
      res.writeHead(400).end();
      return;
    }
    const { pathname } = url;

    if (pathname === "/api" || pathname.startsWith("/api/")) {
      try {
        await handleApi(req, res, pathname, url.searchParams);
      } catch (err) {
        if (err instanceof db.InputError) send(res, err.status, { error: err.message });
        else {
          console.error(err);
          send(res, 500, { error: "服务器内部错误" });
        }
      }
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    serveStatic(req, res, pathname);
  })
  .on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      console.error(`端口 ${requestedPort} 已被占用，请先关闭占用该端口的进程，或换个端口：node server/index.js ${requestedPort + 1}`);
      process.exit(1);
    }
    throw err;
  })
  .on("close", () => batches.service.close())
  .listen(requestedPort, process.env.APPSPACE_BIND, function () {
    const port = this.address().port;
    console.log(`Appspace 后端已启动：http://localhost:${port}/api/stats`);
    if (serveStatic.SERVE_FRONTEND) console.log(`前台（本地调试，素材读本地 resources/）：http://localhost:${port}/`);
    console.log(`后台：http://localhost:${port}/admin/${auth.enabled ? "" : "（未设置 ADMIN_PASSWORD，暂不可登录）"}`);
    console.log(`数据库：${path.relative(ROOT, db.DB_FILE)}`);
    console.log(`OSS 无损上传：${oss.enabled ? "已启用" : "未配置"}`);
  });
