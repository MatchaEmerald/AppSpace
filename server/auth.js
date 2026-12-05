const crypto = require("crypto");
const { sessions } = require("./db");

const COOKIE = "appspace_sid";
const TTL_MS = 7 * 24 * 3600 * 1000;
const MAX_FAILS = 5;
const LOCK_MS = 10 * 60 * 1000;

const salt = crypto.randomBytes(16);
const expected = process.env.ADMIN_PASSWORD ? crypto.scryptSync(process.env.ADMIN_PASSWORD, salt, 32) : null;
const fails = new Map();

const hash = (token) => crypto.createHash("sha256").update(token).digest("hex");

function readToken(req) {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]{64})`).exec(req.headers.cookie || "");
  return m ? m[1] : null;
}

function isAdmin(req) {
  const token = readToken(req);
  return !!token && sessions.valid(hash(token));
}

// 返回 { ok, status, error, cookie }
function login(req, password) {
  if (!expected) return { ok: false, status: 503, error: "服务端未设置 ADMIN_PASSWORD，后台不可用" };
  const ip = req.socket.remoteAddress || "";
  const rec = fails.get(ip);
  if (rec && rec.until > Date.now()) return { ok: false, status: 429, error: "尝试次数过多，请 10 分钟后再试" };

  const got = crypto.scryptSync(typeof password === "string" ? password : "", salt, 32);
  if (!crypto.timingSafeEqual(got, expected)) {
    const n = rec && !rec.until ? rec.n + 1 : 1;
    fails.set(ip, { n, until: n >= MAX_FAILS ? Date.now() + LOCK_MS : 0 });
    return { ok: false, status: 401, error: "密码错误" };
  }

  fails.delete(ip);
  const token = crypto.randomBytes(32).toString("hex");
  sessions.create(hash(token), TTL_MS);
  const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  return { ok: true, cookie: `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${TTL_MS / 1000}${secure}` };
}

function logout(req) {
  const token = readToken(req);
  if (token) sessions.remove(hash(token));
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
}

module.exports = { isAdmin, login, logout, enabled: !!expected };
