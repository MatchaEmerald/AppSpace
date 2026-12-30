(() => {
  "use strict";

  // 数据里的素材路径相对于站点根（/resources）
  const PROJECT_ROOT = "/";
  function isLocalHost(host) {
    if (host.startsWith("[")) {
      return host === "[::1]" || host === "[::]" || /^\[(?:f[cd][\da-f]{2}|fe[89ab][\da-f]):/.test(host);
    }
    if (/^(?:\d+\.){3}\d+$/.test(host)) {
      const [first, second] = host.split(".").map(Number);
      return first === 127 || first === 10 || (first === 192 && second === 168)
        || (first === 172 && second >= 16 && second <= 31) || (first === 169 && second === 254)
        || host === "0.0.0.0";
    }
    return !host.includes(".") || host.endsWith(".localhost") || host.endsWith(".local");
  }

  // 独立静态预览默认连接同一台机器的 Node 服务。Node 和 Docker 托管的页面提供同源 API。
  const localOrigin = location.protocol === "file:" ? "http://127.0.0.1:3001" : `${location.protocol}//${location.hostname}:3001`;
  const apiOrigin = isLocalHost(location.hostname.replace(/\.$/, ""))
    ? window.APPSPACE_CONFIG?.localApiOrigin || localOrigin
    : "https://appservice.lpbing.top";
  const API_ROOT = new URL("/api/", apiOrigin).href;

  const PAGE_SIZE = 20;
  const INDEX_SIZE = 1000;
  const PREVIEW_SHOTS = 5;
  const WALL_LAG = [0.5, 2.4, 1.2, 3.2];
  const WALL_HEAD = [0, 0.3, 0.1, 0.22];
  const WALL_PX = [0.02, 0.085, 0.045, 0.11];

  const TECH = {
    Swift: { label: "Swift", kind: "原生", full: "Swift 原生应用", color: "#FF6B4A" },
    OC: { label: "Objective-C", kind: "原生", full: "Objective-C 原生应用", color: "#8B7CFF" },
    Flutter: { label: "Flutter", kind: "跨平台", full: "Flutter 跨平台应用", color: "#4FB8FF" },
    RN: { label: "React Native", kind: "跨平台", full: "React Native 跨平台应用", color: "#3EE6C4" },
    Other: { label: "其他", kind: "应用", full: "iOS 应用", color: "#9A9AA3" },
  };
  const TECH_ORDER = ["Swift", "OC", "Flutter", "RN", "Other"];
  const SHOT_RATIO = 2796 / 1290;

  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finePointer = matchMedia("(hover: hover) and (pointer: fine)").matches;
  const canVT = typeof document.startViewTransition === "function" && !reduced;

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const byId = (id) => document.getElementById(id);

  const el = {
    progress: byId("progress"),
    nav: byId("nav"),
    themeToggle: byId("themeToggle"),
    openPalette: byId("openPalette"),
    hero: byId("top"),
    heroWall: byId("heroWall"),
    heroContent: byId("heroContent"),
    heroCount: byId("heroCount"),
    heroLead: byId("heroLead"),
    heroStats: byId("heroStats"),
    heroYear: byId("heroYear"),
    ticker: byId("ticker"),
    tickerTrack: byId("tickerTrack"),
    spotlight: byId("spotlight"),
    spotBg: byId("spotBg"),
    spotText: byId("spotText"),
    spotStage: byId("spotStage"),
    spotProgress: byId("spotProgress"),
    reel: byId("reel"),
    reelTrack: byId("reelTrack"),
    reelAll: byId("reelAll"),
    collection: byId("collection"),
    collectionCount: byId("collectionCount"),
    collectionNote: byId("collectionNote"),
    techFilter: byId("techFilter"),
    wall: byId("wall"),
    index: byId("index"),
    empty: byId("empty"),
    resetFilters: byId("resetFilters"),
    sentinel: byId("sentinel"),
    footer: $(".footer"),
    footerMeta: byId("footerMeta"),
    dock: byId("dock"),
    mediaFilter: byId("mediaFilter"),
    viewToggle: byId("viewToggle"),
    sortSelect: byId("sortSelect"),
    dockQuery: byId("dockQuery"),
    dockSearch: byId("dockSearch"),
    dockCount: byId("dockCount"),
    toTop: byId("toTop"),
    alpha: byId("alphaRail"),
    preview: byId("hoverPreview"),
    cursor: byId("cursor"),
    cursorLabel: byId("cursorLabel"),
    cursorDot: $(".cursor__dot"),
    cursorRing: $(".cursor__ring"),
    cursorPulse: $(".cursor__pulse"),
    detail: byId("detail"),
    detailScroll: byId("detailScroll"),
    detailPos: byId("detailPos"),
    detailPrev: byId("detailPrev"),
    detailNext: byId("detailNext"),
    palette: byId("palette"),
    paletteInput: byId("paletteInput"),
    paletteResults: byId("paletteResults"),
    lightbox: byId("lightbox"),
    lbTrack: byId("lbTrack"),
    lbCounter: byId("lbCounter"),
    lbPrev: byId("lbPrev"),
    lbNext: byId("lbNext"),
    lbClose: byId("lbClose"),
    toast: byId("toast"),
  };

  const state = {
    stats: null,
    cards: new Map(),
    reelApps: new Map(),
    list: [],
    total: 0,
    listSeq: 0,
    listReady: false,
    loading: false,
    retryAt: 0,
    rendered: 0,
    filter: "all",
    tech: "all",
    sort: "featured",
    query: "",
    view: "wall",
    alphaOn: false,
    current: null,
    ctx: null,
    details: new Map(),
    routeSeq: 0,
    detailPushed: false,
    detailLocked: false,
    autoplay: false,
    vtSource: null,
    lastFocus: null,
    lbApp: null,
    lbIndex: 0,
    baseTitle: document.title,
    spotPicks: [],
  };

  /* ================================================================
     utils
     ================================================================ */

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const CONFIG = Object.assign({ assetBase: "", ossResize: false }, window.APPSPACE_CONFIG || {});
  const ASSET_BASE = CONFIG.assetBase ? CONFIG.assetBase.replace(/\/?$/, "/") : PROJECT_ROOT;
  const REMOTE_ASSETS = ASSET_BASE !== PROJECT_ROOT;
  const IMG_STEPS = [240, 360, 540, 720, 960, 1290];
  const asset = (p) => (/^(?:[a-z]+:|\/)/i.test(p) ? p : ASSET_BASE + p);
  const url = (p) => (p ? esc(encodeURI(asset(p))) : "");
  const rawUrl = (p) => encodeURI(asset(p));
  // 按实际渲染宽度挑选档位，OSS 开启时只拉取对应分辨率
  function imgUrl(p, cssWidth) {
    const u = rawUrl(p);
    if (!CONFIG.ossResize || !cssWidth || /^data:/.test(u)) return u;
    const need = cssWidth * Math.min(2, devicePixelRatio || 1);
    const w = IMG_STEPS.find((s) => s >= need) || IMG_STEPS[IMG_STEPS.length - 1];
    return `${u}${u.includes("?") ? "&" : "?"}x-oss-process=image/resize,w_${w},m_lfit/quality,q_82/format,webp`;
  }
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const pad2 = (n) => String(n).padStart(2, "0");
  const pad3 = (n) => String(n).padStart(3, "0");
  const cssEsc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/"/g, '\\"'));
  const fmt = new Intl.NumberFormat("zh-CN");

  function hashStr(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  // 元素进入视口（含 margin 扩展范围）时执行一次
  function whenNear(node, margin, fn) {
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        fn();
      },
      { rootMargin: margin }
    );
    io.observe(node);
  }

  function isVisible(node) {
    if (!node) return false;
    const r = node.getBoundingClientRect();
    return r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  }

  let toastTimer;
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add("is-shown");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove("is-shown"), 1800);
  }

  let locks = 0;
  function lock() {
    if (locks++ === 0) document.documentElement.classList.add("is-locked");
  }
  function unlock() {
    if (locks > 0 && --locks === 0) document.documentElement.classList.remove("is-locked");
  }

  function countUp(node, to, dur = 1400) {
    if (reduced) return (node.textContent = fmt.format(to));
    const start = performance.now();
    const tick = (now) => {
      const p = Math.min(1, (now - start) / dur);
      node.textContent = fmt.format(Math.round(to * (1 - Math.pow(1 - p, 4))));
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  function pauseAll(root) {
    $$("video", root).forEach((v) => {
      try {
        v.pause();
      } catch {}
    });
  }

  /* ================================================================
     data
     ================================================================ */

  const toWebShot = (p) => /^resources\/store-screenshots/.test(p) ? p.replace(/^resources\/store-screenshots\//, "resources/store-screenshots-web/").replace(/\.png$/i, ".webp") : p;
  const toWebVideo = (p) => /^resources\/demo-recordings/.test(p) ? `resources/demo-recordings-web/${p.split("/").pop().replace(/\.[^.]+$/, "")}.mp4` : p;
  const seqNo = (p, k) => {
    const m = /(\d+)\.[a-z0-9]+$/i.exec(p);
    return m ? parseInt(m[1], 10) : k + 1;
  };

  // 接口返回原始 PNG 路径；页面优先加载压缩后的 WebP，失败时回退原图
  const shotImg = (p, k = 0) => {
    const src = toWebShot(p);
    return { type: "image", src, fallback: src !== p ? p : "", no: seqNo(src, k) };
  };

  // 各接口按区块只返回部分字段：详情给全部截图 shots，列表类给展示截图 showcase，翻页只给封面 cover
  function normalize(raw) {
    const name = (raw.name || raw.folder || "未命名").trim();
    const shots = (raw.shots || []).map(shotImg);
    // 商店列表图（内购价目页）不适合作展示，展示位只用其余截图
    const storeList = new Set(Array.isArray(raw.storeListShots) ? raw.storeListShots : []);
    const clean = shots.filter((s) => !storeList.has(s.no));
    const showcase = raw.showcase ? raw.showcase.map(shotImg) : clean.length ? clean : shots;
    const cover = raw.cover ? shotImg(raw.cover) : showcase[0] || null;

    let video = null;
    if (raw.video) {
      const src = toWebVideo(raw.video);
      const poster = raw.poster ? shotImg(raw.poster) : cover;
      video = { type: "video", src, fallback: raw.video !== src ? raw.video : "", poster: poster ? poster.src : "", file: raw.video.split("/").pop() };
    }
    const product = raw.product || (raw.tagline || raw.category || raw.summary ? { tagline: raw.tagline, category: raw.category, summary: raw.summary } : null);

    return {
      id: raw.folder || name,
      projectId: raw.projectId || "",
      name,
      bundleId: raw.bundleId || "",
      tech: TECH[raw.tech] ? raw.tech : "Other",
      icon: raw.icon || "",
      shots,
      shotCount: raw.shotCount != null ? raw.shotCount : shots.length,
      video,
      hasVideo: !!(video || raw.hasVideo),
      media: video ? [video, ...shots] : shots,
      showcase,
      cover,
      product,
      hue: hashStr(name) % 360,
      letter: (name.match(/[A-Za-z0-9\u4e00-\u9fa5]/) || ["A"])[0].toUpperCase(),
    };
  }

  // 作品墙 / 索引的卡片，悬停翻看和预览按 id 取用
  function rememberCard(raw) {
    const app = normalize(raw);
    state.cards.set(app.id, app);
    return app;
  }

  async function api(path, params) {
    const qs = new URLSearchParams(Object.entries(params || {}).filter(([, v]) => v !== "" && v != null && v !== "all")).toString();
    const res = await fetch(API_ROOT + path + (qs ? `?${qs}` : ""), { cache: "no-cache", credentials: "omit" });
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    return res.json();
  }

  const filterParams = () => ({ media: state.filter, tech: state.tech, sort: state.sort, q: state.query });

  /* ---------- icon colour ---------- */

  const toneCache = new Map();
  function rgbToHsl(r, g, b) {
    r /= 255;
    g /= 255;
    b /= 255;
    const max = Math.max(r, g, b),
      min = Math.min(r, g, b),
      l = (max + min) / 2;
    let h = 0,
      s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
    }
    return { h: Math.round(h), s, l };
  }
  function iconTone(app) {
    if (toneCache.has(app.id)) return toneCache.get(app.id);
    const src = app.icon;
    const p = new Promise((resolve) => {
      if (!src) return resolve(null);
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement("canvas");
          c.width = c.height = 24;
          const ctx = c.getContext("2d", { willReadFrequently: true });
          ctx.drawImage(img, 0, 0, 24, 24);
          const d = ctx.getImageData(0, 0, 24, 24).data;
          let r = 0,
            g = 0,
            b = 0,
            w = 0;
          for (let i = 0; i < d.length; i += 4) {
            const max = Math.max(d[i], d[i + 1], d[i + 2]);
            const min = Math.min(d[i], d[i + 1], d[i + 2]);
            const sat = max ? (max - min) / max : 0;
            const wt = 0.04 + sat * sat * (max / 255);
            r += d[i] * wt;
            g += d[i + 1] * wt;
            b += d[i + 2] * wt;
            w += wt;
          }
          resolve(rgbToHsl(r / w, g / w, b / w));
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      // 跨域读取像素需要 OSS 允许 GET 跨域；未配置时加载失败，退回默认配色
      if (REMOTE_ASSETS) img.crossOrigin = "anonymous";
      img.src = rawUrl(src);
    });
    toneCache.set(app.id, p);
    return p;
  }
  function palette(app, tone) {
    const h = tone ? tone.h : app.hue;
    const s = tone ? (tone.s < 0.12 ? 10 : clamp(tone.s * 100, 45, 85)) : 70;
    return { h, s, c1: `hsl(${h} ${s}% 52%)`, c2: `hsl(${(h + 40) % 360} ${s}% 42%)` };
  }

  /* ================================================================
     templates
     ================================================================ */

  const skeletonCap = `<span class="skeleton skeleton--icon"></span><div class="skeleton-stack"><i class="skeleton skeleton--line"></i><i class="skeleton skeleton--line" style="width:55%"></i></div>`;

  function iconHTML(app) {
    return `<span class="app-icon" style="--h:${app.hue}" data-letter="${esc(app.letter)}">${
      app.icon ? `<img src="${url(app.icon)}" alt="" loading="lazy" decoding="async" data-role="icon">` : ""
    }</span>`;
  }
  // 不写 src，由 lazy 观察器进入视口附近时按渲染宽度填充，避免首屏外的图片消耗流量
  function imgHTML(m, alt = "", extra = "") {
    if (!m) return "";
    return `<img data-src="${esc(m.src)}"${m.fallback ? ` data-fallback="${url(m.fallback)}"` : ""} alt="${esc(alt)}" decoding="async" draggable="false"${extra}>`;
  }
  function videoSources(v) {
    return `<source src="${url(v.src)}" type="video/mp4">${v.fallback ? `<source src="${url(v.fallback)}">` : ""}`;
  }
  const appHref = (app) => `#/app/${encodeURIComponent(app.id)}`;
  const typeArt = (app) =>
    `<div class="tile__type" style="--h:${app.hue}">${iconHTML(app)}<strong>${esc(app.name)}</strong><span>${esc(TECH[app.tech].label)} · 暂无截图</span></div>`;

  function tileHTML(app, i, col) {
    const t = TECH[app.tech];
    const delay = `transition-delay:${col * 70}ms;--h:${app.hue}`;
    const k = WALL_PX[col % WALL_PX.length];
    if (!app.cover) {
      return `<a class="tile tile--type" href="${appHref(app)}" data-id="${esc(app.id)}" data-cursor="查看" style="${delay}" data-px="${k}">
        <div class="tile__frame" data-vt-src="${esc(app.id)}">${typeArt(app)}</div>
      </a>`;
    }
    const n = app.showcase.length;
    const segs =
      n > 1
        ? `<div class="tile__hud"><div class="tile__segs">${app.showcase.map((_, j) => `<i${j ? "" : ' class="is-on"'}></i>`).join("")}</div><span class="tile__count"><b>01</b>/${pad2(n)}</span></div>`
        : "";
    const tag = app.product && app.product.tagline;
    const meta = tag || [t.label, app.shotCount ? `${app.shotCount} 张截图` : ""].filter(Boolean).join(" · ");
    return `<a class="tile" href="${appHref(app)}" data-id="${esc(app.id)}" data-cursor="查看" style="${delay}" data-px="${k}">
      <div class="tile__frame" data-vt-src="${esc(app.id)}">
        ${imgHTML(app.cover, `${app.name} 预览`, ' class="tile__img"')}
        ${segs}
        <span class="tile__ring" aria-hidden="true"></span>
      </div>
      <div class="tile__cap">
        ${iconHTML(app)}
        <div><strong>${esc(app.name)}</strong><span>${esc(meta)}</span></div>
        <span class="tile__go" aria-hidden="true"><svg><use href="#i-arrow"/></svg></span>
      </div>
    </a>`;
  }

  function rowHTML(app, i) {
    const t = TECH[app.tech];
    return `<li class="row"><a href="${appHref(app)}" data-id="${esc(app.id)}" data-cursor="查看">
      <span class="row__no">${pad3(i + 1)}</span>
      <span class="row__name">${iconHTML(app)}<span>${esc(app.name)}</span></span>
      <span class="row__tech" style="--dot:${t.color}"><i></i>${esc(t.label)}</span>
      <span class="row__media">${app.product && app.product.tagline ? esc(app.product.tagline) : app.shotCount ? `${app.shotCount} 张截图` : "暂无截图"}</span>
      <span class="row__arrow"><svg><use href="#i-arrow"/></svg></span>
    </a></li>`;
  }

  function reelCardHTML(app, i) {
    return `<a class="reel-card" href="${appHref(app)}" data-id="${esc(app.id)}" data-autoplay data-cursor="播放" data-cursor-icon="play" style="--glow:${app.hue}">
      <div class="phone phone--reel">
        <div class="phone__screen reel-card__screen" data-vt-src="${esc(app.id)}">
          ${imgHTML({ src: app.video.poster }, `${app.name} 演示封面`)}
          <video muted playsinline loop preload="none"></video>
          <span class="reel-card__live"><i></i>Live Preview</span>
          <span class="reel-card__bar"><i></i></span>
        </div>
      </div>
      <div class="reel-card__cap">${iconHTML(app)}<div><strong>${esc(app.name)}</strong><span>${esc(TECH[app.tech].label)}</span></div><em>${pad2(i + 1)}</em></div>
    </a>`;
  }

  /* ================================================================
     parallax engine
     ================================================================ */

  const px = { visible: new Set(), offsets: new WeakMap(), io: null };
  px.io = new IntersectionObserver(
    (entries) => {
      entries.forEach((e) => (e.isIntersecting ? px.visible.add(e.target) : px.visible.delete(e.target)));
      frame.dirty = true;
    },
    { rootMargin: "25% 0px" }
  );
  function pxObserve(node) {
    if (node && !reduced) px.io.observe(node);
  }
  function pxScan(root) {
    $$("[data-px]", root).forEach(pxObserve);
  }
  function pxForget(root) {
    $$("[data-px]", root).forEach((n) => {
      px.io.unobserve(n);
      px.visible.delete(n);
    });
  }
  function updateParallax() {
    const vh = innerHeight;
    px.visible.forEach((node) => {
      if (!node.isConnected) return px.visible.delete(node);
      const r = node.getBoundingClientRect();
      if (!r.height) return;
      const k = parseFloat(node.dataset.px);
      const prev = px.offsets.get(node) || 0;
      const center = r.top + r.height / 2 - prev;
      const off = clamp((center - vh / 2) * k, -260, 260);
      px.offsets.set(node, off);
      node.style.translate = `0 ${off.toFixed(1)}px`;
    });
  }

  const revealIO = new IntersectionObserver(
    (entries) =>
      entries.forEach((e) => {
        if (e.isIntersecting) {
          e.target.classList.add("is-in");
          revealIO.unobserve(e.target);
        }
      }),
    { threshold: 0.1, rootMargin: "0px 0px -4% 0px" }
  );

  /* ================================================================
     lazy media
     ================================================================ */

  const lazyIO = new IntersectionObserver(
    (entries) =>
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        lazyIO.unobserve(e.target);
        loadImg(e.target);
      }),
    { rootMargin: "480px 720px" }
  );
  function loadImg(img) {
    const p = img.dataset.src;
    if (!p) return;
    img.removeAttribute("data-src");
    const w = img.getBoundingClientRect().width || (img.parentElement && img.parentElement.clientWidth) || 0;
    img.src = imgUrl(p, w);
  }
  function lazyScan(node) {
    if (node.nodeType !== 1) return;
    if (node.matches("img[data-src]")) lazyIO.observe(node);
    node.querySelectorAll("img[data-src]").forEach((i) => lazyIO.observe(i));
  }
  function lazyDrop(node) {
    if (node.nodeType !== 1) return;
    if (node.matches("img[data-src]")) lazyIO.unobserve(node);
    node.querySelectorAll("img[data-src]").forEach((i) => lazyIO.unobserve(i));
  }
  new MutationObserver((muts) =>
    muts.forEach((m) => {
      m.removedNodes.forEach(lazyDrop);
      m.addedNodes.forEach(lazyScan);
    })
  ).observe(document.body, { childList: true, subtree: true });

  // 解码完成后再替换 src，切换时不会出现空白帧
  const decoded = new Map();
  function preload(p, w) {
    const u = imgUrl(p, w);
    if (!decoded.has(u)) {
      const im = new Image();
      im.decoding = "async";
      im.src = u;
      decoded.set(
        u,
        (im.decode ? im.decode() : new Promise((r, j) => ((im.onload = r), (im.onerror = j)))).then(
          () => u,
          () => u
        )
      );
    }
    return decoded.get(u);
  }
  function swapImg(img, p, isCurrent) {
    const w = img.getBoundingClientRect().width;
    img.removeAttribute("data-src");
    return preload(p, w).then((u) => {
      if (isCurrent && !isCurrent()) return;
      if (img.src !== new URL(u, location.href).href) img.src = u;
    });
  }

  /* ================================================================
     hero
     ================================================================ */

  let heroCols = [];
  const HERO_SPEED = [0.32, -0.12, 0.48, -0.04, 0.24, -0.28];

  // paths 为后端按每日种子挑好的截图；传 null 时先铺骨架
  function buildHeroWall(paths) {
    const COLS = 6,
      PER = 4;
    el.heroWall.innerHTML = Array.from({ length: COLS }, (_, c) => {
      const cells = Array.from({ length: PER * 2 }, (_, j) => {
        const p = paths && paths[c * PER + (j % PER)];
        const cls = paths ? "hero__shot" : "hero__shot skeleton";
        return `<div class="${cls}"${j >= PER ? ' aria-hidden="true"' : ""}>${p ? imgHTML(shotImg(p)) : ""}</div>`;
      }).join("");
      return `<div class="hero__col"><div class="hero__col-inner" style="--dur:${72 + c * 12}s">${cells}</div></div>`;
    }).join("");
    heroCols = $$(".hero__col", el.heroWall);
  }

  function buildHero(stats) {
    el.heroCount.closest("h1").setAttribute("aria-label", `${stats.apps} 款应用，汇成一座作品馆`);
    splitHeroText();

    const techs = Object.keys(stats.techs).filter((t) => t !== "Other").length;
    el.heroYear.textContent = new Date().getFullYear();
    el.heroLead.textContent = `Swift、Objective-C、Flutter 与 React Native，从原生到跨平台。这里收录 ${fmt.format(stats.shots)} 张商店截图与 ${stats.videos} 段真机演示录屏。`;
    countUp(el.heroCount, stats.apps, 1800);
    $$("dd", el.heroStats).forEach((dd, i) => countUp(dd, [stats.apps, stats.videos, stats.shots, techs][i]));
  }

  const splitChars = (text, offset = 0) =>
    Array.from(text)
      .map((c, i) => `<span class="ch" style="--i:${i + offset}">${c === " " ? "&nbsp;" : esc(c)}</span>`)
      .join("");

  function splitHeroText() {
    let n = 0;
    $$("[data-split]", el.hero).forEach((node) => {
      const text = node.textContent;
      node.innerHTML = splitChars(text, n);
      n += text.length;
    });
    const rot = byId("heroRotator");
    if (rot) {
      const words = (rot.dataset.words || "").split("|").filter(Boolean);
      rot.innerHTML = words.map((w, i) => `<span class="hero__rot-word${i ? "" : " is-on"}">${splitChars(w)}</span>`).join("");
      if (!reduced && words.length > 1) {
        let k = 0;
        setInterval(() => {
          if (document.hidden || scrollY > innerHeight) return;
          const nodes = rot.children;
          nodes[k].classList.replace("is-on", "is-off");
          const prev = nodes[k];
          setTimeout(() => prev.classList.remove("is-off"), 900);
          k = (k + 1) % nodes.length;
          nodes[k].classList.add("is-on");
        }, 3200);
      }
    }
    requestAnimationFrame(() => el.hero.classList.add("is-ready"));
  }

  /* ================================================================
     ticker
     ================================================================ */

  const ticker = { x: 0, w: 0, dir: 1, visible: false };
  function buildTicker(stats) {
    const words = ["Swift", "Objective-C", "Flutter", "React Native", `${stats.apps} Apps`, `${stats.videos} Demos`];
    const group = `<div class="ticker__group">${words
      .concat(words)
      .map((w, i) => `<span class="${i % 2 ? "o" : ""}">${esc(w)}</span><span class="star">✦</span>`)
      .join("")}</div>`;
    el.tickerTrack.innerHTML = group + group;
    measureTicker();
    new IntersectionObserver((e) => (ticker.visible = e[0].isIntersecting)).observe(el.ticker);
  }
  function measureTicker() {
    const g = el.tickerTrack.firstElementChild;
    ticker.w = g ? g.offsetWidth : 0;
  }
  function updateTicker(vel) {
    if (!ticker.visible || !ticker.w || reduced) return;
    if (Math.abs(vel) > 0.3) ticker.dir = vel > 0 ? 1 : -1;
    ticker.x -= (0.7 + Math.min(Math.abs(vel) * 0.35, 30)) * ticker.dir;
    if (ticker.x <= -ticker.w) ticker.x += ticker.w;
    if (ticker.x > 0) ticker.x -= ticker.w;
    el.tickerTrack.style.transform = `translate3d(${ticker.x.toFixed(1)}px,0,0)`;
  }

  /* ================================================================
     spotlight (pinned scroll story)
     ================================================================ */

  const spot = { n: 0, active: -1, texts: [], screens: [], floatsA: [], floatsB: [], bgs: [], bars: [], phone: null, screen: null, fa: null, fb: null };

  function spotlightSkeleton() {
    el.spotText.innerHTML = `<article class="spot is-active spot--skeleton" aria-hidden="true">
      <p class="skeleton skeleton--line" style="width:9em"></p>
      <p class="skeleton spot__name skeleton--title"></p>
      <div class="spot__meta"><span class="skeleton skeleton--icon"></span><div class="skeleton-stack"><i class="skeleton skeleton--line" style="width:16em"></i><i class="skeleton skeleton--line" style="width:10em"></i></div></div>
      <div class="spot__desc skeleton-stack"><i class="skeleton skeleton--line"></i><i class="skeleton skeleton--line"></i><i class="skeleton skeleton--line" style="width:60%"></i></div>
    </article>`;
    el.spotStage.innerHTML = `<div class="phone phone--spot"><div class="phone__screen skeleton"></div></div>`;
  }

  function buildSpotlight(picks) {
    state.spotPicks = picks;
    if (!picks.length) {
      el.spotlight.hidden = true;
      return;
    }
    spot.n = picks.length;
    el.spotlight.style.setProperty("--n", picks.length);

    el.spotText.innerHTML = picks
      .map((a, i) => {
        const t = TECH[a.tech];
        const pr = a.product;
        return `<article class="spot" data-i="${i}">
          <p class="spot__no"><b>${pad2(i + 1)}</b> / ${pad2(picks.length)}${pr && pr.category ? `<span>${esc(pr.category)}</span>` : ""}</p>
          <h3 class="spot__name">${esc(a.name)}</h3>
          <div class="spot__meta">${iconHTML(a)}<div><strong>${esc(pr && pr.tagline ? pr.tagline : t.full)}</strong><span>${esc(t.label)} · ${a.shotCount} 张商店截图 · 演示录屏</span></div></div>
          <p class="spot__desc">${esc(pr && pr.summary ? pr.summary : `以 ${t.label} ${t.kind}构建。点击播放，直接在手机里观看完整的真机交互录屏。`)}</p>
          <div class="spot__actions">
            <button class="btn btn--primary btn--sm" data-spot-play="${i}"><svg><use href="#i-play"/></svg>播放演示</button>
            <a class="btn btn--ghost btn--sm" href="${appHref(a)}" data-vt-from="#spotScreen">查看作品 <svg><use href="#i-arrow"/></svg></a>
          </div>
        </article>`;
      })
      .join("");

    const side = (a, k) => a.showcase[k + 1] || a.showcase[k] || a.showcase[0];
    el.spotStage.innerHTML = `
      <div class="spot-float spot-float--a">${picks.map((a, i) => imgHTML(side(a, 0), "", ` data-i="${i}"`)).join("")}</div>
      <div class="phone phone--spot">
        <div class="phone__screen" id="spotScreen" data-vt-src="">${picks
          .map((a, i) => imgHTML({ src: a.video.poster }, `${a.name} 演示封面`, ` class="spot-screen" data-i="${i}"`))
          .join("")}</div>
      </div>
      <div class="spot-float spot-float--b">${picks.map((a, i) => imgHTML(side(a, 1), "", ` data-i="${i}"`)).join("")}</div>`;

    el.spotBg.innerHTML = picks
      .map((a, i) => {
        const p = palette(a, null);
        return `<div class="spot-bg" data-i="${i}" style="--c1:${p.c1};--c2:${p.c2}"></div>`;
      })
      .join("");
    el.spotProgress.innerHTML = picks
      .map((a, i) => `<button data-i="${i}" aria-label="跳转到 ${esc(a.name)}"><i></i><span>${pad2(i + 1)} ${esc(a.name)}</span></button>`)
      .join("");

    spot.texts = $$(".spot", el.spotText);
    spot.screens = $$(".spot-screen", el.spotStage);
    spot.floatsA = $$(".spot-float--a img", el.spotStage);
    spot.floatsB = $$(".spot-float--b img", el.spotStage);
    spot.bgs = $$(".spot-bg", el.spotBg);
    spot.bars = $$("button", el.spotProgress);
    spot.phone = $(".phone--spot", el.spotStage);
    spot.screen = byId("spotScreen");
    spot.fa = $(".spot-float--a", el.spotStage);
    spot.fb = $(".spot-float--b", el.spotStage);

    picks.forEach((a, i) =>
      iconTone(a).then((tone) => {
        if (!tone) return;
        const p = palette(a, tone);
        spot.bgs[i].style.setProperty("--c1", p.c1);
        spot.bgs[i].style.setProperty("--c2", p.c2);
      })
    );

    setSpot(0);

    el.spotProgress.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-i]");
      if (!b) return;
      const r = el.spotlight.getBoundingClientRect();
      const total = r.height - innerHeight;
      const top = scrollY + r.top + ((Number(b.dataset.i) + 0.15) / spot.n) * total;
      scrollTo({ top, behavior: "smooth" });
    });
    el.spotText.addEventListener("click", (e) => {
      const b = e.target.closest("[data-spot-play]");
      if (b) playSpot(Number(b.dataset.spotPlay));
    });
  }

  function setSpot(i) {
    spot.active = i;
    const on = (list) => list.forEach((n) => n.classList.toggle("is-active", Number(n.dataset.i) === i));
    on(spot.texts);
    on(spot.screens);
    on(spot.floatsA);
    on(spot.floatsB);
    on(spot.bgs);
    on(spot.bars);
    const v = $("video", spot.screen);
    if (v) v.remove();
    if (spot.screen) spot.screen.dataset.vtSrc = state.spotPicks[i] ? state.spotPicks[i].id : "";
  }

  function playSpot(i) {
    const app = state.spotPicks[i];
    if (!app || !app.video) return;
    if (spot.active !== i) setSpot(i);
    const old = $("video", spot.screen);
    if (old) old.remove();
    spot.screen.insertAdjacentHTML(
      "beforeend",
      `<video playsinline controls poster="${url(app.video.poster)}">${videoSources(app.video)}</video>`
    );
    const v = $("video", spot.screen);
    v.play().catch(() => {
      v.muted = true;
      v.play().catch(() => {});
    });
  }

  function updateSpotlight(vh) {
    if (!spot.n) return;
    const r = el.spotlight.getBoundingClientRect();
    if (r.bottom < 0 || r.top > vh) return;
    const total = r.height - vh;
    const p = clamp(-r.top / total, 0, 0.99999);
    const f = p * spot.n;
    const i = Math.floor(f);
    const local = f - i;
    if (i !== spot.active) setSpot(i);
    spot.bars.forEach((b, k) => b.querySelector("i").style.setProperty("--p", k < i ? 1 : k === i ? local.toFixed(3) : 0));
    if (reduced) return;
    const m = local - 0.5;
    spot.fa.style.transform = `translate3d(0,${(-m * 160).toFixed(1)}px,0) rotate(-8deg)`;
    spot.fb.style.transform = `translate3d(0,${(m * 220).toFixed(1)}px,0) rotate(6deg)`;
    spot.phone.style.setProperty("--dy", `${(m * -14).toFixed(2)}deg`);
    spot.phone.style.setProperty("--dx", `${(m * 5).toFixed(2)}deg`);
  }

  /* ================================================================
     reel
     ================================================================ */

  function reelSkeleton() {
    const card = `<div class="reel-card reel-card--skeleton" aria-hidden="true">
      <div class="phone phone--reel"><div class="phone__screen skeleton"></div></div>
      <div class="reel-card__cap">${skeletonCap}</div>
    </div>`;
    el.reelTrack.innerHTML = card.repeat(6);
  }

  function buildReel(list, total) {
    if (!list.length) {
      el.reel.hidden = true;
      $$('a[href="#reel"]').forEach((link) => { link.hidden = true; });
      return;
    }
    list.forEach((a) => state.reelApps.set(a.id, a));
    el.reelTrack.innerHTML =
      list.map(reelCardHTML).join("") +
      `<button class="reel-more" id="reelMore" data-cursor="全部"><div><b>${total}</b>段演示录屏</div><span><svg><use href="#i-arrow"/></svg></span></button>`;
    byId("reelMore").addEventListener("click", showAllVideos);
    if (finePointer) {
      enableDragScroll(el.reelTrack);
      bindReelHover();
    }
  }

  function bindReelHover() {
    let hovered = null,
      timer = 0;
    const start = (card) => {
      const app = state.reelApps.get(card.dataset.id);
      const v = $("video", card);
      if (!app || !v) return;
      const bar = $(".reel-card__bar i", card);
      v.onplaying = () => card.classList.add("is-previewing");
      v.ontimeupdate = () => bar.style.setProperty("--p", v.duration ? (v.currentTime / v.duration).toFixed(3) : 0);
      v.onerror = () => {
        if (app.video.fallback && !v.dataset.fb) {
          v.dataset.fb = "1";
          v.src = rawUrl(app.video.fallback);
          v.play().catch(() => {});
        }
      };
      v.src = rawUrl(app.video.src);
      v.play().catch(() => {});
    };
    const stop = (card) => {
      if (!card) return;
      const v = $("video", card);
      card.classList.remove("is-previewing");
      if (v) {
        v.pause();
        v.removeAttribute("src");
        delete v.dataset.fb;
        v.load();
      }
    };
    el.reelTrack.addEventListener("pointerover", (e) => {
      if (e.pointerType !== "mouse") return;
      const card = e.target.closest(".reel-card");
      if (card === hovered) return;
      clearTimeout(timer);
      stop(hovered);
      hovered = card;
      if (card) timer = setTimeout(() => start(card), 220);
    });
    el.reelTrack.addEventListener("pointerleave", () => {
      clearTimeout(timer);
      stop(hovered);
      hovered = null;
    });
  }

  function enableDragScroll(track) {
    let down = false,
      moved = false,
      startX = 0,
      startLeft = 0,
      lastX = 0,
      vel = 0,
      raf = 0;
    track.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      down = true;
      moved = false;
      startX = lastX = e.clientX;
      startLeft = track.scrollLeft;
      vel = 0;
      cancelAnimationFrame(raf);
    });
    window.addEventListener("pointermove", (e) => {
      if (!down) return;
      const dx = e.clientX - startX;
      if (!moved && Math.abs(dx) > 6) {
        moved = true;
        track.classList.add("is-dragging");
      }
      if (moved) {
        track.scrollLeft = startLeft - dx;
        vel = lerp(vel, e.clientX - lastX, 0.6);
        lastX = e.clientX;
      }
    });
    window.addEventListener("pointerup", () => {
      if (!down) return;
      down = false;
      track.classList.remove("is-dragging");
      if (!moved) return;
      const glide = () => {
        track.scrollLeft -= vel;
        vel *= 0.94;
        if (Math.abs(vel) > 0.4) raf = requestAnimationFrame(glide);
      };
      glide();
    });
    track.addEventListener(
      "click",
      (e) => {
        if (moved) {
          e.preventDefault();
          e.stopPropagation();
          moved = false;
        }
      },
      true
    );
  }

  function showAllVideos() {
    setMediaFilter("video");
    goCollection();
  }

  /* ================================================================
     collection — filters
     ================================================================ */

  function renderTechFilter() {
    el.techFilter.innerHTML =
      `<button data-tech="all" class="is-active" role="tab">全部<sup>${state.stats.apps}</sup></button>` +
      TECH_ORDER.filter((k) => state.stats.techs[k])
        .map((k) => `<button data-tech="${k}" role="tab" style="--dot:${TECH[k].color}"><i></i>${esc(TECH[k].label)}<sup>${state.stats.techs[k]}</sup></button>`)
        .join("");
  }

  function setMediaFilter(f) {
    state.filter = f;
    $$("button", el.mediaFilter).forEach((b) => b.classList.toggle("is-active", b.dataset.filter === f));
    applyFilters(true);
  }

  function setView(v) {
    if (state.view === v) return;
    state.view = v;
    $$("button", el.viewToggle).forEach((b) => b.classList.toggle("is-active", b.dataset.view === v));
    hidePreview();
    applyFilters(true);
  }

  function setQuery(q) {
    state.query = q.trim().toLowerCase();
    el.dockQuery.hidden = !state.query;
    $("span", el.dockQuery).textContent = state.query ? `“${q.trim()}”` : "";
    applyFilters(true);
  }

  function goCollection() {
    const go = () => el.collection.scrollIntoView({ behavior: reduced ? "auto" : "smooth" });
    if (!el.detail.hidden) {
      requestClose();
      setTimeout(go, 400);
    } else go();
  }

  // 画廊视图按页加载，索引视图需要完整列表来分组和生成字母导航
  async function applyFilters(keepPlace) {
    const seq = ++state.listSeq;
    state.loading = false;
    state.retryAt = 0;
    // 切换筛选时接口很快返回就直接替换，稍慢才显示骨架，避免闪烁
    const slow = setTimeout(() => seq === state.listSeq && listSkeleton(), state.listReady ? 220 : 0);
    let data;
    try {
      const page = state.view === "wall" ? { size: PAGE_SIZE } : { size: INDEX_SIZE, shots: PREVIEW_SHOTS };
      const params = filterParams();
      data = await api("apps", { ...params, page: 1, ...page });
      if (state.view === "index") {
        let nextPage = 2;
        while (seq === state.listSeq && data.items.length < data.total) {
          const next = await api("apps", { ...params, ...page, page: nextPage++ });
          data.total = next.total;
          data.items.push(...next.items);
          if (next.items.length < INDEX_SIZE) break;
        }
      }
    } catch {
      if (seq === state.listSeq) toast("作品列表加载失败，请稍后重试");
      return;
    } finally {
      clearTimeout(slow);
    }
    if (seq !== state.listSeq) return;
    state.listReady = true;

    $$("button", el.techFilter).forEach((b) => ($("sup", b).textContent = data.facets[b.dataset.tech] || 0));
    state.list = data.items.map(rememberCard);
    state.total = data.total;

    el.collectionCount.textContent = state.total;
    el.dockCount.textContent = state.stats ? `${state.total} / ${state.stats.apps}` : String(state.total);
    el.collectionNote.textContent =
      state.view === "wall"
        ? finePointer
          ? "鼠标在卡片上左右滑动，可快速翻看这款应用的全部截图。"
          : "点按卡片进入作品详情，查看全部截图与演示录屏。"
        : "按当前排序浏览。悬停作品可预览截图。";
    el.empty.hidden = state.total > 0;
    el.wall.hidden = state.view !== "wall";
    el.index.hidden = state.view !== "index";

    if (state.view === "wall") {
      el.index.innerHTML = "";
      resetWall();
      state.rendered = 0;
      fillWall();
    } else {
      el.wall.innerHTML = "";
      renderIndex();
    }

    if (keepPlace) {
      const top = el.collection.getBoundingClientRect().top;
      if (top < -10) scrollTo({ top: scrollY + top, behavior: "auto" });
    }
    frame.dirty = true;
  }

  /* ---------- wall (masonry gallery) ---------- */

  const wall = { n: 0, cols: [], heights: [], offsets: [] };
  const wallColsFor = () => {
    const w = el.wall.clientWidth || el.collection.clientWidth || innerWidth;
    return w >= 900 ? 4 : w >= 580 ? 3 : 2;
  };
  function resetWall() {
    wall.n = wallColsFor();
    wall.heights = WALL_HEAD.slice(0, wall.n);
    wall.offsets = new Array(wall.n).fill(0);
    el.wall.style.setProperty("--cols", wall.n);
    el.wall.innerHTML = Array.from({ length: wall.n }, () => `<div class="wall__col"></div>`).join("");
    wall.cols = $$(".wall__col", el.wall);
  }
  // 列表请求未返回时的占位；清空 list 让滚动加载在占位期间不追加旧卡片
  function listSkeleton() {
    state.list = [];
    state.total = 0;
    state.rendered = 0;
    el.empty.hidden = true;
    el.wall.hidden = state.view !== "wall";
    el.index.hidden = state.view !== "index";
    if (state.view === "wall") {
      el.index.innerHTML = "";
      resetWall();
      const tile = `<div class="tile tile--skeleton is-in" aria-hidden="true"><div class="tile__frame skeleton"></div><div class="tile__cap">${skeletonCap}</div></div>`;
      wall.cols.forEach((col) => col.insertAdjacentHTML("beforeend", tile.repeat(2)));
    } else {
      el.wall.innerHTML = "";
      el.index.innerHTML = `<li class="row row--skeleton" aria-hidden="true"><a>
        <span class="row__no skeleton skeleton--line"></span>
        <span class="row__name"><i class="skeleton skeleton--line"></i></span>
        <span class="row__tech skeleton skeleton--line"></span>
        <span class="row__media skeleton skeleton--line"></span>
        <span class="row__arrow"></span>
      </a></li>`.repeat(8);
      state.alphaOn = false;
      el.alpha.hidden = true;
    }
  }
  function appendTiles(apps, start) {
    apps.forEach((app, k) => {
      let c = 0;
      for (let i = 1; i < wall.n; i++) if (wall.heights[i] < wall.heights[c] - 0.01) c = i;
      wall.cols[c].insertAdjacentHTML("beforeend", tileHTML(app, start + k, c));
      const tile = wall.cols[c].lastElementChild;
      wall.heights[c] += app.cover ? SHOT_RATIO + 0.34 : 1.08;
      revealIO.observe(tile);
      pxObserve(tile);
    });
  }
  function fillWall() {
    if (state.view !== "wall" || state.rendered >= state.total) return;
    if (state.rendered > 0 && el.sentinel.getBoundingClientRect().top >= innerHeight + 1600) return;
    if (state.rendered < state.list.length) {
      const next = state.list.slice(state.rendered, state.rendered + PAGE_SIZE);
      appendTiles(next, state.rendered);
      state.rendered += next.length;
      requestAnimationFrame(fillWall);
    } else loadMore();
  }
  async function loadMore() {
    if (state.loading || Date.now() < state.retryAt) return;
    const seq = state.listSeq;
    state.loading = true;
    let data;
    try {
      data = await api("apps", { ...filterParams(), page: Math.floor(state.list.length / PAGE_SIZE) + 1, size: PAGE_SIZE });
    } catch {
      state.retryAt = Date.now() + 3000;
    }
    if (seq !== state.listSeq) return;
    state.loading = false;
    if (!data) return;
    state.list.push(...data.items.map(rememberCard));
    // 加载期间后台删改了作品时，以实际拿到的数量为准，避免反复请求空页
    state.total = data.items.length ? data.total : state.list.length;
    requestAnimationFrame(fillWall);
  }
  function relayoutWall() {
    if (state.view !== "wall" || wallColsFor() === wall.n) return;
    const count = state.rendered;
    resetWall();
    appendTiles(state.list.slice(0, count), 0);
  }
  function updateWallLag(vel) {
    if (state.view !== "wall" || reduced || !wall.cols.length) return;
    wall.cols.forEach((col, i) => {
      const target = clamp(vel * WALL_LAG[i % WALL_LAG.length], -90, 90);
      const cur = lerp(wall.offsets[i], target, 0.14);
      if (Math.abs(cur - wall.offsets[i]) < 0.02 && Math.abs(cur) < 0.05) {
        if (wall.offsets[i] !== 0) {
          wall.offsets[i] = 0;
          col.style.transform = "";
        }
        return;
      }
      wall.offsets[i] = cur;
      col.style.transform = `translate3d(0,${cur.toFixed(2)}px,0)`;
    });
  }

  /* ---------- tile hover: scrub + tilt ---------- */

  let scrub = null;
  function enterScrub(tile) {
    const app = state.cards.get(tile.dataset.id);
    const frameEl = $(".tile__frame", tile);
    if (!app || !frameEl) return;
    const img = $(".tile__img", tile);
    scrub = { tile, app, frame: frameEl, img, segs: $$(".tile__segs i", tile), count: $(".tile__count b", tile), n: app.showcase.length, idx: 0 };
    if (img && scrub.n > 1) {
      const w = frameEl.clientWidth;
      app.showcase.forEach((s) => preload(s.src, w));
    }
  }
  function setScrub(idx) {
    if (!scrub || !scrub.img) return;
    const cur = scrub;
    cur.idx = idx;
    const s = cur.app.showcase[idx];
    if (s) {
      cur.img.dataset.fallback = s.fallback ? rawUrl(s.fallback) : "";
      swapImg(cur.img, s.src, () => scrub === cur && cur.idx === idx);
    }
    cur.segs.forEach((seg, k) => seg.classList.toggle("is-on", k <= idx));
    if (cur.count) cur.count.textContent = pad2(idx + 1);
  }
  function leaveScrub() {
    if (!scrub) return;
    const { frame: f, img, app, segs, count, idx } = scrub;
    f.style.removeProperty("--rx");
    f.style.removeProperty("--ry");
    scrub = null;
    if (img && app.cover && idx > 0) swapImg(img, app.cover.src, () => !scrub || scrub.img !== img);
    segs.forEach((s, k) => s.classList.toggle("is-on", k === 0));
    if (count) count.textContent = "01";
  }
  function bindWallHover() {
    if (!finePointer) return;
    el.wall.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      const tile = e.target.closest(".tile");
      if (!tile) return leaveScrub();
      if (!scrub || scrub.tile !== tile) {
        leaveScrub();
        enterScrub(tile);
        if (!scrub) return;
      }
      const r = scrub.frame.getBoundingClientRect();
      const x = clamp((e.clientX - r.left) / r.width, 0, 0.9999);
      const y = clamp((e.clientY - r.top) / r.height, 0, 1);
      scrub.frame.style.setProperty("--mx", `${(x * 100).toFixed(1)}%`);
      scrub.frame.style.setProperty("--my", `${(y * 100).toFixed(1)}%`);
      if (!reduced) {
        scrub.frame.style.setProperty("--rx", `${((0.5 - y) * 6).toFixed(2)}deg`);
        scrub.frame.style.setProperty("--ry", `${((x - 0.5) * 8).toFixed(2)}deg`);
      }
      if (scrub.n > 1) {
        const idx = Math.floor(x * scrub.n);
        if (idx !== scrub.idx) setScrub(idx);
      }
    });
    el.wall.addEventListener("pointerleave", leaveScrub);
  }

  /* ---------- index (typographic list) ---------- */

  function renderIndex() {
    const grouped = state.sort === "name";
    const letters = [];
    let html = "",
      cur = "";
    state.list.forEach((app, i) => {
      if (grouped) {
        const L = /[A-Z]/.test(app.letter) ? app.letter : "#";
        if (L !== cur) {
          cur = L;
          letters.push(L);
          html += `<li class="index__letter" id="idx-${L === "#" ? "num" : L}">${L}</li>`;
        }
      }
      html += rowHTML(app, i);
    });
    el.index.innerHTML = html;
    state.alphaOn = grouped && letters.length > 1;
    el.alpha.innerHTML = state.alphaOn
      ? letters.map((L) => `<a href="#idx-${L === "#" ? "num" : L}" data-letter="${L}">${L}</a>`).join("")
      : "";
    el.alpha.hidden = !state.alphaOn;
  }

  const preview = { app: null, timer: 0, idx: 0 };
  function showPreview(app) {
    if (preview.app === app) return;
    preview.app = app;
    clearInterval(preview.timer);
    if (!app.cover) {
      el.preview.innerHTML = typeArt(app);
    } else {
      preview.idx = 0;
      el.preview.innerHTML = imgHTML(app.cover, "");
      const list = app.showcase.slice(0, PREVIEW_SHOTS);
      if (list.length > 1) {
        preview.timer = setInterval(() => {
          preview.idx = (preview.idx + 1) % list.length;
          const img = $("img", el.preview);
          if (img) swapImg(img, list[preview.idx].src, () => preview.app === app);
        }, 1100);
      }
    }
    el.preview.classList.add("is-active");
  }
  function hidePreview() {
    preview.app = null;
    clearInterval(preview.timer);
    el.preview.classList.remove("is-active");
  }
  function bindIndexHover() {
    if (!finePointer) return;
    el.index.addEventListener("pointermove", (e) => {
      const a = e.target.closest(".row a");
      if (!a) return hidePreview();
      const app = state.cards.get(a.dataset.id);
      if (app) showPreview(app);
    });
    el.index.addEventListener("pointerleave", hidePreview);
    el.alpha.addEventListener("click", (e) => {
      const a = e.target.closest("a[data-letter]");
      if (!a) return;
      e.preventDefault();
      const target = byId(a.getAttribute("href").slice(1));
      if (target) target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    });
  }

  /* ================================================================
     cursor + magnetic
     ================================================================ */

  const pointer = { x: -100, y: -100, cx: -100, cy: -100, lx: -100, ly: -100, px: 0, py: 0, label: "", mode: "", seen: false };
  const CURSOR_ICON = { 播放: "play", 查看: "arrow", 放大: "zoom", 拖动: "drag", 全部: "arrow", 下一个: "right" };
  const INTERACTIVE = "a, button, select, label, summary, [role='tab'], [role='option'], [data-lb], [data-magnetic]";
  const TEXTUAL = "input, textarea, [contenteditable='true']";
  function bindPointer() {
    if (!finePointer) return;
    document.documentElement.classList.add("has-cursor");
    const labelBox = el.cursorLabel;
    const labelText = $("b", labelBox);
    const labelIcon = $("use", labelBox);
    const setLabel = (text, icon) => {
      if (text === pointer.label) return;
      pointer.label = text;
      if (text) {
        labelText.textContent = text;
        labelIcon.setAttribute("href", `#i-${icon || CURSOR_ICON[text] || "arrow"}`);
      }
      labelBox.classList.toggle("is-active", !!text);
      el.cursor.classList.toggle("is-label", !!text);
    };
    document.addEventListener(
      "pointermove",
      (e) => {
        if (e.pointerType !== "mouse") return;
        pointer.x = e.clientX;
        pointer.y = e.clientY;
        if (!pointer.seen) {
          pointer.seen = true;
          pointer.cx = pointer.lx = e.clientX;
          pointer.cy = pointer.ly = e.clientY;
          el.cursor.classList.add("is-on");
        }
        const tgt = e.target.closest ? e.target : null;
        if (!tgt) return;
        const dragging = el.reelTrack.classList.contains("is-dragging");
        const t = tgt.closest("[data-cursor]");
        if (dragging) setLabel("拖动", "drag");
        else setLabel(t ? t.dataset.cursor : "", t && t.dataset.cursorIcon);
        const mode = tgt.closest(TEXTUAL) ? "text" : tgt.closest(INTERACTIVE) ? "hover" : "";
        if (mode !== pointer.mode) {
          pointer.mode = mode;
          el.cursor.classList.toggle("is-hover", mode === "hover");
          el.cursor.classList.toggle("is-text", mode === "text");
        }
      },
      { passive: true }
    );
    document.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "mouse") return;
      el.cursor.classList.add("is-down");
      const p = el.cursorPulse;
      p.style.translate = `${e.clientX}px ${e.clientY}px`;
      p.classList.remove("is-play");
      void p.offsetWidth;
      p.classList.add("is-play");
    });
    document.addEventListener("pointerup", () => el.cursor.classList.remove("is-down"));
    document.documentElement.addEventListener("pointerleave", () => {
      setLabel("");
      el.cursor.classList.remove("is-on");
      pointer.seen = false;
    });

    $$("[data-magnetic]").forEach((b) => {
      b.addEventListener("pointermove", (e) => {
        const r = b.getBoundingClientRect();
        const dx = e.clientX - (r.left + r.width / 2);
        const dy = e.clientY - (r.top + r.height / 2);
        b.style.transform = `translate(${(dx * 0.22).toFixed(1)}px, ${(dy * 0.35).toFixed(1)}px)`;
      });
      b.addEventListener("pointerleave", () => (b.style.transform = ""));
    });
  }
  function updatePointer() {
    if (!finePointer) return;
    const dot = el.cursorDot;
    const ring = el.cursorRing;
    pointer.cx = lerp(pointer.cx, pointer.x, 0.2);
    pointer.cy = lerp(pointer.cy, pointer.y, 0.2);
    pointer.lx = lerp(pointer.lx, pointer.x, 0.16);
    pointer.ly = lerp(pointer.ly, pointer.y, 0.16);
    dot.style.translate = `${pointer.x}px ${pointer.y}px`;
    ring.style.translate = `${pointer.cx.toFixed(1)}px ${pointer.cy.toFixed(1)}px`;
    el.cursorLabel.style.translate = `${(pointer.lx + 14).toFixed(1)}px ${(pointer.ly + 14).toFixed(1)}px`;
    if (preview.app) {
      const w = el.preview.offsetWidth,
        h = el.preview.offsetHeight;
      const tx = clamp(pointer.x + 40, 12, innerWidth - w - 12);
      const ty = clamp(pointer.y - h / 2, 12, innerHeight - h - 12);
      const nx = lerp(pointer.px, tx, 0.14);
      const ny = lerp(pointer.py, ty, 0.14);
      const rot = clamp((tx - nx) * 0.04, -8, 8);
      pointer.px = nx;
      pointer.py = ny;
      el.preview.style.translate = `${nx.toFixed(1)}px ${ny.toFixed(1)}px`;
      el.preview.style.rotate = `${rot.toFixed(2)}deg`;
    }
  }

  /* ================================================================
     frame loop
     ================================================================ */

  const frame = { lastY: -1, vel: 0, lastDetail: -1, dirty: true };
  const navSections = ["spotlight", "reel", "collection"].map(byId);

  function onScrollFrame(y, dy, vh) {
    const max = document.documentElement.scrollHeight - vh;
    const ratio = max > 0 ? y / max : 0;
    el.progress.style.transform = `scaleX(${ratio.toFixed(4)})`;
    // 滚过首屏后出现，外圈随阅读进度描边
    const showTop = y > vh * 1.2;
    if (el.toTop.classList.contains("is-shown") !== showTop) {
      el.toTop.classList.toggle("is-shown", showTop);
      el.toTop.tabIndex = showTop ? 0 : -1;
    }
    el.toTop.style.setProperty("--p", ratio.toFixed(4));

    if (y < 160 || dy < -3) el.nav.classList.remove("is-hidden");
    else if (dy > 4) el.nav.classList.add("is-hidden");

    if (!reduced && y < vh * 1.3) {
      heroCols.forEach((c, i) => (c.style.transform = `translate3d(0,${(y * HERO_SPEED[i % HERO_SPEED.length]).toFixed(1)}px,0)`));
      el.heroContent.style.transform = `translate3d(0,${(y * 0.32).toFixed(1)}px,0)`;
      el.heroContent.style.opacity = clamp(1 - y / (vh * 0.75), 0, 1).toFixed(3);
    }

    updateSpotlight(vh);

    let active = "";
    navSections.forEach((s) => {
      if (s && !s.hidden && s.getBoundingClientRect().top <= vh * 0.4) active = s.id;
    });
    $$("[data-nav]", el.nav).forEach((a) => a.classList.toggle("is-active", a.dataset.nav === active));

    const cr = el.collection.getBoundingClientRect();
    const inCollection = cr.top < vh * 0.7 && cr.bottom > vh * 0.45;
    el.dock.classList.toggle("is-shown", inCollection);
    el.toTop.classList.toggle("is-raised", inCollection);
    el.alpha.classList.toggle("is-shown", inCollection && state.view === "index" && state.alphaOn);
    if (state.view === "index" && state.alphaOn && inCollection) {
      let cur = "";
      $$(".index__letter", el.index).forEach((h) => {
        if (h.getBoundingClientRect().top <= 120) cur = h.textContent;
      });
      $$("a", el.alpha).forEach((a) => a.classList.toggle("is-active", a.dataset.letter === cur));
    }

    const fr = el.footer.getBoundingClientRect();
    if (fr.top < vh) el.footer.style.setProperty("--fx", `${(100 - clamp(1 - fr.top / vh, 0, 1) * 100).toFixed(1)}%`);

    fillWall();
  }

  function loop() {
    requestAnimationFrame(loop);
    if (document.hidden) return;
    const vh = innerHeight;
    const y = scrollY;
    const dy = frame.lastY < 0 ? 0 : y - frame.lastY;
    frame.vel = lerp(frame.vel, dy, 0.16);
    if (Math.abs(frame.vel) < 0.01) frame.vel = 0;

    const detailTop = el.detail.hidden ? -1 : el.detailScroll.scrollTop;
    const scrolled = dy !== 0 || frame.dirty;
    if (scrolled) onScrollFrame(y, dy, vh);
    if (scrolled || detailTop !== frame.lastDetail) updateParallax();
    updateWallLag(frame.vel);
    updateTicker(frame.vel);
    updatePointer();

    frame.lastY = y;
    frame.lastDetail = detailTop;
    frame.dirty = false;
  }

  /* ================================================================
     detail (case study)
     ================================================================ */

  function mediaFigHTML(app, m, i) {
    const vt = i === 0 ? " data-vt-target" : "";
    if (m.type === "video") {
      return `<figure class="case__fig case__fig--video" style="order:${i}">
        <div class="phone phone--case">
          <div class="phone__screen"${vt}><video playsinline preload="none" poster="${url(m.poster)}">${videoSources(m)}</video></div>
          <button class="case__video-tag" data-play-video aria-label="播放演示视频"><svg><use href="#i-play"/></svg></button>
        </div>
        <figcaption><b>${pad2(i + 1)}</b>演示录屏 · 真机实录</figcaption>
      </figure>`;
    }
    return `<figure class="case__fig" style="order:${i}">
      <div class="case__shot" data-lb="${i}" data-cursor="放大"${vt}>${imgHTML(m, `${app.name} 商店截图 ${m.no}`)}</div>
      <figcaption><b>${pad2(i + 1)}</b>商店截图 ${pad2(m.no)}</figcaption>
    </figure>`;
  }

  function productHTML(app) {
    const t = TECH[app.tech];
    const pr = app.product || {};
    const total = app.shots.length;
    const fallback = [`${app.name} 是一款以 ${t.label} ${t.kind}构建的 iOS 应用`, app.video ? "附有真机演示录屏" : "", total ? `收录 ${total} 张商店截图` : ""]
      .filter(Boolean)
      .join("，");
    const features = Array.isArray(pr.features) ? pr.features.filter((f) => f && f.title) : [];
    const scenarios = Array.isArray(pr.scenarios) ? pr.scenarios.filter(Boolean) : [];
    const facts = [
      ["项目 ID", esc(app.projectId)],
      ["品类", pr.category ? esc(pr.category) : "—"],
      ["技术栈", esc(t.full)],
      ["Bundle ID", app.bundleId ? `<code>${esc(app.bundleId)}</code>` : "—"],
      ["商店截图", total ? `${total} 张` : "暂无"],
      ["演示录屏", app.video ? "1 段真机实录" : "暂无"],
    ]
      .map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`)
      .join("");

    return `
      <section class="case__block">
        <h2 class="case__label"><i>01</i>产品概述</h2>
        <p class="case__summary">${esc(pr.summary || `${fallback}。`)}</p>
      </section>
      ${
        features.length
          ? `<section class="case__block">
        <h2 class="case__label"><i>02</i>核心功能</h2>
        <ol class="case__features">${features
          .map((f, k) => `<li style="--k:${k}"><b>${pad2(k + 1)}</b><div><strong>${esc(f.title)}</strong>${f.desc ? `<p>${esc(f.desc)}</p>` : ""}</div></li>`)
          .join("")}</ol>
      </section>`
          : ""
      }
      ${
        pr.audience || scenarios.length
          ? `<section class="case__block case__duo">
        ${pr.audience ? `<div><h2 class="case__label"><i>03</i>目标用户</h2><p class="case__audience">${esc(pr.audience)}</p></div>` : ""}
        ${scenarios.length ? `<div><h2 class="case__label"><i>04</i>使用场景</h2><ul class="case__chips">${scenarios.map((s) => `<li>${esc(s)}</li>`).join("")}</ul></div>` : ""}
      </section>`
          : ""
      }
      <section class="case__block">
        <h2 class="case__label"><i>${features.length ? "05" : "02"}</i>项目信息</h2>
        <dl class="case__facts">${facts}</dl>
      </section>`;
  }

  function detailHTML(app) {
    const t = TECH[app.tech];
    const total = app.shots.length;
    const figs = app.media.map((m, i) => mediaFigHTML(app, m, i));
    const media = figs.length
      ? `<div class="case__media">
          <div class="case__col case__col--a">${figs.filter((_, i) => i % 2 === 0).join("")}</div>
          <div class="case__col case__col--b" data-px="0.1">${figs.filter((_, i) => i % 2 === 1).join("")}</div>
        </div>`
      : `<div class="case__media"><div class="case__empty"><svg><use href="#i-image"/></svg>该作品暂未提供商店截图与演示录屏</div></div>`;
    const pr = app.product || {};
    const tagline = pr.tagline || `${t.label} ${t.kind} · ${total ? `${total} 张商店截图` : "iOS 应用"}`;

    const next = state.ctx && state.ctx.next;
    const nextHTML =
      next && next.id !== app.id
        ? `<a class="case__next" href="${appHref(next)}" data-replace data-cursor="下一个">
            <div><p class="eyebrow">下一个作品</p><strong>${esc(next.name)}</strong></div>
            <div class="case__next-img">${next.cover ? imgHTML(next.cover, "") : typeArt(next)}</div>
          </a>`
        : "";

    return `<article class="case">
      <div class="case__glow"></div>
      <header class="case__head">
        <div class="case__id">
          ${iconHTML(app)}
          <div>
            <p class="eyebrow">${pr.category ? `${esc(pr.category)} · ` : ""}${esc(t.label)} · ${esc(t.kind)}</p>
            <h1 class="case__title" id="detailTitle">${esc(app.name)}</h1>
          </div>
        </div>
        <div class="case__headside">
          <p class="case__tagline">${esc(tagline)}</p>
          <div class="case__actions">
            ${app.video ? `<button class="btn btn--primary btn--sm" data-play-video><svg><use href="#i-play"/></svg>播放演示</button>` : ""}
            <button class="btn btn--ghost btn--sm" data-copy><svg><use href="#i-link"/></svg>复制链接</button>
          </div>
        </div>
      </header>
      <div class="case__grid">
        <aside class="case__info">${productHTML(app)}</aside>
        ${media}
      </div>
      ${nextHTML}
    </article>`;
  }

  const DETAIL_SKELETON = `<article class="case case--skeleton" aria-hidden="true">
    <header class="case__head">
      <div class="case__id"><span class="skeleton skeleton--appicon"></span><div class="skeleton-stack"><i class="skeleton skeleton--line" style="width:11em"></i><i class="skeleton skeleton--title"></i></div></div>
      <div class="case__headside skeleton-stack"><i class="skeleton skeleton--line skeleton--lg"></i><i class="skeleton skeleton--pill"></i></div>
    </header>
    <div class="case__grid">
      <aside class="case__info">
        <div class="skeleton-stack"><i class="skeleton skeleton--line" style="width:7em"></i>${'<i class="skeleton skeleton--line"></i>'.repeat(4)}<i class="skeleton skeleton--line" style="width:45%"></i></div>
        <div class="skeleton-stack">${'<i class="skeleton skeleton--block"></i>'.repeat(3)}</div>
      </aside>
      <div class="case__media">
        <div class="case__col"><i class="skeleton skeleton--shot"></i></div>
        <div class="case__col case__col--b"><i class="skeleton skeleton--shot"></i></div>
      </div>
    </div>
  </article>`;

  // 详情接口较慢时先打开面板显示骨架，数据返回后由 openDetail 交叉淡入正文
  function showDetailSkeleton() {
    state.vtSource = null;
    const wasHidden = el.detail.hidden;
    if (wasHidden) state.lastFocus = document.activeElement;
    pauseAll(el.detailScroll);
    pxForget(el.detailScroll);
    el.detailScroll.innerHTML = DETAIL_SKELETON;
    el.detailScroll.scrollTop = 0;
    el.detailPos.textContent = "";
    el.detailPrev.disabled = el.detailNext.disabled = true;
    el.detail.classList.remove("no-anim", "is-closing");
    el.detail.hidden = false;
    if (!state.detailLocked) {
      state.detailLocked = true;
      lock();
    }
    if (wasHidden) requestAnimationFrame(() => $("[data-close]", el.detail).focus({ preventScroll: true }));
  }

  function renderDetail(app) {
    pauseAll(el.detailScroll);
    pxForget(el.detailScroll);
    state.current = app;
    el.detailScroll.innerHTML = detailHTML(app);
    el.detailScroll.scrollTop = 0;
    el.detail.hidden = false;
    el.detail.classList.remove("is-closing");
    if (!state.detailLocked) {
      state.detailLocked = true;
      lock();
    }
    document.title = `${app.name} · Appspace`;

    const { index, total } = state.ctx;
    el.detailPos.textContent = `${pad3(index + 1)} / ${pad3(total)}`;
    el.detailPrev.disabled = el.detailNext.disabled = total < 2;

    const caseEl = $(".case", el.detailScroll);
    caseEl.style.setProperty("--tint", `${app.hue} 60% 55%`);
    iconTone(app).then((tone) => {
      if (tone && state.current === app) caseEl.style.setProperty("--tint", `${tone.h} ${Math.round(clamp(tone.s * 100, 30, 80))}% 55%`);
    });

    pxScan(el.detailScroll);
    fitCaseInfo();
    frame.lastDetail = -2;

    const v = $(".case__fig--video video", el.detailScroll);
    if (v) {
      const fig = v.closest(".case__fig");
      v.addEventListener("play", () => {
        fig.classList.add("is-playing");
        v.controls = true;
      });
      v.addEventListener("pause", () => fig.classList.remove("is-playing"));
      if (state.autoplay) playDetailVideo(v);
    }
    state.autoplay = false;
  }

  // 左栏比视口高时用负的 sticky top，让其滚到底部后再吸住
  function fitCaseInfo() {
    const info = $(".case__info", el.detailScroll);
    if (info) info.style.setProperty("--stick", `${Math.min(96, innerHeight - info.offsetHeight - 32)}px`);
  }

  function playDetailVideo(v) {
    v.controls = true;
    v.play().catch(() => {
      v.muted = true;
      v.play().catch(() => {});
    });
  }

  function openDetail(app) {
    const wasOpen = !el.detail.hidden;
    const src = wasOpen ? null : state.vtSource;
    state.vtSource = null;
    if (!wasOpen) state.lastFocus = document.activeElement;
    hidePreview();
    leaveScrub();

    if (canVT && (src || wasOpen)) {
      el.detail.classList.add("no-anim");
      if (src) src.style.viewTransitionName = "media-hero";
      const vt = document.startViewTransition(() => {
        if (src) src.style.viewTransitionName = "";
        renderDetail(app);
        const target = $("[data-vt-target]", el.detailScroll);
        if (target && src) target.style.viewTransitionName = "media-hero";
      });
      vt.finished.finally(() => {
        const target = $("[data-vt-target]", el.detailScroll);
        if (target) target.style.viewTransitionName = "";
      });
    } else {
      el.detail.classList.remove("no-anim");
      renderDetail(app);
    }
    if (!wasOpen) requestAnimationFrame(() => $("[data-close]", el.detail).focus({ preventScroll: true }));
  }

  function finishClose() {
    pauseAll(el.detailScroll);
    pxForget(el.detailScroll);
    el.detail.hidden = true;
    el.detail.classList.remove("is-closing");
    el.detailScroll.innerHTML = "";
    if (state.detailLocked) {
      state.detailLocked = false;
      unlock();
    }
    state.current = null;
    document.title = state.baseTitle;
    frame.dirty = true;
    if (state.lastFocus && document.contains(state.lastFocus)) state.lastFocus.focus({ preventScroll: true });
  }

  function closeDetail() {
    if (el.detail.hidden || el.detail.classList.contains("is-closing")) return;
    const app = state.current;
    pauseAll(el.detailScroll);
    if (canVT) {
      const target = $("[data-vt-target]", el.detailScroll);
      const dest = app ? $$(`[data-vt-src="${cssEsc(app.id)}"]`).find(isVisible) : null;
      const morph = target && dest && isVisible(target);
      if (morph) target.style.viewTransitionName = "media-hero";
      const vt = document.startViewTransition(() => {
        if (morph) target.style.viewTransitionName = "";
        finishClose();
        if (morph) dest.style.viewTransitionName = "media-hero";
      });
      vt.finished.finally(() => {
        if (dest) dest.style.viewTransitionName = "";
      });
    } else {
      el.detail.classList.add("is-closing");
      setTimeout(finishClose, 330);
    }
  }

  function requestClose() {
    state.routeSeq++;
    if (state.detailPushed) {
      history.back();
    } else {
      history.replaceState(null, "", location.pathname + location.search);
      closeDetail();
    }
  }

  function goRelative(d) {
    const target = state.current && state.ctx && (d < 0 ? state.ctx.prev : state.ctx.next);
    if (!target) return;
    history.replaceState(null, "", appHref(target));
    onRoute(false);
  }

  /* ================================================================
     lightbox
     ================================================================ */

  function openLightbox(app, index) {
    pauseAll(el.detailScroll);
    state.lbApp = app;
    el.lbTrack.innerHTML = app.media
      .map(
        (m) =>
          `<div class="lightbox__slide">${
            m.type === "video"
              ? `<video controls playsinline preload="none" poster="${url(m.poster)}">${videoSources(m)}</video>`
              : imgHTML(m, `${app.name} 商店截图 ${m.no}`)
          }</div>`
      )
      .join("");
    el.lightbox.hidden = false;
    requestAnimationFrame(() => {
      el.lbTrack.scrollTo({ left: index * el.lbTrack.clientWidth, behavior: "instant" });
      updateLightbox();
      el.lbClose.focus({ preventScroll: true });
    });
  }
  function updateLightbox() {
    if (!state.lbApp) return;
    const n = state.lbApp.media.length;
    const i = Math.round(el.lbTrack.scrollLeft / Math.max(1, el.lbTrack.clientWidth));
    if (i !== state.lbIndex) $$(".lightbox__slide", el.lbTrack).forEach((s, k) => k !== i && pauseAll(s));
    state.lbIndex = i;
    const m = state.lbApp.media[i];
    el.lbCounter.textContent = m && m.type === "video" ? `演示视频 · ${i + 1} / ${n}` : `${pad2(i + 1)} / ${pad2(n)}`;
    el.lbPrev.disabled = i <= 0;
    el.lbNext.disabled = i >= n - 1;
  }
  const stepLightbox = (d) => el.lbTrack.scrollTo({ left: (state.lbIndex + d) * el.lbTrack.clientWidth, behavior: "smooth" });
  function closeLightbox() {
    if (el.lightbox.hidden) return;
    pauseAll(el.lbTrack);
    el.lightbox.hidden = true;
    el.lbTrack.innerHTML = "";
    state.lbApp = null;
    const target = $(`[data-lb="${state.lbIndex}"]`, el.detailScroll);
    if (target) target.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
  }

  /* ================================================================
     command palette
     ================================================================ */

  const pal = { items: [], active: 0, seq: 0, timer: 0, drawn: 0, enterPending: false };

  function effectiveTheme() {
    return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
  }
  function toggleTheme() {
    const next = effectiveTheme() === "dark" ? "light" : "dark";
    const apply = () => {
      document.documentElement.setAttribute("data-theme", next);
      localStorage.setItem("appspace-theme", next);
      syncThemeIcon();
    };
    if (canVT) document.startViewTransition(apply);
    else apply();
  }
  function syncThemeIcon() {
    const dark = effectiveTheme() === "dark";
    $("use", el.themeToggle).setAttribute("href", dark ? "#i-sun" : "#i-moon");
    $('meta[name="theme-color"]').setAttribute("content", dark ? "#09090b" : "#f4f2ee");
  }

  function commands() {
    const dark = effectiveTheme() === "dark";
    return [
      { icon: "i-video", label: "只看含演示视频的作品", sub: "筛选作品墙", run: () => (setMediaFilter("video"), goCollection()) },
      { icon: "i-image", label: "只看含商店截图的作品", sub: "筛选作品墙", run: () => (setMediaFilter("shots"), goCollection()) },
      state.view === "wall"
        ? { icon: "i-list", label: "切换到索引视图", sub: "按列表浏览全部作品", run: () => (setView("index"), goCollection()) }
        : { icon: "i-wall", label: "切换到画廊视图", sub: "瀑布流截图墙", run: () => (setView("wall"), goCollection()) },
      {
        icon: "i-shuffle",
        label: "随机打开一个作品",
        sub: "手气不错",
        run: () =>
          api("apps", { sort: "random", media: "any", size: 1 })
            .then((d) => d.items[0] && (location.hash = appHref(normalize(d.items[0]))))
            .catch(() => toast("暂时无法获取作品，请稍后重试")),
      },
      ...(!el.reel.hidden ? [{ icon: "i-play", label: "前往演示影院", sub: "悬停预览录屏", run: () => el.reel.scrollIntoView({ behavior: "smooth" }) }] : []),
      { icon: dark ? "i-sun" : "i-moon", label: dark ? "切换到浅色主题" : "切换到深色主题", sub: "外观", run: toggleTheme },
    ];
  }

  function highlight(name, q) {
    if (!q) return esc(name);
    const i = name.toLowerCase().indexOf(q);
    if (i < 0) return esc(name);
    return `${esc(name.slice(0, i))}<mark>${esc(name.slice(i, i + q.length))}</mark>${esc(name.slice(i + q.length))}`;
  }

  const appItem = (a) => ({ app: a, run: () => (location.hash = appHref(a)) });
  const PALETTE_SKELETON =
    `<div class="palette__group"><i class="skeleton skeleton--line" style="width:5em"></i></div>` +
    `<div class="palette__item" aria-hidden="true">${skeletonCap}</div>`.repeat(4);

  function renderPalette() {
    const raw = el.paletteInput.value.trim();
    const q = raw.toLowerCase();
    const seq = ++pal.seq;
    clearTimeout(pal.timer);
    if (!q) {
      const groups = [{ title: "快捷操作", items: commands() }];
      if (state.spotPicks.length) groups.push({ title: "今日精选", items: state.spotPicks.map(appItem) });
      return drawPalette(groups, q, seq);
    }
    pal.timer = setTimeout(async () => {
      const slow = setTimeout(() => {
        if (seq === pal.seq) el.paletteResults.innerHTML = PALETTE_SKELETON;
      }, 150);
      let res = null;
      try {
        res = await api("search", { q: raw });
      } catch {}
      clearTimeout(slow);
      if (seq !== pal.seq) return;
      const groups = [];
      if (res && res.items.length) groups.push({ title: `作品 · ${res.total}`, items: res.items.map(normalize).map(appItem) });
      const cmds = commands().filter((c) => c.label.toLowerCase().includes(q));
      groups.push({
        title: "操作",
        items: [
          {
            icon: "i-filter",
            label: `在作品墙中筛选“${raw}”`,
            sub: res ? `${res.total} 个结果` : "搜索服务暂不可用",
            run: () => (setQuery(raw), goCollection()),
          },
          ...cmds,
        ],
      });
      drawPalette(groups, q, seq);
    }, 120);
  }

  function drawPalette(groups, q, seq) {
    pal.drawn = seq;
    pal.items = [];
    let html = "";
    groups.forEach((g) => {
      if (!g.items.length) return;
      html += `<div class="palette__group">${esc(g.title)}</div>`;
      g.items.forEach((it) => {
        const k = pal.items.push(it) - 1;
        if (it.app) {
          const a = it.app;
          const t = TECH[a.tech];
          html += `<div class="palette__item" role="option" data-k="${k}">${iconHTML(a)}<div><strong>${highlight(a.name, q)}</strong><span>${esc(
            t.label
          )} · ${a.shotCount} 张截图${a.hasVideo ? " · 含演示视频" : ""}</span></div><kbd>↵</kbd></div>`;
        } else {
          html += `<div class="palette__item" role="option" data-k="${k}"><span class="palette__item-icon"><svg><use href="#${it.icon}"/></svg></span><div><strong>${esc(
            it.label
          )}</strong><span>${esc(it.sub || "")}</span></div><kbd>↵</kbd></div>`;
        }
      });
    });
    el.paletteResults.innerHTML = html || `<div class="palette__none">没有匹配的结果</div>`;
    setPaletteActive(0);
    if (pal.enterPending) {
      pal.enterPending = false;
      runPalette(0);
    }
  }

  function setPaletteActive(k) {
    if (!pal.items.length) return;
    pal.active = (k + pal.items.length) % pal.items.length;
    $$(".palette__item", el.paletteResults).forEach((n) => n.classList.toggle("is-active", Number(n.dataset.k) === pal.active));
    const cur = $(`.palette__item[data-k="${pal.active}"]`, el.paletteResults);
    if (cur) cur.scrollIntoView({ block: "nearest" });
  }

  function runPalette(k) {
    const it = pal.items[k];
    if (!it) return;
    closePalette();
    it.run();
  }

  function openPalette() {
    if (!el.palette.hidden) return;
    el.palette.hidden = false;
    lock();
    el.paletteInput.value = "";
    renderPalette();
    requestAnimationFrame(() => el.paletteInput.focus());
  }
  function closePalette() {
    if (el.palette.hidden) return;
    el.palette.hidden = true;
    clearTimeout(pal.timer);
    pal.seq++;
    pal.enterPending = false;
    unlock();
  }

  /* ================================================================
     routing
     ================================================================ */

  function routeId() {
    const m = /^#\/app\/(.+)$/.exec(location.hash);
    return m ? decodeURIComponent(m[1]) : null;
  }
  // 详情的上一个 / 下一个跟随作品墙当前的筛选与排序，所以缓存按筛选条件区分
  async function onRoute(fromEvent) {
    const id = routeId();
    const seq = ++state.routeSeq;
    if (!id) {
      closeLightbox();
      closeDetail();
      state.detailPushed = false;
      return;
    }
    const pushed = fromEvent && el.detail.hidden;
    const params = filterParams();
    const key = `${id}\n${JSON.stringify(params)}`;
    let data = state.details.get(key);
    if (!data) {
      let skeleton = false;
      const slow = setTimeout(() => {
        if (seq !== state.routeSeq) return;
        if (pushed) state.detailPushed = true;
        skeleton = true;
        showDetailSkeleton();
      }, 180);
      try {
        data = await api(`apps/${encodeURIComponent(id)}`, params);
      } catch (err) {
        if (seq !== state.routeSeq) return;
        toast(err.status === 404 ? "作品不存在或已下架" : "作品详情加载失败，请稍后重试");
        if (state.current && !el.detail.hidden) {
          history.replaceState(null, "", appHref(state.current));
          if (skeleton) renderDetail(state.current);
        } else {
          history.replaceState(null, "", location.pathname + location.search);
          closeDetail();
        }
        return;
      } finally {
        clearTimeout(slow);
      }
      state.details.set(key, data);
    }
    if (seq !== state.routeSeq) return;
    if (pushed) state.detailPushed = true;
    state.ctx = {
      index: data.index,
      total: data.total,
      prev: data.prev && normalize(data.prev),
      next: data.next && normalize(data.next),
    };
    openDetail(normalize(data.item));
  }

  /* ================================================================
     events
     ================================================================ */

  function bindEvents() {
    document.addEventListener(
      "load",
      (e) => {
        if (e.target.tagName === "IMG") e.target.classList.add("is-loaded");
      },
      true
    );
    document.addEventListener(
      "error",
      (e) => {
        const t = e.target;
        if (t.tagName !== "IMG") return;
        if (t.dataset.role === "icon") t.remove();
        else if (t.dataset.fallback) {
          const fb = t.dataset.fallback;
          delete t.dataset.fallback;
          t.src = fb;
        }
      },
      true
    );

    document.addEventListener(
      "click",
      (e) => {
        const a = e.target.closest('a[href^="#/app/"]');
        if (!a) return;
        if (a.hasAttribute("data-autoplay")) state.autoplay = true;
        const src = $("[data-vt-src]", a) || (a.dataset.vtFrom ? $(a.dataset.vtFrom) : null);
        state.vtSource = isVisible(src) ? src : null;
      },
      true
    );

    window.addEventListener("hashchange", () => onRoute(true));
    window.addEventListener("resize", () => {
      frame.dirty = true;
      measureTicker();
      relayoutWall();
      if (state.current) fitCaseInfo();
      if (!el.lightbox.hidden) el.lbTrack.scrollTo({ left: state.lbIndex * el.lbTrack.clientWidth, behavior: "instant" });
    });

    $(".nav__brand").addEventListener("click", (e) => {
      e.preventDefault();
      if (routeId()) requestClose();
      history.replaceState(null, "", location.pathname + location.search);
      scrollTo({ top: 0, behavior: "smooth" });
    });
    el.themeToggle.addEventListener("click", toggleTheme);
    el.toTop.addEventListener("click", () => scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" }));
    el.openPalette.addEventListener("click", openPalette);
    el.dockSearch.addEventListener("click", openPalette);
    el.dockQuery.addEventListener("click", () => setQuery(""));
    el.reelAll.addEventListener("click", showAllVideos);

    el.mediaFilter.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-filter]");
      if (b) setMediaFilter(b.dataset.filter);
    });
    el.viewToggle.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-view]");
      if (b) setView(b.dataset.view);
    });
    el.techFilter.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-tech]");
      if (!b) return;
      state.tech = b.dataset.tech;
      $$("button", el.techFilter).forEach((x) => x.classList.toggle("is-active", x === b));
      applyFilters(true);
    });
    el.sortSelect.addEventListener("change", () => {
      state.sort = el.sortSelect.value;
      applyFilters(true);
    });
    el.resetFilters.addEventListener("click", () => {
      state.tech = "all";
      state.sort = "featured";
      el.sortSelect.value = "featured";
      $$("button", el.techFilter).forEach((x) => x.classList.toggle("is-active", x.dataset.tech === "all"));
      state.query = "";
      el.dockQuery.hidden = true;
      setMediaFilter("all");
    });

    el.detail.addEventListener("click", (e) => {
      if (e.target.closest("[data-close]")) return requestClose();
      const play = e.target.closest("[data-play-video]");
      if (play) {
        const v = $(".case__fig--video video", el.detailScroll);
        if (v) {
          if (!play.closest(".phone")) v.closest(".case__fig").scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
          playDetailVideo(v);
        }
        return;
      }
      const lb = e.target.closest("[data-lb]");
      if (lb && state.current) return openLightbox(state.current, Number(lb.dataset.lb));
      const rep = e.target.closest("a[data-replace]");
      if (rep) {
        e.preventDefault();
        history.replaceState(null, "", rep.getAttribute("href"));
        onRoute(false);
        return;
      }
      if (e.target.closest("[data-copy]")) {
        const link = location.href;
        (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject())
          .then(() => toast("链接已复制"))
          .catch(() => window.prompt("复制以下链接：", link));
      }
    });
    el.detailPrev.addEventListener("click", () => goRelative(-1));
    el.detailNext.addEventListener("click", () => goRelative(1));

    el.palette.addEventListener("click", (e) => {
      if (e.target.closest("[data-close]")) return closePalette();
      const item = e.target.closest(".palette__item");
      if (item) runPalette(Number(item.dataset.k));
    });
    el.paletteResults.addEventListener("pointermove", (e) => {
      const item = e.target.closest(".palette__item");
      if (item && Number(item.dataset.k) !== pal.active) {
        pal.active = Number(item.dataset.k);
        $$(".palette__item", el.paletteResults).forEach((n) => n.classList.toggle("is-active", n === item));
      }
    });
    el.paletteInput.addEventListener("input", renderPalette);
    el.paletteInput.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setPaletteActive(pal.active + 1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setPaletteActive(pal.active - 1);
      } else if (e.key === "Enter") {
        e.preventDefault();
        // 搜索结果还没返回时，等结果出来再执行第一项
        if (pal.drawn !== pal.seq) pal.enterPending = true;
        else runPalette(pal.active);
      } else if (e.key === "Escape") {
        e.preventDefault();
        closePalette();
      }
    });

    el.lbTrack.addEventListener("scroll", () => requestAnimationFrame(updateLightbox), { passive: true });
    el.lbTrack.addEventListener("click", (e) => {
      if (e.target.classList.contains("lightbox__slide")) closeLightbox();
    });
    el.lbPrev.addEventListener("click", () => stepLightbox(-1));
    el.lbNext.addEventListener("click", () => stepLightbox(1));
    el.lbClose.addEventListener("click", closeLightbox);

    document.addEventListener("keydown", (e) => {
      const k = e.key;
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "k") {
        e.preventDefault();
        el.palette.hidden ? openPalette() : closePalette();
        return;
      }
      if (!el.palette.hidden) return;
      if (!el.lightbox.hidden) {
        if (k === "Escape") closeLightbox();
        else if (k === "ArrowLeft") stepLightbox(-1);
        else if (k === "ArrowRight") stepLightbox(1);
        return;
      }
      const tag = document.activeElement ? document.activeElement.tagName : "";
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(tag);
      if (!el.detail.hidden) {
        if (k === "Escape") requestClose();
        else if (!typing && tag !== "VIDEO" && k === "ArrowLeft") goRelative(-1);
        else if (!typing && tag !== "VIDEO" && k === "ArrowRight") goRelative(1);
        return;
      }
      if (k === "/" && !typing) {
        e.preventDefault();
        openPalette();
      }
    });

    bindWallHover();
    bindIndexHover();
    bindPointer();
    $$("[data-reveal]").forEach((n) => revealIO.observe(n));
  }

  /* ================================================================
     boot
     ================================================================ */

  async function boot() {
    syncThemeIcon();
    bindEvents();
    requestAnimationFrame(loop);
    // 链接直达详情时不必等首页区块
    if (routeId()) onRoute(false);

    // 先铺骨架；首屏只请求统计和大图墙，其余区块滚动到附近时再请求
    buildHeroWall(null);
    spotlightSkeleton();
    reelSkeleton();
    listSkeleton();
    api("home/wall")
      .then((d) => buildHeroWall(d.items))
      .catch(() => buildHeroWall([]));

    let stats;
    try {
      stats = await api("stats");
    } catch (err) {
      el.empty.hidden = false;
      $("h3", el.empty).textContent = "无法读取作品数据";
      $("p:not(.empty__mark)", el.empty).innerHTML = `后端接口 <code>${esc(API_ROOT)}</code> 暂不可用（${esc(err.message)}）。`;
      el.resetFilters.hidden = true;
      el.collection.scrollIntoView();
      return;
    }

    state.stats = stats;
    buildHero(stats);
    buildTicker(stats);
    renderTechFilter();

    // 区块接口失败时只隐藏该区块
    whenNear(el.spotlight, "0px", () =>
      api("home/spotlight")
        .then((d) => buildSpotlight(d.items.map(normalize)))
        .catch(() => buildSpotlight([]))
    );
    if (stats.reelCount === 0) buildReel([], 0);
    else whenNear(el.reel, "0px 0px 40% 0px", () =>
      api("home/reel")
        .then((d) => buildReel(d.items.map(normalize), d.total))
        .catch(() => buildReel([], 0))
    );
    whenNear(el.collection, "0px 0px 40% 0px", () => state.listSeq || applyFilters(false));

    const d = new Date(stats.generatedAt);
    el.footerMeta.textContent = `数据更新于 ${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} · 共 ${stats.apps} 款作品`;

    frame.dirty = true;
  }

  boot();
})();
