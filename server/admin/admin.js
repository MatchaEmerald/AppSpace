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
    inReel: false,
    sortWeight: 0,
    shots: [],
    video: null,
  };

  const $ = (s, r = document) => r.querySelector(s);
  const byId = (id) => document.getElementById(id);
  const { esc, api, imagePath, icon } = window.Admin;
  const pad2 = (n) => String(n).padStart(2, "0");
  const fmtTime = (iso) => {
    const d = new Date(iso);
    return isNaN(d) ? "" : `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  };

  const el = {
    stats: byId("stats"),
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

  /* ---------- 列表 ---------- */

  async function load() {
    const { items } = await api("GET", "/admin/apps");
    state.apps = items.map((a, i) => ({ ...a, rank: i + 1 }));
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
      if (q && !`${a.projectId} ${a.name} ${a.folder} ${a.bundleId} ${a.tagline}`.toLowerCase().includes(q)) return false;
      if (tech && (TECH[a.tech] ? a.tech : "Other") !== tech) return false;
      if (media === "video" && !a.hasVideo) return false;
      if (media === "noVideo" && a.hasVideo) return false;
      if (media === "shots" && !a.shots) return false;
      if (media === "none" && a.shots) return false;
      if (status === "on" && !a.visible) return false;
      if (status === "off" && a.visible) return false;
      if (status === "inReel" && !a.inReel) return false;
      return true;
    });
    byId("clearFilters").hidden = !(q || tech || media || status);
    const allowed = new Set(state.list.map((app) => app.id));
    for (const id of state.selected) if (!allowed.has(id)) state.selected.delete(id);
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
      <td><input type="checkbox" data-check ${state.selected.has(a.id) ? "checked" : ""} aria-label="选择 ${esc(a.name)}" /></td>
      <td><button type="button" class="name" data-edit>
        <span class="thumb">${esc(a.name.slice(0,1))}${a.icon ? `<img src="${esc(imagePath(a.icon))}" loading="lazy" alt="">` : ""}</span>
        <b>${esc(a.name)}</b><span><code>${esc(a.projectId)}</code>${a.tagline ? ` · ${esc(a.tagline)}` : ""}</span></button></td>
      <td><span class="tag tag--${tech}">${TECH[tech]}</span></td>
      <td class="muted">${a.shots} 图${a.hasVideo ? " · 视频" : ""}</td>
      <td class="c-num"><button class="rank-btn" data-move title="调整全库名次" aria-label="调整 ${esc(a.name)} 的全库名次">#${a.rank} ↕</button></td>
      <td class="c-mid"><label class="switch" title="上架 / 下架"><input type="checkbox" data-flag="visible" aria-label="${esc(a.name)} 上架" ${a.visible ? "checked" : ""} /><span></span></label></td>
      <td class="c-mid"><button type="button" class="reel-btn ${a.inReel ? "is-on" : ""}" data-flag="inReel" aria-pressed="${a.inReel}" ${a.hasVideo ? "" : "disabled"} title="${a.hasVideo ? "切换影院片单" : "添加录屏后可加入影院"}">${a.inReel ? "已入选" : a.hasVideo ? "＋ 加入" : "无录屏"}</button></td>
      <td class="muted">${fmtTime(a.updatedAt)}</td>
      <td><button type="button" class="btn btn--sm" data-edit>编辑</button></td>
    </tr>`;
  }

  function render() {
    const on = state.apps.filter((a) => a.visible).length;
    const inReel = state.apps.filter((a) => a.inReel).length;
    el.stats.textContent = `共 ${state.apps.length} 款 · 已上架 ${on} · 影院已选 ${inReel}`;

    const rows = pageRows();
    el.rows.innerHTML = rows.length ? rows.map(rowHTML).join("") : `<tr><td colspan="9" class="empty">没有匹配的作品</td></tr>`;
    const query = new URLSearchParams();
    for (const [key, field] of Object.entries({ q: el.q, media: el.fMedia, tech: el.fTech, status: el.fStatus })) {
      if (field.value) query.set(key, field.value);
    }
    if (state.page) query.set("page", String(state.page + 1));
    const path = location.pathname + (query.size ? "?" + query : "");
    if (location.pathname + location.search !== path) history.replaceState(null, "", path);
    byId("resultCount").textContent = byId("clearFilters").hidden ? "" : "找到 " + state.list.length + " 款";

    const pages = Math.max(1, Math.ceil(state.list.length / PAGE_SIZE));
    el.pager.innerHTML = `<span class="muted">共 ${state.list.length} 条 · 第 ${state.page + 1} / ${pages} 页</span>
      <button class="btn btn--sm" type="button" data-page="-1" ${state.page === 0 ? "disabled" : ""}>上一页</button>
      <button class="btn btn--sm" type="button" data-page="1" ${state.page >= pages - 1 ? "disabled" : ""}>下一页</button>`;

    updateSelection();
  }

  function updateSelection() {
    const rows = pageRows();
    const checked = rows.filter(a => state.selected.has(a.id)).length;
    el.checkAll.disabled = !rows.length;
    el.checkAll.checked = rows.length > 0 && checked === rows.length;
    el.checkAll.indeterminate = checked > 0 && checked < rows.length;
    for (const checkbox of el.rows.querySelectorAll("[data-check]")) {
      checkbox.checked = state.selected.has(Number(checkbox.closest("tr").dataset.id));
    }
    byId("selectFiltered").textContent = `全选结果（${state.list.length}）`;
    byId("selectFiltered").hidden = state.selected.size >= state.list.length;
    el.batch.querySelector('[data-batch="inReel"][data-value="1"]').disabled =
      !state.apps.some((a) => state.selected.has(a.id) && a.hasVideo && !a.inReel);
    el.batch.hidden = state.selected.size === 0;
    const extra = state.selected.size - checked;
    el.batchCount.textContent = `已选 ${state.selected.size} 款` + (extra ? ` · 其他页 ${extra} 款` : "");
  }

  async function setFlags(ids, flags, batch = false) {
    try {
      const eligible = flags.inReel ? new Set(state.apps.filter((a) => a.hasVideo).map((a) => a.id)) : null;
      const targets = eligible ? ids.filter((id) => eligible.has(id)) : ids;
      if (!targets.length) return toast("请选择有录屏的作品");
      const result = await api("POST", "/admin/apps/batch", { ids: targets, ...flags });
      if (batch) state.selected.clear();
      await load();
      toast(`已更新 ${result.changed} 项` + (targets.length < ids.length ? `，跳过 ${ids.length - targets.length} 项无录屏作品` : ""));
    } catch (err) {
      toast(err.message, true);
      render();
    }
  }

  /* ---------- 编辑抽屉 ---------- */

  const tabs = Array.from(el.form.querySelectorAll('[role="tab"]'));
  function selectTab(tab) {
    for (const button of tabs) {
      const selected = button === tab;
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
      byId(button.getAttribute("aria-controls")).hidden = !selected;
    }
    $(".drawer__body", el.form).scrollTop = 0;
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => selectTab(tab));
    tab.addEventListener("keydown", (event) => {
      const positions = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 };
      if (!Object.hasOwn(positions, event.key)) return;
      event.preventDefault();
      const next = tabs[(positions[event.key] + tabs.length) % tabs.length];
      selectTab(next);
      next.focus();
    });
  });
  el.form.addEventListener("invalid", (event) => {
    const panel = event.target.closest('[role="tabpanel"]');
    if (panel?.hidden) selectTab(byId(panel.getAttribute("aria-labelledby")));
  }, true);

  function renderShots() {
    el.shotCount.textContent = state.shots.length + " 张";
    el.shots.innerHTML = state.shots.map((path, i) => {
      const file = path.split(/[?#]/)[0].split("/").pop();
      return `<figure class="shot">
        <button type="button" class="shot__open" data-shot-open="${i}" aria-label="全屏查看第 ${i + 1} 张截图">
          <img src="${esc(imagePath(path))}" alt="" loading="${i < 8 ? "eager" : "lazy"}" draggable="false">
          <span class="shot__expand">${icon("expand")}</span>
        </button>
        <figcaption class="shot__bar"><span title="${esc(file)}">${esc(file)}</span>
          <button type="button" data-shot-del data-i="${i}" title="移除此图" aria-label="移除第 ${i + 1} 张截图">${icon("trash")}</button>
        </figcaption>
      </figure>`;
    }).join("");
  }

  async function openDrawer(id) {
    let app;
    try {
      app = id ? await api("GET", `/admin/apps/${id}`) : { ...BLANK };
    } catch (err) {
      return toast(err.message, true);
    }
    state.editing = app;
    const preview = app.icon || state.apps.find(a => a.id === id)?.icon;
    byId("iconPreview").hidden = !preview;
    if (preview) byId("iconPreview").src = imagePath(preview);
    state.shots = app.shots.slice();
    const f = el.form.elements;
    for (const k of ["name", "folder", "bundleId", "tech", "group", "repoUrl", "localPath"]) f[k].value = app[k] || "";
    f.projectId.value = app.projectId || "";
    f.sortWeight.value = app.sortWeight || 0;
    f.visible.checked = app.visible;
    f.inReel.checked = app.inReel;
    f.video.value = app.video || "";
    f.storeListShots.value = (app.storeListShots || []).join(",");
    const p = app.product || {};
    for (const key of ["tagline", "category", "summary", "audience", "source"]) f[key].value = p[key] || "";
    byId("features").replaceChildren();
    byId("scenarios").replaceChildren();
    (p.features || []).forEach((feature) => addEntry("features", feature));
    (p.scenarios || []).forEach((scenario) => addEntry("scenarios", scenario));
    syncCinema();
    el.formTitle.textContent = id ? app.name : "新建作品";
    byId("editorMark").innerHTML = icon("apps");
    el.del.hidden = !id;
    el.formErr.textContent = "";
    f.storeListShots.closest("details").open = false;
    el.uploadStatus.hidden = true;
    el.uploadStatus.textContent = "";
    renderShots();
    const initialTab = byId(id ? "tab-media" : "tab-basic");
    selectTab(initialTab);
    original = snapshot();
    if (!el.drawer.open) el.drawer.showModal();
    (id ? initialTab : f.name).focus({ preventScroll: true });
  }

  let original;
  function snapshot() {
    const fields = Array.from(el.form.querySelectorAll("input:not([type=file]), textarea, select"),
      field => field.type === "checkbox" ? field.checked : field.value);
    return JSON.stringify([fields, state.shots, state.editing?.icon]);
  }
  const dirty = () => el.drawer.open && (state.uploading || snapshot() !== original);
  function dismiss() {
    if (state.uploading) {
      el.formErr.textContent = "素材正在上传，请稍候";
      return;
    }
    if (!dirty() || confirm("有未保存的修改，确定放弃？")) closeDrawer();
  }
  el.drawer.oncancel = (event) => { event.preventDefault(); dismiss(); };
  window.addEventListener("beforeunload", (event) => {
    if (dirty()) { event.preventDefault(); event.returnValue = ""; }
  });
  el.form.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      el.form.querySelector("[type=submit]").click();
    }
  });
  function closeDrawer() {
    el.drawer.close();
    state.editing = null;
  }

  function syncCinema() {
    const f = el.form.elements;
    f.inReel.disabled = !f.video.value.trim();
    if (f.inReel.disabled) f.inReel.checked = false;
  }
  el.form.elements.video.addEventListener("input", syncCinema);
  function addEntry(group, value) {
    const row = document.createElement("div");
    row.className = "entry";
    const fields = group === "features"
      ? [["功能名称", value?.title], ["功能描述", value?.desc]]
      : [["使用场景", value]];
    for (const [label, text] of fields) {
      const field = document.createElement("label");
      field.textContent = label;
      const input = document.createElement(label === "功能描述" ? "textarea" : "input");
      input.value = text || "";
      field.append(input);
      row.append(field);
    }
    const remove = document.createElement("button");
    remove.className = "btn btn--sm";
    remove.type = "button";
    remove.textContent = "移除";
    remove.onclick = () => row.remove();
    row.append(remove);
    byId(group).append(row);
    return row;
  }
  byId("addFeature").onclick = () => addEntry("features").querySelector("input").focus();
  byId("addScenario").onclick = () => addEntry("scenarios").querySelector("input").focus();

  function collect() {
    const f = el.form.elements;
    const product = {};
    for (const key of ["tagline", "category", "summary", "audience", "source"]) {
      const value = f[key].value.trim();
      if (value) product[key] = value;
    }
    const features = [];
    for (const row of byId("features").children) {
      const title = row.querySelector("input").value.trim();
      const desc = row.querySelector("textarea").value.trim();
      if (desc && !title) {
        selectTab(byId("tab-product"));
        row.querySelector("input").focus();
        throw new Error("请为已填写描述的功能补充名称");
      }
      if (title) features.push({ title, desc });
    }
    if (features.length) product.features = features;
    const scenarios = Array.from(byId("scenarios").querySelectorAll("input"), (input) => input.value.trim()).filter(Boolean);
    if (scenarios.length) product.scenarios = scenarios;
    const listShots = f.storeListShots.value
      .split(/[,，\s]+/)
      .filter(Boolean)
      .map(Number);
    if (listShots.some((n) => !Number.isInteger(n) || n <= 0)) {
      selectTab(byId("tab-media"));
      f.storeListShots.closest("details").open = true;
      f.storeListShots.focus();
      throw new Error("价目页截图序号只能填正整数");
    }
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
      inReel: f.inReel.checked,
      video: f.video.value || null,
      storeListShots: listShots,
      product: Object.keys(product).length ? product : null,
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

  async function upload(files, type) {
    if (!files.length || state.uploading) return;
    const target = state.editing;
    const submit = $('[type="submit"]', el.form);
    state.uploading = submit.disabled = true;
    el.formErr.textContent = "";
    el.uploadStatus.hidden = false;
    const show = text => { if (target === state.editing) el.uploadStatus.textContent = text; };
    try {
      await Transfer.single(files, type, state.shots.length + 1, show, url => {
        if (state.editing !== target) return;
        if (type === "shot") state.shots.push(url);
        else if (type === "icon") {
          target.icon = url;
          byId("iconPreview").hidden = false;
          byId("iconPreview").src = url;
        } else {
          el.form.elements.video.value = url;
          syncCinema();
        }
        renderShots();
      });
      show("已完成无损校验与上传，保存作品后生效");
    } catch (err) {
      show(err.message);
    } finally {
      state.uploading = submit.disabled = false;
    }
  }

  /* ---------- 事件 ---------- */

  const moveDialog = byId("moveDialog");
  const position = byId("position");
  let movingId;
  function openMove(id) {
    const a = state.apps.find((item) => item.id === id);
    movingId = id;
    byId("moveName").textContent = a.name + " · " + a.projectId;
    byId("moveHelp").textContent = `当前第 ${a.rank} 名，可移至 1–${state.apps.length} 名，其他作品顺次调整。`;
    byId("moveError").textContent = "";
    position.max = state.apps.length;
    position.value = a.rank;
    moveDialog.showModal();
    position.focus();
    position.select();
  }
  byId("cancelMove").onclick = () => moveDialog.close();
  byId("moveForm").onsubmit = async (event) => {
    event.preventDefault();
    const button = event.submitter;
    button.disabled = true;
    try {
      await api("POST", "/admin/apps/move", { id: movingId, position: position.valueAsNumber });
      await load();
      const i = state.list.findIndex((a) => a.id === movingId);
      if (i >= 0) state.page = Math.floor(i / PAGE_SIZE);
      render();
      moveDialog.close();
      el.rows.querySelector(`tr[data-id="${movingId}"] [data-move]`)?.focus();
      toast("展示顺序已保存");
    } catch (err) {
      byId("moveError").textContent = err.message;
    } finally {
      button.disabled = false;
    }
  };
  byId("clearFilters").onclick = () => {
    for (const field of [el.q, el.fTech, el.fMedia, el.fStatus]) field.value = "";
    applyFilters();
  };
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
    updateSelection();
  });
  el.clearSel.addEventListener("click", () => {
    state.selected.clear();
    updateSelection();
  });
  byId("selectFiltered").onclick = () => {
    for (const a of state.list) state.selected.add(a.id);
    updateSelection();
  };
  el.batch.addEventListener("click", (e) => {
    const b = e.target.closest("[data-batch]");
    if (!b || !state.selected.size) return;
    if (state.selected.size > 1 && !confirm(`确认对已选的 ${state.selected.size} 款作品执行「${b.textContent}」？`)) return;
    setFlags([...state.selected], { [b.dataset.batch]: b.dataset.value === "1" }, true);
  });

  el.rows.addEventListener("click", (e) => {
    const tr = e.target.closest("tr[data-id]");
    if (!tr) return;
    const id = Number(tr.dataset.id);
    if (e.target.closest("[data-move]")) return openMove(id);
    if (e.target.closest("[data-edit]")) return openDrawer(id);
    const reelButton = e.target.closest('button[data-flag="inReel"]');
    if (reelButton) {
      const a = state.apps.find((x) => x.id === id);
      setFlags([id], { inReel: !a.inReel });
    }
  });
  el.rows.addEventListener("change", (e) => {
    const tr = e.target.closest("tr[data-id]");
    if (!tr) return;
    const id = Number(tr.dataset.id);
    if (e.target.matches("[data-check]")) {
      e.target.checked ? state.selected.add(id) : state.selected.delete(id);
      updateSelection();
    } else if (e.target.matches('[data-flag="visible"]')) {
      setFlags([id], { visible: e.target.checked });
    }
  });

  el.form.addEventListener("submit", save);
  el.del.addEventListener("click", remove);
  el.drawer.addEventListener("click", (e) => {
    if (e.target === el.drawer || e.target.closest("[data-close]")) dismiss();
  });
  el.drawer.addEventListener("close", () => { state.editing = null; });

  el.shots.addEventListener("click", (e) => {
    const open = e.target.closest("[data-shot-open]");
    if (open) {
      const title = el.form.elements.name.value.trim() || "新建作品";
      const images = state.shots.map((path) => ({ path, title }));
      window.Admin.openGallery(images, Number(open.dataset.shotOpen), open);
      return;
    }
    const b = e.target.closest("button[data-shot-del]");
    if (!b) return;
    state.shots.splice(Number(b.dataset.i), 1);
    renderShots();
  });
  byId("clearVideo").onclick = () => { el.form.elements.video.value=""; syncCinema(); };
  [
    [byId("iconFile"), "icon"],
    [el.shotFile, "shot"],
    [el.videoFile, "video"],
  ].forEach(([input, type]) =>
    input.addEventListener("change", () => {
      upload([...input.files], type);
      input.value = "";
    })
  );

  /* ---------- 启动 ---------- */

  const params = new URLSearchParams(location.search);
  el.q.value = params.get("q") || "";
  el.fMedia.value = params.get("media") || "";
  el.fTech.value = params.get("tech") || "";
  el.fStatus.value = params.get("status") || "";
  state.page = Math.max(0, (parseInt(params.get("page"), 10) || 1) - 1);
  window.Admin.start(async (me) => {
    state.upload = !!me.upload;
    document.querySelectorAll("[data-upload]").forEach((n) => (n.hidden = !state.upload));
    await load();
  });
})();
