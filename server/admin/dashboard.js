(() => {
  "use strict";
  const { api, start, esc, icon, imagePath } = window.Admin;
  const number = (n) => n.toLocaleString("zh-CN");
  const library = (a) => "apps.html?q=" + encodeURIComponent(a.projectId);
  function photo(path) {
    return path ? `<img src="${esc(imagePath(path))}" alt="" loading="lazy">` : "";
  }
  function metric(label, value, glyph, theme, filter = "") {
    return `<a class="metric ${theme}" href="apps.html${filter}" title="查看作品列表"><span class="metric-icon">${icon(glyph)}</span>
      <div><p>${label}</p><strong>${number(value)}</strong></div></a>`;
  }
  function section(title, info, href, action) {
    return `<header class="panel-head"><div><h2>${title}</h2><small>${info}</small></div>
      ${href ? `<a class="action-link" href="${href}">${action} ↗</a>` : ""}</header>`;
  }
  function rows(items, spotlight) {
    return items.map((a, i) => `<a class="preview-row" href="${library(a)}">
      <span class="rank">${String(i + 1).padStart(2, "0")}</span>
      <span class="thumb"><b>${esc(a.name.slice(0, 1))}</b>${photo(a.icon || a.cover || a.showcase?.[0])}</span>
      <span class="preview-name"><strong>${esc(a.name)}</strong><small>${esc(spotlight ? a.tagline || a.tech : a.projectId)}</small></span>
      <span class="category">${esc(spotlight ? a.category || a.tech : a.tech)}</span></a>`).join("") || '<p class="empty">暂无可展示作品</p>';
  }
  const screening = document.getElementById("screening");
  const player = screening.querySelector("video");
  let program = [];
  let wallImages = [];
  document.getElementById("dashboard").addEventListener("click", (event) => {
    const shot = event.target.closest("[data-wall-shot]");
    if (shot) return window.Admin.openGallery(wallImages, Number(shot.dataset.wallShot), shot);
    const button = event.target.closest("[data-play]");
    if (!button) return;
    const app = program[Number(button.dataset.play)];
    document.getElementById("filmTitle").textContent = app.name;
    document.getElementById("manageFilm").href = library(app);
    document.getElementById("playbackError").hidden = true;
    const local = imagePath(app.video);
    const web = "/resources/demo-recordings-web/" + local.split("/").pop().replace(/\.[^.]+$/, ".mp4");
    const urls = /^https?:\/\//i.test(local) ? [local] : [web, local, "https://appspace-assets.oss-cn-beijing.aliyuncs.com" + web];
    player.poster = imagePath(app.poster || app.icon);
    const sources = Array.from(new Set(urls), (url) => {
      const source = document.createElement("source");
      source.src = url;
      return source;
    });
    sources.at(-1).onerror = () => { document.getElementById("playbackError").hidden = false; };
    player.replaceChildren(...sources);
    player.load();
    screening.showModal();
    player.play().catch(() => {});
  });
  screening.addEventListener("close", () => {
    player.pause();
    player.replaceChildren();
    player.load();
  });

  function navigation(strip) {
    const controls = document.createElement("div");
    controls.className = "strip-nav";
    controls.innerHTML = `<button aria-label="向左翻页">${icon("left")}</button><button aria-label="向右翻页">${icon("right")}</button>`;
    strip.closest(".panel").querySelector(".panel-head").append(controls);
    const [prev, next] = controls.children;
    function update() {
      controls.hidden = strip.clientWidth >= strip.scrollWidth - 1;
      prev.disabled = strip.scrollLeft <= 1;
      next.disabled = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1;
    }
    prev.onclick = () => strip.scrollBy({ left: -strip.clientWidth * .85 });
    next.onclick = () => strip.scrollBy({ left: strip.clientWidth * .85 });
    strip.addEventListener("scroll", update, {passive:true});
    const observer = new ResizeObserver(update);
    observer.observe(strip);
    return () => observer.disconnect();
  }
  let dispose = [];
  async function resumeBatch() {
    const resume = document.getElementById("resume");
    const { batches } = await api("GET", "/admin/batches");
    const latest = batches.find(b => !b.automated && b.published < b.total);
    resume.hidden = !latest;
    if (!latest) return;
    resume.href = "batches.html?batch=" + encodeURIComponent(latest.id);
    resume.innerHTML = `${icon("stack")}<strong>${esc(latest.title)}</strong>
      <span>已完成 ${latest.published} / ${latest.total} 款</span><b>继续上架 ${icon("right")}</b>`;
  }
  async function load() {
    const refresh = document.getElementById("refresh");
    refresh.disabled = true;
    try {
      const [d] = await Promise.all([api("GET", "/admin/dashboard"), resumeBatch().catch(() => { document.getElementById("resume").hidden = true; })]);
      const stats = d.stats;
      document.getElementById("overviewNote").textContent = `全库 ${number(d.total)} 款作品，${number(d.total - stats.apps)} 款已下架。`;
      wallImages = d.wall.map((a) => ({ title: a.name, path: a.cover, href: library(a) }));
      const gallery = wallImages.map((item, i) => `<button type="button" data-wall-shot="${i}" title="${esc(item.title)}" aria-label="全屏查看 ${esc(item.title)}">${photo(item.path)}</button>`).join("");
      program = d.reel;
      const films = program.map((a, i) => `<button type="button" class="film" data-play="${i}" aria-label="预览 ${esc(a.name)} 录屏">
        <span class="film-cover">${photo(a.poster || a.icon)}<i aria-hidden="true">▶</i></span>
        <strong>${esc(a.name)}</strong><small>${String(i + 1).padStart(2, "0")} · ${esc(a.tech)}</small></button>`).join("");
      document.getElementById("dashboard").innerHTML = `
        <div class="metrics">
          ${metric("上架作品", stats.apps, "apps", "indigo", "?status=on")}
          ${metric("商店截图", stats.shots, "image", "rose", "?media=shots&status=on")}
          ${metric("演示录屏", stats.videos, "reel", "teal", "?media=video&status=on")}
          ${metric("技术栈", Object.keys(stats.techs).length, "stack", "amber")}
        </div>
        <section class="wall-panel panel">
          ${section("首屏截图墙", `今日展示 ${d.wall.length} 张 · 每日自动轮换`)}
          <div class="wall-strip">${gallery || '<p class="empty">暂无截图</p>'}</div>
        </section>
        <section class="panel cinema">
          ${section("演示影院", `当前展示 ${d.reel.length} 部 · 按全库名次排列`, "apps.html?media=video", "编辑片单")}
          <div class="film-strip">${films || '<p class="empty">片单为空。可在作品管理中将带录屏的作品加入影院。</p>'}</div>
        </section>
        <div class="panel-pair"><section class="panel">
          ${section("今日精选", "按前台展示顺序排列，空位每日自动补齐", "spotlight.html", "管理精选")}
          ${rows(d.spotlight, true)}</section>
          <section class="panel">${section("全部作品", "前台默认顺序 · 前五项", "apps.html", "管理顺序")}
          ${rows(d.collection, false)}</section></div>`;
      dispose.forEach((disconnect) => disconnect());
      dispose = Array.from(document.querySelectorAll(".wall-strip, .film-strip"), navigation);
    } finally {
      refresh.disabled = false;
    }
  }
  document.getElementById("refresh").onclick = async () => {
    try { await load(); } catch (err) { if (err.status !== 401) window.alert(err.message); }
  };
  start(load);
})();
