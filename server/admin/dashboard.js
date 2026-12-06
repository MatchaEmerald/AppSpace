(() => {
  "use strict";
  const { api, start, esc, icon, imagePath } = window.Admin;
  const number = (n) => n.toLocaleString("zh-CN");
  const library = (a) => "apps.html?q=" + encodeURIComponent(a.projectId);
  function photo(path) {
    return path ? `<img src="${esc(imagePath(path))}" alt="" loading="lazy">` : "";
  }
  function metric(label, value, glyph, theme) {
    return `<article class="metric ${theme}"><span class="metric-icon">${icon(glyph)}</span>
      <div><p>${label}</p><strong>${number(value)}</strong></div></article>`;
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

  async function load() {
    const refresh = document.getElementById("refresh");
    refresh.disabled = true;
    try {
      const d = await api("GET", "/admin/dashboard");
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
          ${metric("上架作品", stats.apps, "apps", "indigo")}
          ${metric("商店截图", stats.shots, "image", "rose")}
          ${metric("演示录屏", stats.videos, "reel", "teal")}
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
    } finally {
      refresh.disabled = false;
    }
  }
  document.getElementById("refresh").onclick = async () => {
    try { await load(); } catch (err) { if (err.status !== 401) window.alert(err.message); }
  };
  start(load);
})();
