(() => {
  "use strict";
  const { api, esc, imagePath, start } = window.Admin;
  const byId = (id) => document.getElementById(id);
  const endpoint = "/admin/spotlight";
  let state;
  let apps = new Map();
  let draft = [];
  let shown = 30;
  let busy = false;
  let conflict = false;
  const dirty = () => state && (draft.length !== state.selected.length || draft.some((id, i) => id !== state.selected[i]));

  function message(value, error = false) {
    byId("feedback").textContent = value;
    byId("feedback").classList.toggle("error", error);
  }
  function accept(data) {
    state = data;
    apps = new Map(data.candidates.map((app) => [app.projectId, app]));
    draft = data.selected.slice();
    conflict = false;
  }
  function describe(app, detail) {
    return `<span class="thumb"><b>${esc(app.name.slice(0, 1))}</b>${app.icon ? `<img alt="" src="${esc(imagePath(app.icon))}" loading="lazy">` : ""}</span>
      <span class="preview-name"><strong>${esc(app.name)}</strong><small>${esc(detail)}</small></span>`;
  }
  function action(op, app, text, disabled = false, label = text) {
    return `<button type="button" class="btn btn--sm ${op === "add" ? "pin" : ""}" data-op="${op}" data-id="${esc(app.projectId)}"
      aria-label="${esc(label + " " + app.name)}" ${disabled || busy || conflict ? "disabled" : ""}>${text}</button>`;
  }
  function renderCandidates() {
    const query = byId("search").value.trim().toLowerCase();
    const matches = state.candidates.filter((a) => [a.name, a.projectId, a.folder].some((s) => s.toLowerCase().includes(query)));
    byId("results").innerHTML = matches.slice(0, shown).map((a) => {
      const fixed = draft.includes(a.projectId);
      return `<div class="spot-row">${describe(a, a.tech + " · " + a.projectId)}
        ${action("add", a, fixed ? "已手选" : "加入", fixed || draft.length >= state.limit)}</div>`;
    }).join("") || '<p class="empty">没有符合条件的作品</p>';
    byId("available").textContent = matches.length + " 款";
    byId("more").hidden = matches.length <= shown;
  }
  function render() {
    const auto = state.automatic.filter((id) => !draft.includes(id)).slice(0, state.limit - draft.length);
    byId("counts").textContent = `手选 ${draft.length} / ${state.limit} · 今日自动补齐 ${auto.length} 款`;
    byId("lineup").innerHTML = [...draft, ...auto].map((id, i) => {
      const app = apps.get(id);
      const fixed = i < draft.length;
      const controls = fixed
        ? action("up", app, "↑", i === 0, "上移") + action("down", app, "↓", i === draft.length - 1, "下移") + action("remove", app, "取消固定")
        : action("add", app, "固定");
      return `<li class="spot-row"><span class="rank ${fixed ? "manual" : ""}">${String(i + 1).padStart(2, "0")}</span>
        ${describe(app, (fixed ? "手选" : "自动补齐") + " · " + app.tech)}<span class="controls">${controls}</span></li>`;
    }).join("") || '<li class="empty">暂无符合展示条件的作品</li>';
    renderCandidates();
    byId("app").classList.toggle("changed", !!dirty());
    byId("save").disabled = busy || conflict || !dirty();
    byId("revert").disabled = busy || conflict || !dirty();
    byId("reload").hidden = !conflict;
    byId("reload").disabled = busy;
  }
  byId("app").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-op]");
    if (!button || button.disabled || busy || conflict) return;
    const { id, op } = button.dataset;
    const from = draft.indexOf(id);
    if (op === "add") {
      if (from >= 0 || draft.length >= state.limit) return;
      draft.push(id);
    } else {
      if (from < 0) return;
      draft.splice(from, 1);
      if (op !== "remove") draft.splice(from + (op === "up" ? -1 : 1), 0, id);
    }
    message(dirty() ? "已调整精选顺序，保存后生效" : "");
    render();
    const row = byId("lineup").querySelector(`[data-id="${id}"][data-op="${op}"]:enabled`) ||
      byId("lineup").querySelector(`[data-id="${id}"]:enabled`);
    (row || byId("search")).focus({ preventScroll: true });
  });
  byId("search").oninput = () => {
    shown = 30;
    byId("results").scrollTop = 0;
    renderCandidates();
  };
  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !byId("save").disabled) {
      event.preventDefault();
      byId("save").click();
    }
  });
  byId("more").onclick = () => { shown += 30; renderCandidates(); };
  byId("revert").onclick = () => {
    draft = state.selected.slice();
    message("已撤销未保存的修改");
    render();
  };
  byId("save").onclick = async () => {
    busy = true;
    render();
    try {
      accept(await api("PUT", endpoint, { selected: draft, previous: state.selected }));
      message("精选已保存");
    } catch (err) {
      conflict = err.status === 409;
      message(err.message, true);
    } finally {
      busy = false;
      render();
    }
  };
  async function load() {
    const data = await api("GET", endpoint);
    accept(data);
    message("");
    render();
  }
  byId("reload").onclick = async () => {
    busy = true;
    render();
    try { await load(); } catch (err) { message(err.message, true); }
    finally { busy = false; render(); }
  };
  window.addEventListener("beforeunload", (event) => {
    if (dirty()) { event.preventDefault(); event.returnValue = ""; }
  });
  start(load);
})();
