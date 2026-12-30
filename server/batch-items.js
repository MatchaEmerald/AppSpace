const { randomUUID } = require("node:crypto");
const db = require("./db");
const icons = require("./icons");
const products = require("./products");
const { InputError } = db;
const normalize = (s) => s.trim().normalize("NFKC").toLowerCase();
const techs = ["Swift", "Flutter", "RN", "OC", "Other"];
const techFor = (s) => techs.find((t) => t.toLowerCase() === normalize(s)) || "";
const sortPaths = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
const images = new Set(["png", "webp", "jpg", "jpeg", "avif"]);
const docs = new Set(["txt", "md", "docx", "pdf"]);
const movies = new Set(["mov", "mp4", "webm", "qt", "m4v"]);
const isIcons = (s) => /图标|^(app[-_ ]?)?icons?(-web)?$/i.test(s);
const isShots = (s) => /商店图|截图|^((store-)?screenshots?|shots?)(-web)?$/i.test(s);

function describe(raw) {
  const path = String(raw.path || "")
    .replace(/\\/g, "/")
    .trim();
  const parts = path.split("/");
  const leaf = parts.pop();
  if (
    !leaf ||
    leaf.startsWith(".") ||
    leaf.startsWith("~$") ||
    path.length > 700 ||
    parts.some((s) => !s || s === ".." || s === "." || s === "__MACOSX")
  )
    return null;
  const suffix = leaf.lastIndexOf(".");
  const format = leaf.slice(suffix + 1).toLowerCase();
  const base = leaf.slice(0, suffix).trim();
  let kind = raw.kind;
  if (!kind || kind === "auto") {
    if (docs.has(format)) kind = "doc";
    else if (movies.has(format)) kind = "video";
    else if (images.has(format))
      kind =
        parts.some(isIcons) ||
        isIcons(base) ||
        /[-_ ](icon|图标)$/i.test(base) ||
        (!parts.some(isShots) && parts.length <= 1 && !/\d+$/.test(base))
          ? "icon"
          : "shot";
  }
  if (
    !(kind === "doc" ? docs : kind === "video" ? movies : ["shot", "icon"].includes(kind) ? images : new Set()).has(
      format
    )
  )
    return null;
  const max = (kind === "video" ? 2048 : kind === "doc" ? 12 : 40) * 1024 * 1024;
  const size = raw.size;
  if (!Number.isSafeInteger(size) || size <= 0 || size > max) return null;
  let name = base,
    uncertain = false;
  if (kind === "shot") {
    const root = parts.findLastIndex(isShots);
    const parent = root >= 0 ? parts[root + 1] : parts.at(-1);
    if (parent && !techFor(parent)) name = parent;
    else {
      name = base.replace(/(?:[-_ ]+(?:shot|截图)?)?\d+$/i, "").trim();
      if (!name || name === base || /Simulator Screenshot/i.test(base)) uncertain = true;
    }
  } else if (isIcons(base) || /^(?:产品文档|介绍|README|demo|录屏)$/i.test(base)) {
    name = parts.at(-1) || base;
    uncertain = !parts.length || isIcons(name);
  } else {
    const trim = {
      doc: /[-_ ]+(产品文档|产品介绍|需求文档|prd)$/i,
      icon: /[-_ ]+(icon|图标)$/i,
      video: /[-_ ]+(demo|录屏|演示)$/i,
    };
    name = base.replace(trim[kind], "").trim();
  }
  const suffixTech = name.match(/[-_](Swift|OC|RN|Flutter|Other)$/i);
  const tech = techFor(suffixTech?.[1] || "") || parts.map(techFor).find(Boolean) || "";
  const folder = suffixTech && /^[\w.-]+$/.test(name) ? name : "";
  if (suffixTech) name = name.slice(0, -suffixTech[0].length);
  if (!name || name.length > 200 || /Simulator Screen Recording/i.test(name)) uncertain = true;
  return {
    path,
    format,
    kind,
    size,
    mtime: Number(raw.mtime) || 0,
    name: name.slice(0, 200),
    folder,
    tech,
    uncertain,
  };
}

function makeItem(name, fields = {}) {
  const id = randomUUID();
  const slug = name
    .replace(/[^\w.-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 162);
  const tech = techFor(fields.tech || "");
  return {
    id,
    key: normalize(name),
    name,
    folder: fields.folder || (slug ? slug + (tech ? "-" + tech : "") : "app-" + id.slice(0, 12)),
    tech,
    group: fields.group || "",
    bundleId: fields.bundleId || "",
    projectId: fields.projectId || "",
    files: [],
    revision: 1,
  };
}
function bind(b, f) {
  const matches = b.items.filter(
    (i) =>
      [i.key, normalize(i.name), normalize(i.folder)].includes(normalize(f.name)) ||
      (f.folder && normalize(f.folder) === normalize(i.folder))
  );
  if (matches.length > 1 || f.uncertain || matches[0]?.state) return;
  let row = matches[0];
  if (!row) {
    row = makeItem(f.name, f);
    b.items.push(row);
  }
  if (row.tech && f.tech && row.tech !== f.tech) return;
  if (!row.manual) {
    if (!row.tech && f.tech) row.tech = f.tech;
    if (f.folder && !row.manifest) row.folder = f.folder;
  }
  row.files.push(f.id);
  row.revision++;
  if (f.kind === "shot" && !row.manual) row.files.sort((a, c) => sortPaths.compare(b.files[a].path, b.files[c].path));
}

function importRecords(b, records) {
  if (!Array.isArray(records) || records.length > 1500) throw new InputError("清单格式不正确或超过 1500 条");
  for (const record of records) {
    if (!record || typeof record.name !== "string" || !record.name.trim()) continue;
    const name = record.name.trim().slice(0, 200);
    const fields = {};
    for (const k of ["folder", "projectId", "bundleId", "tech", "group"])
      fields[k] = String(record[k] || "")
        .trim()
        .slice(0, k === "group" ? 100 : 200);
    const row = b.items.find((a) => a.key === normalize(name));
    if (!row) b.items.push({ ...makeItem(name, fields), manifest: true });
    else if (!row.state && !row.manual) {
      for (const [k, v] of Object.entries(fields))
        if (v && row.manifest && row[k] && row[k] !== v) row.conflict = true;
        else if (v) row[k] = v;
      row.manifest = true;
      row.revision++;
    }
  }
}

let indexVersion, lookup;
function existing(row) {
  const ver = db.dataVersion();
  if (ver !== indexVersion) {
    const map = new Map();
    for (const a of db.listAdmin()) {
      for (const k of ["folder", "name", "bundleId", "projectId"])
        if (a[k]) {
          const key = k + "=" + normalize(a[k]);
          if (!map.has(key)) map.set(key, []);
          map.get(key).push(a);
        }
    }
    lookup = map;
    indexVersion = ver;
  }
  const hits = new Set();
  for (const k of ["folder", "name", "bundleId", "projectId"])
    if (row[k]) {
      for (const a of lookup.get(k + "=" + normalize(row[k])) || []) hits.add(a);
    }
  return [...hits];
}
const decided = (f) => f.status === "done";
function inspect(b, row) {
  const files = row.files.map((id) => b.files[id]);
  const of = (k) => files.filter((f) => f.kind === k);
  const docs = of("doc"),
    doc = docs[0],
    iconsIn = of("icon"),
    shots = of("shot"),
    videos = of("video");
  const product = row.product || doc?.ai?.product || {};
  const issues = [],
    pending = [];
  const old = row.state === "published" ? [] : existing(row);
  const match = old.length === 1 ? old[0] : null;
  const target = row.target;
  const fill = !!(
    target &&
    match?.id === target.id &&
    match.projectId === target.projectId &&
    match.updatedAt === target.updatedAt
  );
  if (
    old.length > 1 ||
    row.conflict ||
    (match &&
      ((row.projectId && normalize(row.projectId) !== normalize(match.projectId)) ||
        (row.bundleId && match.bundleId && normalize(row.bundleId) !== normalize(match.bundleId))))
  )
    issues.push("应用标识冲突");
  if (target && !fill) issues.push("原作品已变化，请重新核对");
  if (match && !fill) issues.push("库中已存在，默认跳过");
  if (row.projectId && !match) issues.push("未找到清单中的项目 ID");
  if (!row.name.trim() || !/^(?!\.{1,2}$)[\w.-]{1,200}$/.test(row.folder) || (row.tech && !techFor(row.tech)))
    issues.push("核对名称、目录或技术栈");
  if (
    b.items.some(
      (i) =>
        i.id !== row.id &&
        (normalize(i.folder) === normalize(row.folder) ||
          normalize(i.name) === normalize(row.name) ||
          (row.bundleId && normalize(i.bundleId) === normalize(row.bundleId)))
    )
  )
    issues.push("本批应用重复");
  if (iconsIn.length > 1 || docs.length > 1 || videos.length > 1) issues.push("多份图标、文档或录屏，请选用一份");
  const needIcon = !(fill && (match.icon || icons.get(match.folder)));
  const needShots = !(fill && match.shots);
  const needVideo = !(fill && match.hasVideo);
  const needIntro = !(fill && match.tagline?.trim());
  if (needIcon && !iconsIn.length) issues.push("缺图标");
  if (needShots && !shots.length) issues.push("缺截图");
  const review =
    doc?.ai?.review ||
    (doc?.bundleId && row.bundleId && normalize(doc.bundleId) !== normalize(row.bundleId)
      ? "文档中的 Bundle ID 为 " + doc.bundleId
      : "") ||
    (doc?.app && normalize(doc.app) !== normalize(row.name) ? "文档中的应用名为 " + doc.app : "") ||
    (doc?.ai?.name && normalize(doc.ai.name) !== normalize(row.name) ? "文档中的应用名为 " + doc.ai.name : "");
  if (needIntro && !row.product && doc) {
    if (doc.status === "failed") issues.push("文档整理失败");
    else if (!decided(doc)) pending.push("AI 整理中");
    else if (review) issues.push("核对 AI 简介");
  }
  if (needIntro && !product.tagline?.trim() && (!doc || decided(doc) || row.product)) issues.push("缺简介");
  const required = [...(needIcon ? iconsIn : []), ...(needShots ? shots : [])];
  if (required.some((f) => f.status === "failed")) issues.push("图片处理失败");
  if (required.some((f) => !decided(f) && f.status !== "failed")) pending.push("图片处理中");
  const selectedVideo = needVideo ? videos[0] : undefined;
  if (fill && !required.length && !needIntro && !selectedVideo) issues.push("没有可补充的内容");
  const videoStatus = selectedVideo?.status || "";
  return {
    issues,
    pending,
    product,
    review,
    videoStatus,
    required,
    selectedVideo,
    needShots,
    needIcon,
    fill,
    match: match
      ? {
          id: match.id,
          projectId: match.projectId,
          name: match.name,
          folder: match.folder,
          updatedAt: match.updatedAt,
          missing: [
            !(match.icon || icons.get(match.folder)) && "图标",
            !match.shots && "截图",
            !match.tagline && "简介",
            !match.hasVideo && "录屏",
          ].filter(Boolean),
        }
      : null,
  };
}

function edit(b, row, change) {
  if (!row || row.state) throw new InputError("当前项目不可编辑", 409);
  if (row.revision !== change.revision) throw new InputError("数据已变动，请刷新后再操作", 409);
  const patch = {};
  for (const k of ["name", "folder", "tech", "bundleId", "group", "projectId"])
    if (typeof change[k] === "string") {
      patch[k] = change[k].trim();
      if (patch[k].length > (k === "group" ? 100 : 200)) throw new InputError("内容过长");
    }
  if (change.product) {
    products.validate(change.product, InputError);
    if (JSON.stringify(change.product).length > 25000) throw new InputError("资料过长");
    patch.product = change.product;
  }
  if (change.resetProduct) patch.product = null;
  if (change.files) {
    if (
      !Array.isArray(change.files) ||
      change.files.some(
        (id) =>
          typeof id !== "string" ||
          !Object.hasOwn(b.files, id) ||
          b.items.some((it) => it !== row && it.files.includes(id))
      )
    )
      throw new InputError("文件不存在或已经关联其他应用");
    patch.files = [...new Set(change.files)];
  }
  if (change.list) {
    if (!Array.isArray(change.list) || change.list.some((n) => !Number.isInteger(n) || n < 1))
      throw new InputError("价目页序号有误");
    patch.storeListShots = change.list;
  }
  if (change.fill === false) patch.target = null;
  if (change.fill === true) {
    const preview = inspect(b, { ...row, ...patch }).match;
    if (!preview || preview.projectId !== change.matchId || preview.updatedAt !== change.matchRevision)
      throw new InputError("对应的作品有变化，请重新核对");
    patch.target = preview;
  }
  Object.assign(row, patch, { revision: row.revision + 1, manual: true, conflict: false, failed: "" });
}

// 只合并明确匹配到唯一目标的草稿。先预览再应用，冲突的素材仍需人工选择。
function aliases(b, { prefix, suffix, from, to, apply, expected }) {
  prefix = String(prefix || "").trim();
  suffix = String(suffix || "").trim();
  if (!from && !prefix && !suffix) throw new InputError("请填写前缀或后缀");
  const matches = [];
  for (const src of b.items) {
    if (src.state || (from && src.id !== from)) continue;
    let name = src.name;
    if (!from) {
      if ((prefix && !name.startsWith(prefix)) || (suffix && !name.endsWith(suffix))) continue;
      name = name.slice(prefix.length, suffix ? -suffix.length : undefined).trim();
    }
    const hits = b.items.filter(
      (r) => r !== src && !r.state && (from ? r.id === to : normalize(r.name) === normalize(name))
    );
    if (hits.length !== 1) continue;
    const dest = hits[0];
    if (matches.some((m) => m.from === dest.id || m.to === src.id)) continue;
    matches.push({ from: src.id, to: dest.id, a: src.name, b: dest.name, v: [src.revision, dest.revision] });
  }
  if (apply) {
    if (!matches.length || JSON.stringify(matches) !== JSON.stringify(expected))
      throw new InputError("匹配结果已变更，请重新预览");
    for (const m of matches) {
      const src = b.items.find((r) => r.id === m.from),
        dest = b.items.find((r) => r.id === m.to);
      dest.files.push(...src.files);
      if (!dest.manual) dest.files.sort((a, c) => sortPaths.compare(b.files[a].path, b.files[c].path));
      dest.revision++;
      b.items = b.items.filter((r) => r !== src);
    }
  }
  return matches;
}
module.exports = { describe, bind, makeItem, importRecords, inspect, edit, aliases, existing };
