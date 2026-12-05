#!/usr/bin/env node
/**
 * Appspace 后端：/api（SQLite）+ 后台页面 /admin/。零依赖，需 Node 22.13+。
 * 用法（在项目根目录）：node server/index.js [port]      默认 3001，也可用环境变量 PORT
 * 后台密码通过环境变量 ADMIN_PASSWORD 设置，或写在项目根目录的 .env 中。
 */
const fs = require("fs");
const path = require("path");
const http = require("http");

const ROOT = path.resolve(__dirname, "..");
const ENV_FILE = path.join(ROOT, ".env");
if (fs.existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const db = require("./db");
const auth = require("./auth");
const oss = require("./oss");
const serveStatic = require("./static");

const port = Number(process.argv[2] || process.env.PORT || 3001);
const SEED_FILE = path.join(ROOT, "cloned-ios-apps.json");
const BODY_LIMIT = 2 * 1024 * 1024;

if (db.countApps() === 0 && fs.existsSync(SEED_FILE)) {
  const stats = db.importItems(JSON.parse(fs.readFileSync(SEED_FILE, "utf8")).items || [], false);
  console.log(`数据库为空，已从 cloned-ios-apps.json 导入 ${stats.inserted} 条作品`);
}

function send(res, status, data, headers = {}) {
  const body = data === undefined ? "" : JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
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

async function handleApi(req, res, pathname) {
  const m = req.method;

  if (pathname === "/api/apps" && m === "GET") {
    return send(res, 200, db.listPublic(), { "Cache-Control": "no-cache" });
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

  if (sub === "/uploads" && m === "POST") return send(res, 200, oss.signUpload(await readBody(req)));

  if (sub === "/export" && m === "GET") {
    const name = `cloned-ios-apps-${new Date().toISOString().slice(0, 10)}.json`;
    return send(res, 200, db.exportAll(), { "Content-Disposition": `attachment; filename="${name}"` });
  }

  if (sub === "/apps") {
    if (m === "GET") return send(res, 200, { items: db.listAdmin() });
    if (m === "POST") {
      const id = db.createApp(await readBody(req));
      return send(res, 201, db.getApp(id));
    }
  }

  if (sub === "/apps/batch" && m === "POST") {
    const body = await readBody(req);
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
      const ok = db.updateApp(id, await readBody(req));
      return ok ? send(res, 200, db.getApp(id)) : send(res, 404, { error: "作品不存在" });
    }
    if (m === "DELETE") {
      return db.deleteApp(id) ? send(res, 200, { ok: true }) : send(res, 404, { error: "作品不存在" });
    }
  }

  return send(res, 404, { error: "接口不存在" });
}

http
  .createServer(async (req, res) => {
    let pathname;
    try {
      pathname = new URL(req.url, "http://x").pathname;
    } catch {
      res.writeHead(400).end();
      return;
    }

    if (pathname === "/api" || pathname.startsWith("/api/")) {
      try {
        await handleApi(req, res, pathname);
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
      console.error(`端口 ${port} 已被占用，请先关闭占用该端口的进程，或换个端口：node server/index.js ${port + 1}`);
      process.exit(1);
    }
    throw err;
  })
  .listen(port, () => {
    console.log(`Appspace 后端已启动：http://localhost:${port}/api/apps`);
    console.log(`后台：http://localhost:${port}/admin/${auth.enabled ? "" : "（未设置 ADMIN_PASSWORD，暂不可登录）"}`);
    console.log(`数据库：${path.relative(ROOT, db.DB_FILE)}`);
    console.log(`OSS 直传：${oss.enabled ? "已启用" : "未配置（后台只能手动填写素材路径）"}`);
  });
