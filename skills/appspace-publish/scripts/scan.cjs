"use strict";
const fs = require("node:fs");
const path = require("node:path");
const order = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
const groups = {
  icon: /^(?:图标|应用图标|(?:app[-_ ]?)?icons?)(?:-web)?$/i,
  shot: /^(?:商店图|商店截图|截图|(?:store-)?screenshots?|shots?)(?:-web)?$/i,
  doc: /^(?:产品文档|文档|介绍|product-docs|docs?)$/i,
  video: /^(?:演示录屏|录屏|视频|demo-recordings|videos?)(?:-web)?$/i,
};
const techs = ["Swift", "Flutter", "RN", "OC", "Other"];
const techOf = (name) => techs.find((t) => t.toLowerCase() === name?.toLowerCase());
const norm = (name) => name.trim().normalize("NFKC").toLowerCase();
const groupOf = (name) => Object.keys(groups).find((k) => groups[k].test(name));
function classify(relative) {
  const parts = relative.split("/");
  const file = parts.pop();
  const ext = path.extname(file).toLowerCase();
  const base = file.slice(0, -ext.length).trim();
  const parent = parts.filter((p) => !groupOf(p) && !techOf(p)).at(-1);
  let kind, name;
  if (/^\.(docx|pdf|md|txt)$/.test(ext)) {
    kind = "doc";
    name = /^(?:readme|prd|产品文档|介绍|文档)$/i.test(base)
      ? parent
      : base.replace(/[-_ ]+(产品文档|产品介绍|需求文档|prd)$/i, "");
  } else if (/^\.(mov|mp4|webm|m4v|qt)$/.test(ext)) {
    kind = "video";
    name = /^(demo|录屏|演示|video|Simulator Screen Recording.*)$/i.test(base)
      ? parent
      : base.replace(/[-_ ]+(demo|录屏|演示)$/i, "");
  } else if (/^\.(png|jpe?g|webp|avif)$/.test(ext)) {
    const folder = parts.map(groupOf).filter(Boolean).at(-1);
    if (groups.icon.test(base) || /[-_ ](icon|图标)$/i.test(base) || folder === "icon") {
      kind = "icon";
      name = groups.icon.test(base) ? parent : base.replace(/[-_ ](icon|图标)$/i, "");
    } else if (
      folder === "shot" ||
      (parent && /^(?:\d+|(?:shot|截图|screen)[-_ ]?\d+|Simulator Screenshot.*)$/i.test(base))
    ) {
      kind = "shot";
      name = parent || base.replace(/[-_ ]+(?:shot|截图)?\d+$/i, "");
      if (!parent && name === base) return null;
    }
  }
  if (!kind || !name?.trim()) return null;
  const suffix = name.match(/[-_](Swift|Flutter|OC|RN|Other)$/i);
  const tech = techOf(suffix?.[1]) || parts.map(techOf).find(Boolean) || "";
  const folder = suffix && /^[\w.-]+$/.test(name) ? name : "";
  if (suffix) name = name.slice(0, -suffix[0].length);
  return { kind, name: name.trim(), tech, folder };
}
module.exports = function scan(root) {
  const matches = new Map(),
    unmatched = [];
  function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => order.compare(a.name, b.name))) {
      if (/^(\.|~\$|__MACOSX$|node_modules$)/.test(entry.name)) continue;
      const full = path.join(dir, entry.name);
      const relative = path.relative(root, full).split(path.sep).join("/");
      if (entry.isDirectory() && !entry.isSymbolicLink()) {
        visit(full);
        continue;
      }
      const info = entry.isFile() && classify(relative);
      if (!info) {
        unmatched.push(relative);
        continue;
      }
      const { kind, name, tech, folder } = info;
      const key = norm(name);
      if (!matches.has(key))
        matches.set(key, {
          name,
          tech,
          folder,
          doc: "",
          icon: "",
          shots: [],
          video: "",
          product: { tagline: "" },
          review: "",
        });
      const row = matches.get(key);
      if ((row.tech && tech && row.tech !== tech) || (row.folder && folder && row.folder !== folder)) {
        row.review = "名称相同但技术栈或项目目录不一致";
        unmatched.push(relative);
        continue;
      }
      row.tech ||= tech;
      row.folder ||= folder;
      if (kind === "shot") row.shots.push(relative);
      else if (row[kind]) {
        row.review = "同类素材有多个候选，请核对未匹配列表";
        unmatched.push(relative);
      } else row[kind] = relative;
    }
  }
  visit(root);
  return { version: 1, title: path.basename(root).slice(0, 70), items: [...matches.values()], unmatched };
};
