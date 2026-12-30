(() => {
  "use strict";
  const { api, esc, icon } = window.Admin,
    $ = (id) => document.getElementById(id);
  const base = "/admin/batches",
    kinds = { icon: "图标", shot: "商店图", doc: "产品文档", video: "录屏" };
  const types = {
    icon: "PNG · JPG · WebP · AVIF",
    shot: "每款一个截图目录",
    doc: "DOCX · PDF · MD · TXT",
    video: "可选 · MOV / MP4 / WebM",
  };
  const glyph = { icon: "dashboard", shot: "image", doc: "doc", video: "reel" };
  const groups = ["全部", "待处理", "处理中", "可上架", "已完成"];
  const state = { id: "", items: [], files: {}, busy: false };
  let config = {},
    tab = 0,
    sending = false,
    paused = false,
    dialogAction,
    toastTimer,
    refreshId = 0,
    posting = false;
  const excluded = new Set();
  const preferenceKey = () => "appspace:batch:" + state.id;
  function rememberSelection() {
    if (!state.id) return;
    sessionStorage.setItem(preferenceKey(), JSON.stringify({ excluded: [...excluded], early: $("early").checked }));
  }
  function restoreSelection() {
    excluded.clear();
    const saved = sessionStorage.getItem(preferenceKey());
    $("early").checked = true;
    if (!saved) return;
    try {
      const prefs = JSON.parse(saved);
      for (const id of prefs.excluded) excluded.add(id);
      $("early").checked = prefs.early !== false;
    } catch {
      sessionStorage.removeItem(preferenceKey());
    }
  }
  let intakeOpen = false,
    visibleIds = new Set(),
    modified = false,
    nextId = "",
    saving = false;
  const accept = {
    icon: ".png,.jpg,.jpeg,.webp,.avif",
    shot: ".png,.jpg,.jpeg,.webp,.avif",
    video: ".mp4,.mov,.qt,.m4v,.webm",
    doc: ".docx,.txt,.md,.pdf",
  };
  const post = (action, data) => Transfer.request(state.id, action, data);
  const size = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.ceil(n / 1024) + " KB");
  const mediaUrl = (f) => `/api/admin/batches/${state.id}/preview/${f.id}`;
  function toast(text, bad = false) {
    $("toast").textContent = text;
    $("toast").className = "toast is-shown" + (bad ? " is-bad" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ($("toast").className = "toast"), 3200);
  }
  function error(e) {
    if ($("details").open) $("dialogError").textContent = e.message;
    else toast(e.message, true);
  }
  function safe(fn) {
    return (...args) =>
      Promise.resolve()
        .then(() => fn(...args))
        .catch(error);
  }
  function dialog(title, html, action, label = "保存") {
    modified = false;
    nextId = "";
    $("sections").hidden = $("nextIssue").hidden = true;
    $("details").classList.remove("inspector");
    $("dialogTitle").textContent = title;
    $("dialogSub").textContent = "";
    $("inside").innerHTML = html;
    $("dialogError").textContent = "";
    $("confirm").textContent = label;
    $("confirm").hidden = !action;
    $("cancel").textContent = action ? "取消" : "关闭";
    dialogAction = action;
    $("details").showModal();
    $("inside").scrollTop = 0;
  }
  $("inside").addEventListener("input", () => {
    modified = true;
  });
  function dismiss() {
    if (!saving && (!modified || confirm("尚有未保存的修改，确定放弃？"))) $("details").close();
  }
  $("cancel").onclick = $("dismiss").onclick = dismiss;
  $("details").oncancel = (e) => {
    e.preventDefault();
    dismiss();
  };
  $("details").addEventListener("close", () => {
    if (!$("details").open) {
      modified = false;
      $("inside").replaceChildren();
    }
  });
  $("details").onkeydown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && dialogAction) {
      e.preventDefault();
      $("confirm").click();
    }
  };
  function commit(keepGoing = false) {
    return safe(async () => {
      if (saving) return;
      saving = $("confirm").disabled = $("nextIssue").disabled = true;
      $("dialogError").textContent = "";
      const following = keepGoing && nextId;
      try {
        await dialogAction();
        modified = false;
        $("details").close();
        await refresh();
        const next = following && state.items.find((r) => r.id === following && !r.state);
        if (next) openItem(next);
        else if (following) toast("已保存，请继续核对列表");
      } finally {
        saving = $("confirm").disabled = $("nextIssue").disabled = false;
      }
    })();
  }
  $("confirm").onclick = () => commit();
  $("nextIssue").onclick = () => commit(true);
  async function history(prefer) {
    config = await api("GET", base);
    const warnings = [
      !config.kimi && "未配置 Kimi，可手填简介",
      !config.oss && "未配置 OSS，可预检，暂不能上架",
    ].filter(Boolean);
    $("config").hidden = !warnings.length;
    $("config").textContent = warnings.join(" · ");
    $("history").innerHTML =
      config.batches
        .map((b) => `<option value="${b.id}">${esc(b.title)} · 完成 ${b.published}/${b.total}</option>`)
        .join("") || '<option value="">批次记录</option>';
    const id = config.batches.find((b) => b.id === prefer)?.id || config.batches.find((b) => !b.automated)?.id || "";
    if (config.batches.length && !config.batches.some((b) => !b.automated)) {
      $("history").add(new Option("批次记录", ""), 0);
    }
    await switchTo(id);
  }
  async function switchTo(id) {
    state.id = id;
    restoreSelection();
    intakeOpen = false;
    tab = 0;
    $("q").value = "";
    $("history").value = id;
    if (!config.batches.find((b) => b.id === id)?.automated) localStorage.setItem("appspace-batch", id);
    if (location.search) window.history.replaceState(null, "", location.pathname);
    $("warn").hidden = true;
    await refresh();
  }
  async function create(title) {
    const id = (await api("POST", base, { title: title || new Date().toLocaleString("zh-CN") })).id;
    await history(id);
  }
  async function refresh() {
    const id = state.id,
      seq = ++refreshId;
    const data = id ? await api("GET", base + "/" + id) : { id: "", items: [], files: {}, busy: false };
    if (id !== state.id || seq !== refreshId) return;
    Object.assign(state, { automated: false }, data);
    if (id && $("history").selectedOptions[0])
      $("history").selectedOptions[0].textContent =
        state.title +
        " · 完成 " +
        state.items.filter((i) => i.state === "published").length +
        "/" +
        state.items.length;
    render();
  }
  const fileList = (r) => r.files.map((id) => state.files[id]);
  const waiting = (f) => ["waiting", "queued", "working"].includes(f.status);
  function loose() {
    const assigned = new Set(state.items.flatMap((r) => r.files));
    return Object.values(state.files).filter((f) => !assigned.has(f.id));
  }
  function status(r) {
    if (r.state === "published") {
      const f = state.files[r.later];
      const extra = f ? (r.videoError || f.error ? " · 录屏待补" : " · 录屏处理中") : "";
      return { group: r.videoError || f?.error ? 1 : 4, label: (r.target ? "已补充，保留原状态" : "已上架") + extra };
    }
    if (r.state === "queued") return { group: 2, label: "正在上传与发布" };
    if (r.failed) return { group: 1, label: r.failed };
    if (r.issues.length) return { group: 1, label: r.issues.join(" · ") };
    if (fileList(r).some((f) => f.status === "waiting" && f.kind !== "video")) return { group: 2, label: "等待续传" };
    const noEarly = !$("early").checked || r.target;
    if (r.videoStatus === "failed" && noEarly) return { group: 1, label: "录屏处理失败" };
    if (r.pending.length || (noEarly && r.videoStatus && r.videoStatus !== "done"))
      return { group: 2, label: r.pending.join(" · ") || "录屏处理中" };
    return {
      group: 3,
      label: r.target
        ? "仅补缺失项"
        : r.videoStatus === "failed"
          ? "可上架 · 录屏待补"
          : r.videoStatus && r.videoStatus !== "done"
            ? "可先发图文"
            : "可上架",
    };
  }
  const selected = () => state.items.filter((r) => status(r).group === 3 && !excluded.has(r.id));
  const outside = (rows) => rows.filter((r) => !visibleIds.has(r.id)).length;
  function updateAction() {
    const all = selected(),
      n = all.length,
      hidden = outside(all),
      filled = all.filter((r) => r.target).length;
    const visible = [...$("rows").querySelectorAll("input:enabled")];
    $("visibleCheck").parentElement.hidden = !visible.length;
    $("visibleCheck").disabled = !visible.length;
    $("visibleCheck").checked = visible.length > 0 && visible.every((input) => input.checked);
    $("visibleCheck").indeterminate = !$("visibleCheck").checked && visible.some((input) => input.checked);
    $("publish").disabled = state.automated || !n || !config.oss || sending || posting;
    $("history").disabled = $("create").disabled = sending || posting;
    $("remove").disabled = !state.id || sending || state.busy || posting;
    $("retry").disabled = sending || posting;
    $("publish").textContent = posting ? "提交中…" : (filled ? "确认提交 " : "上架 ") + n + " 款";
    $("selection").textContent = !config.oss
      ? "需配置 OSS"
      : sending
        ? "正在接收资料"
        : n
          ? `已选 ${n} 款${hidden ? " · 筛选外 " + hidden + " 款" : ""}${filled ? " · 仅补缺 " + filled + " 款" : ""}`
          : state.items.some((r) => status(r).group === 3)
            ? "请勾选要上架的应用"
            : state.busy
              ? "后台处理中"
              : "请先补齐资料";
    $("selection").classList.toggle("caution", !!hidden);
    $("reset").hidden = !state.items.some((r) => excluded.has(r.id) && status(r).group === 3);
    $("none").hidden = n === 0;
    $("only").hidden = !hidden || !visible.length;
    $("visibleCheck").closest(".summary").hidden = !visible.length && $("reset").hidden && $("none").hidden;
  }
  $("visibleCheck").onchange = (e) => {
    for (const row of state.items)
      if (visibleIds.has(row.id) && status(row).group === 3)
        e.target.checked ? excluded.delete(row.id) : excluded.add(row.id);
    rememberSelection();
    render();
  };
  function intake(hasData) {
    const open = !hasData || intakeOpen;
    $("app").classList.toggle("has-data", hasData);
    $("intakeBody").hidden = !open;
    $("toggleIntake").hidden = !hasData;
    $("toggleIntake").setAttribute("aria-expanded", String(open));
    $("toggleIntake").innerHTML = open ? "收起" : icon("upload") + "追加资料";
    $("intakeTitle").textContent = hasData ? "批次资料" : "导入应用资料";
    $("drop").classList.toggle("compact", !open);
    $("remove").hidden = !state.id;
    $("preview").hidden = !hasData;
    $("app").classList.toggle("automated", !!state.automated);
    $("config").hidden = state.automated || !$("config").textContent;
    if (state.automated) $("intakeTitle").textContent = "Skill 批次 · 只读";
    $("publishBar").hidden = !state.items.some((r) => !r.state || r.state === "queued");
    $("early").parentElement.hidden = !state.items.some(
      (r) => r.videoStatus && r.videoStatus !== "done" && !r.state && !r.target
    );
  }
  $("toggleIntake").onclick = () => {
    intakeOpen = !intakeOpen;
    intake(true);
  };
  function rowHTML({ r, group, label }) {
    const fs = fileList(r),
      img = fs.find((f) => f.kind === "icon" && f.verified);
    const pics = fs.filter((f) => f.kind === "shot").length;
    const video = fs.find((f) => f.kind === "video");
    const hint = fs.some((f) => f.status === "waiting")
      ? "未接收完整，请重选原文件续传"
      : r.product?.tagline ||
        fs
          .find((f) => f.kind === "doc")
          ?.path.split("/")
          .pop() ||
        "未填写简介";
    const missing =
      !state.automated &&
      !r.state &&
      (r.issues.includes("缺图标")
        ? "icon"
        : r.issues.includes("缺截图")
          ? "shot"
          : r.issues.includes("缺简介") && !fs.some((f) => f.kind === "doc")
            ? "doc"
            : null);
    const quick = missing
      ? `<button class="link" data-add="${missing}">补${missing === "icon" ? "图标" : missing === "doc" ? "文档" : "截图"}</button>`
      : "";
    return `<div class="check-row group-${group}" data-row="${r.id}">
      <input aria-label="选择 ${esc(r.name)}" type="checkbox" ${group !== 3 ? "disabled" : excluded.has(r.id) ? "" : "checked"}>
      ${img ? `<img loading="lazy" src="${mediaUrl(img)}" alt="">` : `<span class="noicon">${icon("image")}</span>`}
      <button class="app-info" data-edit="${r.id}" title="${esc(r.folder)}"><b>${esc(r.name)}</b><small>${esc(hint)}</small></button>
      <div class="media-info">${pics} 张截图<small>${!video ? "无录屏" : video.error ? "录屏待补" : video.verified ? "录屏已校验" : "录屏处理中"}</small></div>
      <div class="status ${group === 1 ? "wait" : group === 2 ? "loading" : ""}">${esc(label)}</div>
      <div class="row-tools">${quick}<button class="btn btn--sm" data-edit="${r.id}">${r.state || state.automated ? "详情" : group === 1 ? "处理" : "核对"}</button></div>
    </div>`;
  }
  function render() {
    const files = Object.values(state.files),
      n = state.items.length;
    intake(!!(n || files.length));
    for (const k of Object.keys(kinds)) $("n-" + k).textContent = files.filter((f) => f.kind === k).length + " 份";
    const rows = state.items.map((r) => ({ r, ...status(r) }));
    const q = $("q").value.trim().toLowerCase();
    const tabs = groups
      .map(
        (g, i) =>
          `<button data-tab="${i}" aria-pressed="${i === tab}">${g} <span>${i ? rows.filter((x) => x.group === i).length : n}</span></button>`
      )
      .join("");
    if ($("tabs")._last !== tabs) {
      $("tabs").innerHTML = tabs;
      $("tabs")._last = tabs;
    }
    const visible = rows.filter(
      (x) => (!tab || x.group === tab) && (x.r.name + " " + x.r.folder).toLowerCase().includes(q)
    );
    visibleIds = new Set(visible.map((x) => x.r.id));
    const issues = visible.filter((x) => x.group === 1 && !x.r.state);
    const review = $("reviewNext");
    review.hidden = !issues.length || !$("early").parentElement.hidden;
    review.textContent = `处理待补项（${issues.length}）`;
    review.onclick = () => openItem(issues[0].r);
    const markup = visible
      .sort((a, b) => a.group - b.group)
      .map(rowHTML)
      .join("");
    if (markup !== $("rows")._last) {
      $("rows").innerHTML = markup;
      $("rows")._last = markup;
    }
    for (const box of $("rows").querySelectorAll("input:enabled"))
      box.checked = !excluded.has(box.closest("[data-row]").dataset.row);
    $("count").textContent = n ? "共 " + n + " 款" : "";
    $("empty").hidden = visible.length > 0;
    $("empty").innerHTML = n
      ? '当前筛选没有应用 <button class="link" id="showAll">查看全部</button>'
      : "<strong>还没有应用</strong><p>导入后，资料不完整的应用会优先显示在这里。</p>";
    if ($("showAll"))
      $("showAll").onclick = () => {
        tab = 0;
        $("q").value = "";
        render();
      };
    const extras = loose();
    $("unbound").hidden = !extras.length;
    $("unboundLabel").textContent = `${extras.length} 份未归属文件 · 在应用的「核对」中选择关联`;
    $("unboundFiles").textContent = extras.map((f) => f.path).join("\n");
    const media = files.filter((f) => f.verified);
    const saved = media.reduce((n, f) => n + f.size - f.bytes, 0);
    const left = files.filter(waiting).length;
    const todo = files.filter((f) => f.status === "waiting").length;
    $("activity").textContent = files.length
      ? `已处理 ${files.length - left}/${files.length} 份 · 无损节省 ${size(saved)}${todo ? " · 待接收 " + todo + " 份，重选原文件可续传" : ""}`
      : "";
    $("retry").hidden =
      !files.some((f) => f.status === "failed") && !state.items.some((r) => r.failed || r.videoError);
    $("defaults").disabled = !n;
    $("export").disabled = !n;
    $("aliases").disabled = n < 2;
    updateAction();
  }
  $("rows").onchange = (e) => {
    const id = e.target.closest("[data-row]").dataset.row;
    if (e.target.checked) excluded.delete(id);
    else excluded.add(id);
    rememberSelection();
    updateAction();
  };
  $("tabs").onclick = (e) => {
    const button = e.target.closest("[data-tab]");
    if (button) {
      tab = Number(button.dataset.tab);
      render();
      $("tabs").children[tab].focus({ preventScroll: true });
    }
  };
  $("q").oninput = render;
  $("early").onchange = () => {
    rememberSelection();
    render();
  };
  $("none").onclick = () => {
    state.items.forEach((r) => excluded.add(r.id));
    rememberSelection();
    render();
  };
  $("only").onclick = () => {
    state.items.forEach((r) => excluded.add(r.id));
    $("rows")
      .querySelectorAll("input:enabled")
      .forEach((input) => excluded.delete(input.closest("[data-row]").dataset.row));
    rememberSelection();
    render();
  };
  $("reset").onclick = () => {
    excluded.clear();
    rememberSelection();
    render();
  };
  $("history").onchange = safe(() => switchTo($("history").value));
  $("create").onclick = () =>
    dialog(
      "新建批次",
      `<label>批次名称<input id="newName" value="${new Date().toLocaleString("zh-CN")}"></label>`,
      () => create($("newName").value),
      "创建"
    );
  $("add").onclick = () =>
    dialog("添加应用", '<label>名称<input id="newApp" maxlength="200" placeholder="应用名"></label>', async () => {
      if (!state.id) await create();
      await post("edit", { create: true, name: $("newApp").value });
    });
  $("remove").onclick = safe(async () => {
    if (!confirm("清理本批次和临时资料？已发布的作品不受影响。")) return;
    await api("DELETE", base + "/" + state.id);
    sessionStorage.removeItem(preferenceKey());
    await history();
  });
  $("publish").onclick = safe(async () => {
    const rows = selected().map(({ id, revision }) => ({ id, revision }));
    if (!rows.length) return;
    if (
      outside(rows) &&
      !confirm("其中有 " + outside(rows) + " 款不在当前筛选范围内。确认提交已勾选的全部 " + rows.length + " 款？")
    )
      return;
    posting = true;
    updateAction();
    try {
      const result = await post("publish", { rows, early: $("early").checked });
      toast("已提交 " + result.queued + " 款" + (rows.length !== result.queued ? "，其他作品请重新核对" : ""));
      await refresh();
    } finally {
      posting = false;
      updateAction();
    }
  });
  $("retry").onclick = safe(async () => {
    const failed = state.items.filter((r) => r.failed).map(({ id, revision }) => ({ id, revision }));
    if (failed.length && !confirm("重试将再次提交本批全部 " + failed.length + " 款发布失败的应用，确认继续？"))
      return;
    const ids = Object.values(state.files)
      .filter((f) => f.status === "failed")
      .map((f) => f.id);
    const rows = state.items.filter((r) => r.videoError).map((r) => r.id);
    await post("retry", { ids, rows });
    if (failed.length) await post("publish", { rows: failed, early: $("early").checked });
    await refresh();
    toast("已重试失败项");
  });
  $("export").onclick = () => {
    const lines = state.items
      .filter((r) => status(r).group === 1 || r.videoError || r.later)
      .map((r) =>
        [
          r.name,
          r.folder,
          status(r).label,
          r.videoError,
          ...fileList(r)
            .filter((f) => f.error)
            .map((f) => f.path + " " + f.error),
        ]
          .filter(Boolean)
          .join("\t")
      );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" }));
    a.download = "待补资料.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };

  const techSelect = (val) =>
    `<select id="tech">${["", "Flutter", "Swift", "OC", "RN", "Other"].map((t) => `<option value="${t}" ${t === val ? "selected" : ""}>${t || "未指定"}</option>`).join("")}</select>`;
  $("defaults").onclick = () =>
    dialog(
      "批量填充空白字段",
      `<p>仅填充本批未提交应用的空白字段，保留已有内容。</p>
    <div class="fields"><label>技术栈${techSelect("")}</label><label>分组<input id="grp" maxlength="100"></label></div>`,
      () =>
        post("defaults", {
          ids: state.items.filter((r) => !r.state).map((r) => r.id),
          tech: $("tech").value,
          group: $("grp").value,
        })
    );
  $("aliases").onclick = () => {
    const options = state.items
      .filter((r) => !r.state)
      .map((r) => `<option value="${r.id}">${esc(r.name)} · ${r.files.length} 份</option>`)
      .join("");
    let preview;
    dialog(
      "合并同一应用的资料",
      `<p>去掉统一前后缀后匹配已有草稿，或直接指定两款。仅移动文件，保留目标草稿的资料。</p>
      <div class="fields"><label>去掉前缀<input id="prefix" placeholder="例如 iOS_"></label><label>去掉后缀<input id="suffix" placeholder="例如 -新版"></label>
      <label>手动指定来源<select id="from"><option value="">按命名规则匹配</option>${options}</select></label>
      <label>并入目标<select id="to"><option value="">请选择</option>${options}</select></label></div>
      <button id="seeMatches" class="link">预览匹配结果</button><pre id="pairs">确认后将移除来源草稿。请先核对下方结果。</pre>`,
      async () => {
        if (!preview?.matches.length) throw Error("请先预览匹配结果");
        await post("aliases", { ...preview.params, expected: preview.matches, apply: true });
      },
      "确认合并"
    );
    $("inside").oninput = () => {
      preview = null;
      $("pairs").textContent = "请重新预览";
    };
    $("seeMatches").onclick = safe(async () => {
      const params = Object.fromEntries(["prefix", "suffix", "from", "to"].map((k) => [k, $(k).value]));
      const { matches } = await post("aliases", params);
      preview = { params, matches };
      $("pairs").textContent = matches.map((m) => m.a + "  →  " + m.b).join("\n") || "未找到唯一对应的应用";
    });
    $("details").addEventListener(
      "close",
      () => {
        $("inside").oninput = null;
      },
      { once: true }
    );
  };
  $("guide").onclick = () =>
    dialog(
      "资料怎么放",
      `<p>文档、图标、截图目录和录屏使用相同的应用名。截图按序号或时间戳自动排序。</p>
    <pre>本周新应用/
  商店图/拾页/01.png、02.png
  商店图/花笺/01.png、02.png
  图标/拾页.png、花笺.png
  产品文档/拾页.docx、花笺.md
  录屏/拾页.mov</pre>
    <p>文档每款一份，支持有文字层的 PDF。图标、至少一张有效截图和一句话介绍必填。录屏可选。申报文件大小上限为图片 40 MB、文档 12 MB、录屏 2 GB。</p>
    <p>无损处理未减小的文件不会上传。重新选择原目录可续传，若要替换素材，在应用中取消原文件后补传。</p>`
    );
  $("manifest").onclick = () => {
    dialog(
      "导入可选清单",
      `<p>选择后台导出的 JSON，或从表格按以下列顺序粘贴。只有名称必填。</p><input type="file" id="jsonFile" accept=".json,.txt,.tsv">
      <label>名称、项目目录、技术栈、Bundle ID、分组<textarea id="pasted" placeholder="每行一款，用制表符分列"></textarea></label>`,
      async () => {
        const txt = $("pasted").value.trim();
        let records;
        if (/^[\[{]/.test(txt)) {
          const data = JSON.parse(txt);
          records = data.items || data;
        } else
          records = txt
            .split(/\r?\n/)
            .map((line) => {
              const [name, folder, tech, bundleId, group] = line.split("\t");
              return { name, folder, tech, bundleId, group };
            })
            .filter((r) => r.name && !/^(name|名称|应用名)$/i.test(r.name));
        if (!records.length) throw Error("没有可导入的应用");
        if (!state.id) await create();
        await post("files", { records });
      },
      "导入"
    );
    $("jsonFile").onchange = safe(async () => {
      const f = $("jsonFile").files[0];
      if (f) $("pasted").value = await f.text();
    });
  };

  async function transfer(entries, to) {
    if (state.automated) return toast("请新建批次，或通过原 Skill 清单继续", true);
    if (sending || posting) return toast("当前操作完成后可继续追加", true);
    if (!entries.length) return;
    sending = true;
    updateAction();
    paused = false;
    $("pause").textContent = "暂停";
    $("sending").hidden = false;
    $("warn").hidden = true;
    $("progress").value = 0;
    $("sendText").textContent = "正在识别目录…";
    for (const k of ["history", "create", "manifest", "add"]) $(k).disabled = true;
    try {
      if (!state.id) await create();
      const { errors } = await Transfer.sendFiles(
        state.id,
        entries,
        (p, name) => {
          $("sendText").textContent = `传入临时区 ${p}% · ${name}`;
          $("progress").value = p;
        },
        () => paused,
        to
      );
      if (errors.length) {
        $("warn").hidden = false;
        $("warn").textContent = `${errors.length} 份文件未接收，修正后可再次导入\n` + errors.slice(0, 8).join("\n");
      } else toast("资料已接收，后台正在处理");
      if (!to) {
        intakeOpen = false;
        tab = 0;
        $("q").value = "";
      }
      await refresh();
    } finally {
      sending = false;
      $("sending").hidden = true;
      for (const k of ["history", "create", "manifest", "add"]) $(k).disabled = false;
      render();
    }
  }
  $("pause").onclick = () => {
    paused = !paused;
    $("pause").textContent = paused ? "继续" : "暂停";
  };
  window.addEventListener("beforeunload", (e) => {
    if (sending || (modified && $("details").open)) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
  function choose(kind = "auto", folder = false, to) {
    if (sending) return toast("请等待当前资料接收完成");
    const input = $(folder ? "folder" : "files");
    input.value = "";
    input.accept = accept[kind] || "";
    input.onchange = safe(() =>
      transfer(
        [...input.files].map((file) => ({ file, path: file.webkitRelativePath || file.name, kind })),
        to
      )
    );
    input.click();
  }

  $("slots").innerHTML = Object.entries(kinds)
    .map(
      ([k, v]) => `<div class="slot" data-kind="${k}">
    <div class="slot-head">${icon(glyph[k])} ${v}<span id="n-${k}">0 份</span></div><small>${types[k]}</small>
    <button class="link" data-files>选文件</button><button class="link" data-dir>选文件夹</button></div>`
    )
    .join("");
  $("pickFolder").onclick = () => choose("auto", true);
  $("slots").onclick = (e) => {
    if (e.target.matches("button")) choose(e.target.closest(".slot").dataset.kind, e.target.hasAttribute("data-dir"));
  };
  async function walk(entry, out, kind) {
    if (entry.isFile) {
      const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
      out.push({ file, path: entry.fullPath.replace(/^\//, ""), kind });
      return;
    }
    const reader = entry.createReader();
    for (;;) {
      const children = await new Promise((ok, no) => reader.readEntries(ok, no));
      if (!children.length) break;
      for (const child of children) await walk(child, out, kind);
    }
  }
  function clearHover() {
    document.querySelectorAll(".over").forEach((n) => n.classList.remove("over"));
  }
  $("drop").ondragover = (e) => {
    e.preventDefault();
    clearHover();
    (e.target.closest(".slot") || $("drop")).classList.add("over");
  };
  $("drop").ondragleave = clearHover;
  $("drop").ondrop = (e) => {
    e.preventDefault();
    clearHover();
    const kind = e.target.closest(".slot")?.dataset.kind || "auto";
    const entries = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
    const files = [...e.dataTransfer.files];
    safe(async () => {
      const all = [];
      for (const entry of entries) await walk(entry, all, kind);
      await transfer(entries.length ? all : files.map((file) => ({ file, path: file.name, kind })));
    })();
  };

  function feature({ title = "", desc = "" } = {}) {
    return `<div class="feature">
      <input aria-label="功能名称" placeholder="功能名称" value="${esc(title)}">
      <textarea rows="2" aria-label="功能描述" placeholder="功能描述">${esc(desc)}</textarea>
      <button class="link" data-remove-feature aria-label="移除功能">${icon("close")}</button></div>`;
  }
  function previewFile(f) {
    if (!f.verified) return "";
    const url = mediaUrl(f);
    return f.kind === "video"
      ? `<video src="${url}" controls preload="metadata"></video>`
      : `<button class="asset-open" data-preview="${f.id}" aria-label="放大查看 ${esc(f.path)}"><img src="${url}" alt="预览"></button>`;
  }
  function asset(f, locked, shots) {
    const stateText =
      f.error ||
      (f.verified
        ? size(f.size) + " → " + size(f.bytes) + " · " + f.method + (f.url ? " · 已上传" : "")
        : f.status === "done"
          ? "已整理"
          : f.status === "waiting"
            ? "待接收，请重新选择文件"
            : "正在处理");
    const index = shots.indexOf(f.id);
    const order =
      index < 0 || shots.length <= 1
        ? ""
        : `<button class="link" data-step="-1" ${!index ? "disabled" : ""} aria-label="截图前移">↑</button>
      <button class="link" data-step="1" ${index === shots.length - 1 ? "disabled" : ""} aria-label="截图后移">↓</button>`;
    return `<div class="asset" data-file="${f.id}">${previewFile(f)}
      <div class="desc">${kinds[f.kind]}${index < 0 ? "" : " " + (index + 1)} · ${esc(f.path)}<small class="${f.error ? "danger" : "muted"}">${esc(stateText)}</small></div>
      ${locked ? "" : `<div class="asset-tools">${order}<button class="link" data-del>移除</button></div>`}
    </div>`;
  }
  function openItem(r) {
    const p = r.product || {},
      fs = fileList(r),
      doc = fs.find((f) => f.kind === "doc");
    const other = loose(),
      match = r.match;
    const locked = !!r.state || state.automated;
    const field = (key, label, val) =>
      `<label>${label}<input id="ed-${key}" value="${esc(val || "")}" maxlength="200"></label>`;
    const fileIds = [...r.files];
    const matchBox = match
      ? `<div class="notice">库中已有 ${esc(match.name)} · ${esc(match.projectId)}
      <label class="inline"><input type="checkbox" id="fill" ${r.target ? "checked" : ""}>仅补缺失项，保持原上下架状态</label>缺少 ${esc(match.missing.join("、") || "无")}</div>`
      : "";
    let copyEdited = false,
      copyReviewed = false;
    const html = `<section id="identity" hidden>${matchBox}
      ${
        !locked
          ? `<div class="fields">
      ${field("name", "应用名", r.name)}${field("folder", "项目目录", r.folder)}
      <label>技术栈${techSelect(r.tech)}</label>${field("group", "分组", r.group)}
      ${field("bundleId", "Bundle ID", r.bundleId)}${r.projectId ? field("projectId", "清单项目 ID", r.projectId) : ""}</div>`
          : `<p>项目目录　${esc(r.folder)}</p>`
      }
      ${locked ? "" : '<button class="link danger" id="discard">从批次移除应用</button>'}</section>
      <section id="media" hidden>
      ${
        !locked
          ? `<div class="inline">${Object.entries(kinds)
              .map(([k, v]) => `<button class="btn btn--sm" data-append="${k}">＋ ${v}</button>`)
              .join("")}</div>
        ${other.length ? `<label>关联未归属的文件<select id="bind"><option value="">请选择文件</option>${other.map((f) => `<option value="${f.id}">${esc(f.path)}</option>`).join("")}</select></label>` : ""}
        <div id="assets"></div>${field("list", "价目页截图序号（逗号分隔）", (r.storeListShots || []).join(","))}`
          : '<div id="assets"></div>'
      }
      ${r.videoError ? `<p class="err">${esc(r.videoError)}</p>` : ""}
      ${!state.automated && r.later && (r.videoError || state.files[r.later]?.error) ? '<label>更换待补录屏（选择后自动校验并上传）<input type="file" id="lateFile" accept=".mov,.mp4,.webm,.qt"><span id="lateProgress"></span></label>' : ""}
      </section><section id="copy" hidden>
      ${doc ? '<details><summary>查看文档正文</summary><p id="sourceText">读取中…</p></details>' : ""}
      ${
        !locked
          ? `${r.issues.includes("核对 AI 简介") ? `<p class="notice">${esc(r.review)}。请核对文案，确认无误后保存。</p>` : ""}
      ${doc?.error ? `<p class="notice">${esc(doc.error)}。可以直接填写简介，或重新整理文档。</p>` : ""}
      ${
        r.generated
          ? `<details><summary>对照 AI 提取结果</summary><p>${esc(r.generated.tagline)}\n${esc(r.generated.summary)}</p>
        <button type="button" class="link" id="adopt">将 AI 结果填入下方表单</button></details>`
          : ""
      }
      <div class="fields"><label class="wide">一句话介绍 · 必填<input placeholder="用一句话说明应用能帮用户做什么" id="tagline" maxlength="120" value="${esc(p.tagline || "")}"></label>
      <label class="wide">产品概述<textarea rows="3" id="summary">${esc(p.summary || "")}</textarea></label>
      ${field("category", "品类", p.category)}${field("audience", "目标用户", p.audience)}
      <div class="wide"><div class="features-head">核心功能<button id="addFeature" class="link">＋ 添加功能</button></div>
      <div id="features">${(p.features || []).map(feature).join("")}</div></div>
      <label class="wide">场景（每行一条）<textarea id="scenarios">${esc((p.scenarios || []).join("\n"))}</textarea></label></div>
      <div class="inline">${doc ? '<button class="link" id="again">重新整理文档</button>' : ""}</div>`
          : `<strong>${esc(p.tagline)}</strong><p>${esc(p.summary)}</p>`
      }</section>`;
    const val = (k) => $(k).value.trim();
    const save = async () => {
      const payload = {
        id: r.id,
        revision: r.revision,
        name: val("ed-name"),
        folder: val("ed-folder"),
        group: val("ed-group"),
        bundleId: val("ed-bundleId"),
        tech: val("tech"),
        projectId: $("ed-projectId")?.value.trim() || "",
        files: fileIds,
        list: val("ed-list")
          .split(/[,，\s]+/)
          .filter(Boolean)
          .map(Number),
        fill: !!$("fill")?.checked,
        matchId: match?.projectId,
        matchRevision: match?.updatedAt,
      };
      if (copyEdited || (copyReviewed && r.issues.includes("核对 AI 简介") && val("tagline"))) {
        const features = Array.from($("features").children, (el) => ({
          title: el.querySelector("input").value.trim(),
          desc: el.querySelector("textarea").value.trim(),
        }));
        const invalid = features.findIndex((f) => f.desc && !f.title);
        if (invalid !== -1) {
          panel("copy");
          $("features").children[invalid].querySelector("input").focus();
          throw Error("请补充功能名称");
        }
        payload.product = {
          tagline: val("tagline"),
          summary: val("summary"),
          category: val("ed-category"),
          audience: val("ed-audience"),
          source: "doc",
          features: features.filter((f) => f.title),
          scenarios: val("scenarios")
            .split("\n")
            .filter(Boolean)
            .map((s) => s.trim()),
        };
      }
      await post("edit", payload);
    };
    dialog(r.name, html, locked ? null : save, "保存");
    $("details").classList.add("inspector");
    const current = status(r);
    $("dialogSub").textContent = current.label;
    $("dialogSub").className = "status group-" + current.group;
    $("sections").hidden = false;
    const sections = { copy: "产品资料", media: `文件与截图 · ${fs.length}`, identity: "基本信息" };
    $("sections").innerHTML = Object.entries(sections)
      .map(([key, label]) => `<button data-panel="${key}">${label}</button>`)
      .join("");
    function panel(key) {
      if (key === "copy") copyReviewed = true;
      for (const btn of $("sections").children) {
        const id = btn.dataset.panel;
        $(id).hidden = id !== key;
        btn.setAttribute("aria-pressed", String(id === key));
      }
      $("inside").scrollTop = 0;
    }
    $("sections").onclick = (e) => {
      if (e.target.dataset.panel) panel(e.target.dataset.panel);
    };
    panel(
      match || /标识|重复|项目 ID|目录/.test(current.label)
        ? "identity"
        : /截图|图标|图片|录屏待补|录屏处理失败|多份/.test(current.label)
          ? "media"
          : "copy"
    );
    if (!locked) {
      const candidates = state.items.filter(
        (item) => visibleIds.has(item.id) && !item.state && status(item).group === current.group
      );
      $("copy").oninput = () => {
        copyEdited = true;
      };
      $("addFeature").onclick = () => {
        $("features").insertAdjacentHTML("beforeend", feature());
        $("features").lastElementChild.querySelector("input").focus();
      };
      $("features").onclick = (e) => {
        const remove = e.target.closest("[data-remove-feature]");
        if (!remove) return;
        modified = copyEdited = true;
        remove.parentElement.remove();
      };
      if (r.issues.includes("缺简介") && !$("copy").hidden && matchMedia("(pointer: fine)").matches)
        $("tagline").focus({ preventScroll: true });
      const following = candidates[candidates.indexOf(r) + 1];
      if (following) {
        nextId = following.id;
        $("nextIssue").hidden = false;
        $("nextIssue").textContent = "保存并下一款";
        $("nextIssue").title = following.name;
      }
    }
    if (doc) {
      const text = $("sourceText");
      text.parentElement.ontoggle = async () => {
        if (!text.parentElement.open || text.dataset.loaded) return;
        try {
          const v = await api("GET", base + "/" + state.id + "/text/" + doc.id);
          text.textContent = v.text || "暂无正文";
          text.dataset.loaded = "true";
        } catch (e) {
          text.textContent = e.message;
        }
      };
    }
    const shotIds = () => fileIds.filter((id) => state.files[id].kind === "shot");
    const draw = () => {
      const shots = shotIds();
      $("assets").innerHTML =
        fileIds.map((id) => asset(state.files[id], locked, shots)).join("") || '<p class="muted">待补充资料</p>';
      $("sections").querySelector("[data-panel=media]").textContent = "文件与截图 · " + fileIds.length;
    };
    draw();
    $("assets").onclick = (e) => {
      const file = e.target.closest("[data-file]");
      const button = e.target.closest("button");
      if (!file || !button) return;
      const id = file.dataset.file;
      const f = state.files[id];
      if (button.hasAttribute("data-preview")) {
        const ids = fileIds.filter((key) => state.files[key].kind === f.kind && state.files[key].verified);
        const images = ids.map((key) => ({
          path: mediaUrl(state.files[key]),
          title: r.name,
          filename: state.files[key].path.split("/").pop(),
        }));
        window.Admin.openGallery(images, ids.indexOf(id), button);
        return;
      }
      if (locked) return;
      const i = fileIds.indexOf(id);
      if (button.hasAttribute("data-del")) fileIds.splice(i, 1);
      else {
        const shots = shotIds();
        const to = fileIds.indexOf(shots[shots.indexOf(id) + Number(button.dataset.step)]);
        if (to < 0) return;
        [fileIds[to], fileIds[i]] = [fileIds[i], fileIds[to]];
      }
      modified = true;
      draw();
    };
    if ($("lateFile"))
      $("lateFile").onchange = safe(async (e) => {
        const f = e.target.files[0];
        if (!f) return;
        const batchId = state.id;
        let url;
        e.target.disabled = true;
        try {
          await Transfer.single(
            [f],
            "video",
            1,
            (msg) => {
              if ($("lateProgress")) $("lateProgress").textContent = msg;
            },
            (v) => {
              url = v;
            }
          );
          await Transfer.request(batchId, "attach", { id: r.id, url });
          $("details").close();
          await refresh();
          toast("录屏已补充");
        } finally {
          e.target.disabled = false;
        }
      });
    if (locked) return;
    if ($("adopt"))
      $("adopt").onclick = () => {
        modified = copyEdited = true;
        const p = r.generated;
        $("tagline").value = p.tagline;
        $("summary").value = p.summary;
        $("ed-category").value = p.category;
        $("ed-audience").value = p.audience;
        $("features").innerHTML = p.features.map(feature).join("");
        $("scenarios").value = p.scenarios.join("\n");
      };
    if ($("bind"))
      $("bind").onchange = (e) => {
        if (e.target.value && !fileIds.includes(e.target.value)) fileIds.push(e.target.value);
        draw();
        e.target.value = "";
      };
    for (const btn of document.querySelectorAll("[data-append]"))
      btn.onclick = () => {
        if (sending) return error(Error("请等待本次接收完成"));
        const input = $("files");
        input.accept = accept[btn.dataset.append];
        input.value = "";
        input.onchange = safe(async () => {
          const entries = [...input.files].map((file) => ({ file, path: file.name, kind: btn.dataset.append }));
          if (!entries.length || !$("details").open) return;
          if (modified) await save();
          $("details").close();
          await transfer(entries, r.id);
        });
        input.click();
      };
    $("discard").onclick = safe(async () => {
      if (!confirm("移除这款草稿？其文件会回到未归属列表。")) return;
      await post("edit", { id: r.id, revision: r.revision, discard: true });
      $("details").close();
      await refresh();
    });
    if ($("again"))
      $("again").onclick = safe(async () => {
        if (modified && !confirm("放弃未保存的修改并重新整理文档？")) return;
        await post("retry", { ids: [doc.id], rows: [] });
        $("details").close();
        await refresh();
      });
  }
  $("rows").onclick = (e) => {
    const id = e.target.closest("[data-row]")?.dataset.row;
    if (e.target.dataset.add) choose(e.target.dataset.add, false, id);
    else if (id && !e.target.matches("input")) openItem(state.items.find((r) => r.id === id));
  };
  window.Admin.start(async () => {
    await history(new URLSearchParams(location.search).get("batch") || localStorage.getItem("appspace-batch"));
  });
  setInterval(() => {
    const receiving = state.automated && Object.values(state.files).some((f) => f.status === "waiting");
    if ((state.busy || sending || receiving) && !$("details").open && !$("app").hidden) refresh().catch(error);
  }, 1400);
})();
