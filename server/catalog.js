/**
 * 前台公开接口的数据层：按页面区块统计、挑选、筛选、排序和搜索已上架作品。
 * 每日随机以 UTC 日期为种子，同一天内所有访客看到的首页一致。
 */
const db = require("./db");
const icons = require("./icons");
const picks = require("./spotlight");

const TECHS = ["Swift", "OC", "Flutter", "RN", "Other"];
const MEDIA = ["all", "video", "shots", "any"];
const SORTS = ["featured", "name", "shots", "random"];
const WALL_COUNT = 24;
const SEARCH_LIMIT = 40;
const MAX_PAGE_SIZE = 1000;

function rng(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(arr, rand) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const daySeed = () => Number(new Date().toISOString().slice(0, 10).replace(/-/g, ""));

function normTech(raw) {
  const t = (raw.tech || "").trim();
  if (TECHS.includes(t) && t !== "Other") return t;
  const f = raw.folder || "";
  if (/sw(?:if|fi)t/i.test(f)) return "Swift";
  if (/flutter/i.test(f)) return "Flutter";
  if (/-oc(?:-|$)/i.test(f)) return "OC";
  if (/-rn(?:-|$)/i.test(f)) return "RN";
  return "Other";
}

function prepare(raw, order) {
  const name = (raw.name || raw.folder || "未命名").trim();
  const media = picks.prepareShots(raw.storeScreenshots || [], raw.storeListShots);
  const video = !!raw.demoRecording;
  const product = raw.product && typeof raw.product === "object" ? raw.product : null;
  return {
    raw,
    id: raw.folder || name,
    name,
    lname: name.toLowerCase(),
    tech: normTech(raw),
    order,
    product,
    ...media,
    shotCount: media.shots.length,
    video,
    media: media.shots.length + (video ? 1 : 0),
    inReel: !!raw.inReel,
    score: (raw.sortWeight || 0) * 4 + (video ? 2 : 0) + (media.shots.length ? 1 : 0),
    haystack: `${raw.projectId} ${name} ${raw.folder || ""} ${raw.bundleId || ""} ${product ? `${product.tagline || ""} ${product.category || ""}` : ""}`.toLowerCase(),
  };
}

let cache = null;
function catalog() {
  const key = `${db.dataVersion()}:${icons.version()}`;
  if (cache && cache.key === key) return cache;
  const data = db.listPublic();
  const apps = data.items.map(prepare);
  cache = { key, generatedAt: data.generatedAt, apps, byId: new Map(apps.map((a) => [a.id, a])), daily: null };
  return cache;
}

/* ---------- 输出结构：每个区块只返回自己用到的字段，截图均已按序号排好 ---------- */

function ident(a) {
  const out = { projectId: a.raw.projectId, folder: a.id, name: a.name, tech: a.tech };
  const icon = a.raw.icon || icons.get(a.id);
  if (icon) out.icon = icon;
  return out;
}
function withText(out, a, keys) {
  for (const k of keys) if (a.product && a.product[k]) out[k] = a.product[k];
  return out;
}

// 作品墙卡片 / 索引行：画廊悬停翻看需要全部展示截图，索引预览只用前几张（由 shots 参数限制）
const card = (a, maxShots) => ({
  ...withText(ident(a), a, ["tagline"]),
  shotCount: a.shotCount,
  hasVideo: a.video,
  showcase: maxShots ? a.showcase.slice(0, maxShots) : a.showcase,
});
// 搜索面板条目
const hit = (a) => ({ ...ident(a), shotCount: a.shotCount, hasVideo: a.video });
// 详情页底部“下一个作品”和翻页
const mini = (a) => ({ ...ident(a), cover: a.showcase[0] || null });
// 演示影院卡片
const reelCard = (a) => ({ ...ident(a), video: a.raw.demoRecording, poster: a.showcase[0] || null });
// 今日精选：主屏封面 + 两侧浮动截图
const spotCard = (a) => ({
  ...withText(ident(a), a, ["category", "tagline", "summary"]),
  shotCount: a.shotCount,
  video: a.raw.demoRecording,
  showcase: a.showcase.slice(0, 3),
});

function full(a) {
  const out = { ...ident(a), bundleId: a.raw.bundleId || "", shots: a.shots, video: a.raw.demoRecording || null };
  if (a.raw.storeListShots) out.storeListShots = a.raw.storeListShots;
  if (a.product) {
    const { source, ...product } = a.product;
    out.product = product;
  }
  return out;
}

/* ---------- 首页 ---------- */

function stats() {
  const c = catalog();
  const techs = {};
  let videos = 0,
    shots = 0;
  for (const a of c.apps) {
    techs[a.tech] = (techs[a.tech] || 0) + 1;
    if (a.video) videos++;
    shots += a.shotCount;
  }
  return {
    generatedAt: c.generatedAt,
    apps: c.apps.length,
    videos,
    reelCount: c.apps.filter((a) => a.inReel && a.video).length,
    shots,
    techs: Object.fromEntries(TECHS.filter((t) => techs[t]).map((t) => [t, techs[t]])),
  };
}

function daily() {
  const c = catalog();
  const seed = daySeed();
  if (c.daily && c.daily.seed === seed) return c.daily;

  // 首屏大图墙：有演示录屏、截图完整的作品视觉完成度最高，优先入选
  const wallRand = rng(seed ^ 0x51ed);
  const firsts = c.apps.filter((a) => a.cleanFirst);
  const rank = (a) => (a.video ? 2 : 0) + (a.shotCount >= 5 ? 1 : 0);
  const wall = [3, 2, 1, 0].flatMap((r) => shuffle(firsts.filter((a) => rank(a) === r), wallRand)).slice(0, WALL_COUNT);

  const candidates = c.apps.filter((a) => picks.eligible(a.video, a.showcase));
  const withIcon = candidates.filter((a) => a.raw.icon || icons.get(a.id));
  const automatic = shuffle(withIcon.length >= picks.LIMIT ? withIcon : candidates, rng(seed)).slice(0, picks.LIMIT);
  const selected = candidates.filter((a) => a.raw.spotlightPosition).sort((a, b) => a.raw.spotlightPosition - b.raw.spotlightPosition);
  const spotlight = [...new Set([...selected, ...automatic])].slice(0, picks.LIMIT);
  const videos = c.apps.filter((a) => a.video);
  const reel = videos.filter((a) => a.inReel);

  c.daily = { seed, wall, spotlight, selected, automatic, candidates, reel, videoCount: videos.length };
  return c.daily;
}

// 大图墙只需要每个作品的首张截图
const wall = () => ({ items: daily().wall.map((a) => a.shots[0]) });
const spotlight = () => ({ items: daily().spotlight.map(spotCard) });
function spotlightEditor() {
  const { candidates, selected, automatic } = daily();
  const projectId = (a) => a.raw.projectId;
  return { limit: picks.LIMIT, candidates: candidates.map(ident), selected: selected.map(projectId), automatic: automatic.map(projectId) };
}
function reel() {
  const d = daily();
  return { total: d.videoCount, items: d.reel.map(reelCard) };
}

/* ---------- 作品墙 / 索引 ---------- */

function parseFilter(params) {
  const pick = (key, allowed, fallback) => (allowed.includes(params.get(key)) ? params.get(key) : fallback);
  return {
    media: pick("media", MEDIA, "all"),
    tech: pick("tech", TECHS, "all"),
    sort: pick("sort", SORTS, "featured"),
    q: (params.get("q") || "").trim().toLowerCase().slice(0, 100),
  };
}

const nameRank = (q) => (a) => (a.lname.startsWith(q) ? 0 : a.lname.includes(q) ? 1 : 2);

function filtered(c, f) {
  let base = c.apps;
  if (f.media === "video") base = base.filter((a) => a.video);
  else if (f.media === "shots") base = base.filter((a) => a.shotCount);
  else if (f.media === "any") base = base.filter((a) => a.media);
  if (f.q) base = base.filter((a) => a.haystack.includes(f.q));

  // 技术栈标签上的数量：在其余筛选条件下各技术栈的作品数
  const facets = { all: base.length };
  base.forEach((a) => (facets[a.tech] = (facets[a.tech] || 0) + 1));

  let list = f.tech === "all" ? base : base.filter((a) => a.tech === f.tech);
  const byOrder = (a, b) => a.order - b.order;
  const sorters = {
    featured: byOrder,
    name: (a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || byOrder(a, b),
    shots: (a, b) => b.media - a.media || byOrder(a, b),
  };
  if (f.sort === "random") list = shuffle(list, Math.random);
  else {
    list = list.slice().sort(sorters[f.sort]);
    if (f.q && f.sort !== "featured") {
      const rank = nameRank(f.q);
      list.sort((a, b) => rank(a) - rank(b));
    }
  }
  return { list, facets };
}

function list(params) {
  const f = parseFilter(params);
  const size = Math.min(MAX_PAGE_SIZE, Math.max(1, parseInt(params.get("size"), 10) || 20));
  const page = Math.max(1, parseInt(params.get("page"), 10) || 1);
  const { list, facets } = filtered(catalog(), f);
  return {
    total: list.length,
    page,
    size,
    facets,
    items: list.slice((page - 1) * size, page * size).map((a) => card(a, Math.max(0, parseInt(params.get("shots"), 10) || 0))),
  };
}

// 上一个 / 下一个沿用前台当前的筛选与排序；作品不在筛选结果里时按全部作品计算
function detail(folder, params) {
  const c = catalog();
  const app = c.byId.get(folder);
  if (!app) return null;
  let seq = filtered(c, parseFilter(params)).list;
  let index = seq.indexOf(app);
  if (index < 0) {
    seq = c.apps;
    index = seq.indexOf(app);
  }
  const n = seq.length;
  const around = (d) => (n > 1 ? mini(seq[(index + d + n) % n]) : null);
  return { item: full(app), index, total: n, prev: around(-1), next: around(1) };
}

/* ---------- 搜索面板 ---------- */

function search(params) {
  const q = (params.get("q") || "").trim().toLowerCase().slice(0, 100);
  if (!q) return { total: 0, items: [] };
  const limit = Math.min(SEARCH_LIMIT, Math.max(1, parseInt(params.get("limit"), 10) || SEARCH_LIMIT));
  const rank = nameRank(q);
  const hits = catalog()
    .apps.filter((a) => a.haystack.includes(q))
    .sort((a, b) => rank(a) - rank(b) || b.score - a.score);
  return { total: hits.length, items: hits.slice(0, limit).map(hit) };
}

function dashboard() {
  const d = daily();
  return {
    stats: stats(),
    total: db.countApps(),
    wall: d.wall.map((a) => ({ ...ident(a), cover: a.shots[0] })),
    spotlight: spotlight().items,
    reel: reel().items,
    collection: catalog().apps.slice(0, 5).map(mini),
  };
}

module.exports = { dashboard, stats, wall, spotlight, spotlightEditor, reel, list, detail, search };
