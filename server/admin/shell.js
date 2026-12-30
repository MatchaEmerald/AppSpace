(() => {
  "use strict";

  const byId = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const paths = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    folder: '<path d="M3 18V6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Zm0-8h18"/>',
    doc: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8l-5-5Zm0 0v6h5M9 13h6m-6 4h4"/>',
    search: '<circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>',
    check: '<path d="m4 12 5 5L20 6"/>',
    external: '<path d="M10 5H4v15h15v-6M13 4h7v7m0-7L9 15"/>',
    download: '<path d="M12 3v12m-5-5 5 5 5-5M4 17v3h16v-3"/>',
    refresh: '<path d="M20 10a8 8 0 1 0-1 6M20 4v6h-6"/>',
    upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
    dashboard: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    apps: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 9v11"/>',
    reel: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.4"/><path d="m4 17 5-5 4 4 3-3 5 5"/>',
    stack: '<path d="m12 3 10 5-10 5L2 8zM3 12l9 5 9-5M3 16l9 5 9-5"/>',
    star: '<path d="m12 3 2.8 5.7 6.3.9-4.6 4.5 1.1 6.3-5.6-3-5.6 3 1.1-6.3L3 9.6l6.2-.9z"/>',
    expand: '<path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/>',
    trash: '<path d="M4 7h16m-12 0 1 13h6l1-13M9 7V4h6v3"/>',
    left: '<path d="m14 5-7 7 7 7"/>',
    right: '<path d="m10 5 7 7-7 7"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    logout: '<path d="M10 4H4v16h6m5-12 4 4-4 4m-7-4h11"/>',
  };
  const icon = (name) => `<svg class="glyph" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
  const page = document.body.dataset.page;
  const nav = (active, href, name, glyph) => `<a href="${href}" ${active ? 'aria-current="page"' : ''}>${icon(glyph)}${name}</a>`;
  document.body.insertAdjacentHTML("afterbegin", `
    <section class="login" id="login" hidden><form class="login__card" id="loginForm">
      <img src="logo.svg" width="44" height="44" alt=""><h1>登录作品馆后台</h1>
      <label>管理员密码<input autofocus name="password" type="password" required autocomplete="current-password"></label>
      <button class="btn btn--primary">登录</button><p class="err" id="loginErr" role="alert"></p>
    </form></section>
    <aside class="sidebar" id="sidebar" hidden>
      <a class="brand" href="./"><img src="logo.svg" width="36" height="36" alt=""><span>Appspace<small>作品馆管理后台</small></span></a>
      <nav aria-label="后台导航">${nav(page === "dashboard", "./", "首页看板", "dashboard")}${nav(page === "batches", "batches.html", "批量上架", "upload")}${nav(page === "apps", "apps.html", "作品管理", "apps")}${nav(page === "spotlight", "spotlight.html", "今日精选", "star")}</nav>
      <a class="visit" href="/" target="_blank" rel="noopener">查看作品馆 ${icon("external")}</a>
      <div class="preferences"><label for="fontSize">界面字号</label>
        <select id="fontSize"><option value="14">紧凑</option><option value="16">标准</option><option value="18">大号</option><option value="20">特大</option></select>
        <button class="signout" id="logout" type="button">${icon("logout")}退出登录</button>
      </div>
    </aside>
    <div class="app" id="loadError" role="alert" hidden><p></p><button type="button" class="btn">重新加载</button></div>`);
  for (const el of document.querySelectorAll("[data-icon]")) el.insertAdjacentHTML("afterbegin", icon(el.dataset.icon));
  const search = byId("q") || byId("search");
  if (search) {
    const box = document.createElement("div");
    box.className = "search-box";
    box.innerHTML = icon("search") + "<kbd>/</kbd>";
    search.before(box);
    box.append(search);
    search.setAttribute("aria-keyshortcuts", "/");
    document.addEventListener("keydown", (e) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || !search.offsetWidth ||
          document.querySelector("dialog[open]") || e.target.matches("input,select,textarea,[contenteditable]")) return;
      e.preventDefault();
      search.focus();
      search.select();
    });
  }
  function setSize(value) {
    const size = ["14", "16", "18", "20"].includes(value) ? value : "16";
    document.documentElement.style.fontSize = size + "px";
    byId("fontSize").value = size;
  }
  setSize(localStorage.getItem("appspace-admin-font"));
  byId("fontSize").onchange = (event) => {
    setSize(event.target.value);
    localStorage.setItem("appspace-admin-font", event.target.value);
  };
  function loginView() {
    for (const id of ["sidebar", "app", "loadError"]) if (byId(id)) byId(id).hidden = true;
    Array.from(document.querySelectorAll("dialog[open]")).reverse().forEach((dialog) => dialog.close());
    byId("login").hidden = false;
    byId("loginForm").elements.password.focus();
  }
  async function api(method, path, body) {
    const response = await fetch("/api" + path, {
      method, credentials: "same-origin",
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const value = await response.json().catch(() => null);
    if (!response.ok) {
      if (response.status === 401 && path.startsWith("/admin/")) loginView();
      throw Object.assign(new Error(value?.error || `请求失败（${response.status}）`), { status: response.status });
    }
    return value;
  }
  function start(load) {
    async function enter() {
      try {
        const me = await api("GET", "/admin/me");
        byId("login").hidden = true;
        byId("sidebar").hidden = false;
        await load(me);
        byId("app").hidden = false;
        byId("loadError").hidden = true;
      } catch (err) {
        if (err.status === 401) return;
        byId("loadError").hidden = false;
        byId("loadError").querySelector("p").textContent = err.message;
      }
    }
    byId("loadError").querySelector("button").onclick = enter;
    byId("loginForm").onsubmit = async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const submit = form.querySelector("button");
      submit.disabled = true;
      try {
        await api("POST", "/login", { password: form.elements.password.value });
        form.reset();
        byId("loginErr").textContent = "";
        await enter();
      } catch (err) {
        byId("loginErr").textContent = err.message;
      } finally {
        submit.disabled = false;
      }
    };
    byId("logout").onclick = async () => {
      try {
        await api("POST", "/logout");
        location.reload();
      } catch (err) {
        window.alert(err.message);
      }
    };
    enter();
  }

  function imagePath(path) {
    if (!path) return "";
    if (/^https?:\/\//i.test(path)) return path;
    return "/" + path.replace(/^resources\/store-screenshots\//, "resources/store-screenshots-web/")
      .replace(/^(resources\/store-screenshots-web\/.*)\.png$/i, "$1.webp").replace(/^\/+/, "");
  }
  document.addEventListener("error", (event) => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement) || img.hasAttribute("data-gallery-main")) return;
    const path = img.getAttribute("src");
    if (path?.startsWith("/resources/")) img.src = "https://appspace-assets.oss-cn-beijing.aliyuncs.com" + path;
    else if (img.parentElement?.classList.contains("thumb")) img.hidden = true;
  }, true);

  window.Admin = { api, start, esc, icon, imagePath };
})();
