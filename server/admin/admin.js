(() => {
  "use strict";

  const TECH = { Swift: "Swift", OC: "Objective-C", Flutter: "Flutter", RN: "React Native", Other: "其他" };
  const PAGE_SIZE = 50;
  const BLANK = {
    folder: "",
    name: "",
    bundleId: "",
    tech: "",
    group: "",
    repoUrl: "",
    csvUrl: "",
    localPath: "",
    product: null,
    storeListShots: [],
    visible: true,
    featured: false,
    sortWeight: 0,
    shots: [],
    video: null,
  };

  const $ = (s, r = document) => r.querySelector(s);
  const byId = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  // 素材路径相对于站点根
  const asset = (p) => (/^https?:\/\//i.test(p) ? p : "/" + String(p).replace(/^\/+/, ""));
  const pad2 = (n) => String(n).padStart(2, "0");
  const fmtTime = (iso) => {
    const d = new Date(iso);
    return isNaN(d) ? "" : `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  };

  const el = {
    login: byId("login"),
    loginForm: byId("loginForm"),
    loginErr: byId("loginErr"),
    app: byId("app"),
    stats: byId("stats"),
    logout: byId("logout"),
    q: byId("q"),
    fTech: byId("fTech"),
    fMedia: byId("fMedia"),
    fStatus: byId("fStatus"),
    create: byId("create"),
    batch: byId("batch"),
    batchCount: byId("batchCount"),
    clearSel: byId("clearSel"),
    checkAll: byId("checkAll"),
    rows: byId("rows"),
    pager: byId("pager"),
    drawer: byId("drawer"),
    form: byId("form"),
    formTitle: byId("formTitle"),
    formErr: byId("formErr"),
    del: byId("del"),
    shots: byId("shots"),
    shotCount: byId("shotCount"),
    shotAdd: byId("shotAdd"),
    shotAddBtn: byId("shotAddBtn"),
    shotFile: byId("shotFile"),
    videoFile: byId("videoFile"),
    uploadStatus: byId("uploadStatus"),
    toast: byId("toast"),
  };

  const state = { apps: [], list: [], page: 0, selected: new Set(), editing: null, shots: [], upload: false, uploading: false };

  let toastTimer;
  function toast(msg, bad) {
    el.toast.textContent = msg;
    el.toast.classList.toggle("is-bad", !!bad);
    el.toast.classList.add("is-shown");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove("is-shown"), 2200);
  }

  async function api(method, path, body) {
    const res = await fetch("/api" + path, {
      method,
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: "same-origin",
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status === 401 && path.startsWith("/admin/")) show("login");
      throw new Error((data && data.error) || `请求失败（${res.status}）`);
    }
    return data;
  }

  function show(view) {
    el.login.hidden = view !== "login";
    el.app.hidden = view !== "app";
    if (view === "login") {
      closeDrawer();
      el.loginForm.password.focus();
    }
  }

  /* ---------- 列表 ---------- */

  async function load() {
    const { items } = await api("GET", "/admin/apps");
    state.apps = items;
    const ids = new Set(items.map((a) => a.id));
    for (const id of state.selected) if (!ids.has(id)) state.selected.delete(id);
    applyFilters(false);
  }

  function applyFilters(resetPage = true) {
    const q = el.q.value.trim().toLowerCase();
    const tech = el.fTech.value;
    const media = el.fMedia.value;
    const status = el.fStatus.value;
    state.list = state.apps.filter((a) => {
      if (q && !`${a.name} ${a.folder} ${a.bundleId} ${a.tagline}`.toLowerCase().includes(q)) return false;
      if (tech && (TECH[a.tech] ? a.tech : "Other") !== tech) return false;
      if (media === "video" && !a.hasVideo) return false;
      if (media === "shots" && !a.shots) return false;
      if (media === "none" && a.shots) return false;
      if (status === "on" && !a.visible) return false;
      if (status === "off" && a.visible) return false;
      if (status === "featured" && !a.featured) return false;
      return true;
    });
    if (resetPage) state.page = 0;
    state.page = Math.min(state.page, Math.max(0, Math.ceil(state.list.length / PAGE_SIZE) - 1));
    render();
  }

  function pageRows() {
    const start = state.page * PAGE_SIZE;
    return state.list.slice(start, start + PAGE_SIZE);
  }

  function rowHTML(a) {
    const tech = TECH[a.tech] ? a.tech : "Other";
    return `<tr data-id="${a.id}" class="${a.visible ? "" : "is-off"}">
      <td><input type="checkbox" data-check ${state.selected.has(a.id) ? "checked" : ""} aria-label="选择" /></td>
      <td><button type="button" class="name" data-edit><b>${esc(a.name)}</b><span>${esc(a.folder)}${a.tagline ? ` · ${esc(a.tagline)}` : ""}</span></button></td>
      <td><span class="tag tag--${tech}">${TECH[tech]}</span></td>
      <td class="muted">${a.shots} 图${a.hasVideo ? " · 视频" : ""}</td>
      <td class="c-num">${a.sortWeight || ""}</td>
      <td class="c-mid"><label class="switch" title="上架 / 下架"><input type="checkbox" data-flag="visible" ${a.visible ? "checked" : ""} /><span></span></label></td>
      <td class="c-mid"><button type="button" class="star ${a.featured ? "is-on" : ""}" data-flag="featured" title="精选">★</button></td>
      <td class="muted">${fmtTime(a.updatedAt)}</td>
      <td><button type="button" class="btn btn--sm" data-edit>编辑</button></td>
    </tr>`;
  }

  function render() {
    const on = state.apps.filter((a) => a.visible).length;
    const featured = state.apps.filter((a) => a.featured).length;
    el.stats.textContent = `共 ${state.apps.length} 款 · 上架 ${on} · 精选 ${featured}`;

    const rows = pageRows();
    el.rows.innerHTML = rows.length ? rows.map(rowHTML).join("") : `<tr><td colspan="9" class="empty">没有匹配的作品</td></tr>`;
    el.checkAll.checked = rows.length > 0 && rows.every((a) => state.selected.has(a.id));

    const pages = Math.max(1, Math.ceil(state.list.length / PAGE_SIZE));
    el.pager.innerHTML = `<span class="muted">共 ${state.list.length} 条 · 第 ${state.page + 1} / ${pages} 页</span>
      <button class="btn btn--sm" type="button" data-page="-1" ${state.page === 0 ? "disabled" : ""}>上一页</button>
      <button class="btn btn--sm" type="button" data-page="1" ${state.page >= pages - 1 ? "disabled" : ""}>下一页</button>`;

    el.batch.hidden = state.selected.size === 0;
    el.batchCount.textContent = `已选 ${state.selected.size} 项`;
  }

  async function setFlags(ids, flags) {
    try {
      await api("POST", "/admin/apps/batch", { ids, ...flags });
      const set = new Set(ids);
      const now = new Date().toISOString();
      state.apps.forEach((a) => set.has(a.id) && Object.assign(a, flags, { updatedAt: now }));
      applyFilters(false);
      toast(`已更新 ${ids.length} 项`);
    } catch (err) {
      toast(err.message, true);
      render();
    }
  }

  /* ---------- 编辑抽屉 ---------- */

  function renderShots() {
    const n = state.shots.length;
    el.shotCount.textContent = n ? `${n} 张，前台按文件名末尾的序号排序` : "";
    el.shots.innerHTML = state.shots
      .map(
        (p, i) => `<figure class="shot" title="${esc(p)}">
          <img src="${esc(encodeURI(asset(p)))}" alt="" loading="lazy" />
          <div class="shot__bar">
            <span class="muted">${esc(p.split("/").pop())}</span>
            <button type="button" data-shot-del data-i="${i}" aria-label="删除">✕</button>
          </div>
        </figure>`
      )
      .join("");
  }

  async function openDrawer(id) {
    let app;
    try {
      app = id ? await api("GET", `/admin/apps/${id}`) : { ...BLANK };
    } catch (err) {
      return toast(err.message, true);
    }
    state.editing = app;
    state.shots = app.shots.slice();
    const f = el.form.elements;
    for (const k of ["name", "folder", "bundleId", "tech", "group", "repoUrl", "localPath"]) f[k].value = app[k] || "";
    f.sortWeight.value = app.sortWeight || 0;
    f.visible.checked = app.visible;
    f.featured.checked = app.featured;
    f.video.value = app.video || "";
    f.storeListShots.value = (app.storeListShots || []).join(",");
    f.product.value = app.product ? JSON.stringify(app.product, null, 2) : "";
    el.formTitle.textContent = id ? `编辑 · ${app.name}` : "新建作品";
    el.del.hidden = !id;
    el.formErr.textContent = "";
    el.shotAdd.value = "";
    el.uploadStatus.hidden = true;
    el.uploadStatus.textContent = "";
    renderShots();
    el.drawer.hidden = false;
    $(".drawer__body", el.form).scrollTop = 0;
    f.name.focus();
  }

  function closeDrawer() {
    el.drawer.hidden = true;
    state.editing = null;
  }

  function collect() {
    const f = el.form.elements;
    let product = null;
    if (f.product.value.trim()) {
      try {
        product = JSON.parse(f.product.value);
      } catch {
        throw new Error("产品信息不是合法的 JSON");
      }
    }
    const listShots = f.storeListShots.value
      .split(/[,，\s]+/)
      .filter(Boolean)
      .map(Number);
    if (listShots.some((n) => !Number.isInteger(n) || n <= 0)) throw new Error("商店列表图序号只能填正整数");
    return {
      ...state.editing,
      name: f.name.value,
      folder: f.folder.value,
      bundleId: f.bundleId.value,
      tech: f.tech.value,
      group: f.group.value,
      repoUrl: f.repoUrl.value,
      localPath: f.localPath.value,
      sortWeight: Number(f.sortWeight.value || 0),
      visible: f.visible.checked,
      featured: f.featured.checked,
      video: f.video.value || null,
      storeListShots: listShots,
      product,
      shots: state.shots,
    };
  }

  async function save(e) {
    e.preventDefault();
    el.formErr.textContent = "";
    const btn = $('[type="submit"]', el.form);
    btn.disabled = true;
    try {
      const body = collect();
      const id = state.editing.id;
      await (id ? api("PUT", `/admin/apps/${id}`, body) : api("POST", "/admin/apps", body));
      closeDrawer();
      await load();
      toast("已保存");
    } catch (err) {
      el.formErr.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  }

  async function remove() {
    const app = state.editing;
    if (!app || !app.id || !confirm(`确定删除「${app.name}」？此操作不可恢复。`)) return;
    try {
      await api("DELETE", `/admin/apps/${app.id}`);
      closeDrawer();
      await load();
      toast("已删除");
    } catch (err) {
      el.formErr.textContent = err.message;
    }
  }

  /* ---------- OSS 直传 ---------- */

  function ossError(xhr) {
    const pick = (tag) => (new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xhr.responseText || "") || [])[1] || "";
    const code = pick("Code");
    if (!xhr.status) return "无法连接 OSS：请检查 Bucket 名称、地域，以及跨域（CORS）规则是否允许当前后台地址 POST";
    return `OSS 拒绝上传（${xhr.status}${code ? ` ${code}` : ""}）${pick("Message")}`;
  }

  function postToOss(sig, file, onProgress) {
    return new Promise((resolve, reject) => {
      const form = new FormData();
      for (const [k, v] of Object.entries(sig.fields)) form.append(k, v);
      form.append("file", file);
      const xhr = new XMLHttpRequest();
      xhr.open("POST", sig.host);
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
      xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(ossError(xhr))));
      xhr.onerror = () => reject(new Error(ossError(xhr)));
      xhr.send(form);
    });
  }

  async function upload(files, type) {
    if (!files.length || state.uploading) return;
    const target = state.editing;
    const submit = $('[type="submit"]', el.form);
    state.uploading = true;
    submit.disabled = true;
    el.formErr.textContent = "";
    el.uploadStatus.hidden = false;
    let done = 0;
    try {
      for (const file of files) {
        const sig = await api("POST", "/admin/uploads", { type, folder: el.form.elements.folder.value, filename: file.name });
        if (file.size > sig.maxSize) throw new Error(`${file.name} 超过 ${Math.round(sig.maxSize / 1048576)}MB 上限`);
        await postToOss(sig, file, (p) => (el.uploadStatus.textContent = `正在上传 ${file.name}（${done + 1}/${files.length}）${p}%`));
        if (state.editing !== target) return;
        if (type === "shot") state.shots.push(sig.url);
        else el.form.elements.video.value = sig.url;
        done++;
        renderShots();
      }
      el.uploadStatus.textContent = `已上传 ${done} 个文件，点击保存后生效`;
    } catch (err) {
      el.uploadStatus.textContent = done ? `已上传 ${done} 个文件，其余失败` : "";
      el.formErr.textContent = err.message;
    } finally {
      state.uploading = false;
      submit.disabled = false;
    }
  }

  /* ---------- 事件 ---------- */

  async function enter() {
    const me = await api("GET", "/admin/me");
    state.upload = !!me.upload;
    document.querySelectorAll("[data-upload]").forEach((n) => (n.hidden = !state.upload));
    await load();
    show("app");
  }

  el.loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    el.loginErr.textContent = "";
    try {
      await api("POST", "/login", { password: el.loginForm.password.value });
      el.loginForm.reset();
      await enter();
    } catch (err) {
      el.loginErr.textContent = err.message;
    }
  });

  el.logout.addEventListener("click", async () => {
    await api("POST", "/logout").catch(() => {});
    state.apps = [];
    state.selected.clear();
    show("login");
  });

  el.q.addEventListener("input", () => applyFilters());
  [el.fTech, el.fMedia, el.fStatus].forEach((s) => s.addEventListener("change", () => applyFilters()));
  el.create.addEventListener("click", () => openDrawer(null));

  el.pager.addEventListener("click", (e) => {
    const b = e.target.closest("[data-page]");
    if (!b || b.disabled) return;
    state.page += Number(b.dataset.page);
    render();
    scrollTo({ top: 0 });
  });

  el.checkAll.addEventListener("change", () => {
    pageRows().forEach((a) => (el.checkAll.checked ? state.selected.add(a.id) : state.selected.delete(a.id)));
    render();
  });
  el.clearSel.addEventListener("click", () => {
    state.selected.clear();
    render();
  });
  el.batch.addEventListener("click", (e) => {
    const b = e.target.closest("[data-batch]");
    if (b) setFlags([...state.selected], { [b.dataset.batch]: b.dataset.value === "1" });
  });

  el.rows.addEventListener("click", (e) => {
    const tr = e.target.closest("tr[data-id]");
    if (!tr) return;
    const id = Number(tr.dataset.id);
    if (e.target.closest("[data-edit]")) return openDrawer(id);
    const star = e.target.closest('button[data-flag="featured"]');
    if (star) {
      const a = state.apps.find((x) => x.id === id);
      setFlags([id], { featured: !a.featured });
    }
  });
  el.rows.addEventListener("change", (e) => {
    const tr = e.target.closest("tr[data-id]");
    if (!tr) return;
    const id = Number(tr.dataset.id);
    if (e.target.matches("[data-check]")) {
      e.target.checked ? state.selected.add(id) : state.selected.delete(id);
      render();
    } else if (e.target.matches('[data-flag="visible"]')) {
      setFlags([id], { visible: e.target.checked });
    }
  });

  el.form.addEventListener("submit", save);
  el.del.addEventListener("click", remove);
  el.drawer.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]")) closeDrawer();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !el.drawer.hidden) closeDrawer();
  });

  el.shots.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-shot-del]");
    if (!b) return;
    state.shots.splice(Number(b.dataset.i), 1);
    renderShots();
  });
  const addShot = () => {
    const p = el.shotAdd.value.trim();
    if (!p) return;
    state.shots.push(p);
    el.shotAdd.value = "";
    renderShots();
  };
  el.shotAddBtn.addEventListener("click", addShot);
  [
    [el.shotFile, "shot"],
    [el.videoFile, "video"],
  ].forEach(([input, type]) =>
    input.addEventListener("change", () => {
      upload([...input.files], type);
      input.value = "";
    })
  );
  el.shotAdd.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addShot();
    }
  });

  /* ---------- 启动 ---------- */

  enter().catch(() => show("login"));
})();
