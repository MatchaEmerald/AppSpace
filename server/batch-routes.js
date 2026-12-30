const fs = require("node:fs");
const path = require("node:path");
const Batches = require("./batches");
const db = require("./db");
const items = require("./batch-items");
const { InputError } = db;
const types = { webp: "image/webp", png: "image/png", mp4: "video/mp4", webm: "video/webm" };

function stream(req, res, file, ext) {
  const total = fs.statSync(file).size;
  let start = 0,
    end = total - 1;
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || "");
  if (range) {
    start = Number(range[1]);
    if (range[2]) end = Math.min(end, Number(range[2]));
    if (start > end) return res.writeHead(416).end();
    res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
  }
  res.writeHead(range ? 206 : 200, {
    "Content-Type": types[ext],
    "X-Content-Type-Options": "nosniff",
    "Content-Length": end - start + 1,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
  });
  fs.createReadStream(file, { start, end })
    .on("error", () => res.destroy())
    .pipe(res);
}
function build(service = new Batches()) {
  async function route(req, res, sub, params, read, send) {
    const [, , id, op, fid] = sub.split("/");
    const ok = (data) => send(res, 200, data);
    if (!id && req.method === "GET")
      return ok({
        kimi: !!process.env.KIMI_API_KEY,
        model: require("./kimi").model,
        oss: service.storage.enabled,
        batches: [...service.batches.values()]
          .filter((b) => !b.single)
          .reverse()
          .map((b) => ({
            id: b.id,
            title: b.title,
            created: b.created,
            automated: !!b.automation,
            total: b.items.length,
            published: b.items.filter((r) => r.state === "published").length,
          })),
      });
    if (!id && req.method === "POST") return ok({ id: service.create(await read(req)).id });
    const b = service.batches.get(id);
    if (!b) throw new InputError("找不到批次，可能已清理", 404);
    const f = Object.hasOwn(b.files, fid) && b.files[fid];
    if (req.method === "GET") {
      if (!op) return ok(service.view(b));
      if (op === "preview" && f?.verified) return stream(req, res, service.output(f), f.ext);
      if (op === "text" && f?.kind === "doc") {
        const text = await fs.promises.readFile(path.join(service.root, f.id + ".txt"), "utf8").catch(() => "");
        return ok({ text });
      }
    }
    if (b.automation && req.method !== "DELETE") throw new InputError("Skill 批次只读，请通过原清单继续操作", 403);
    if (req.method === "PUT" && op === "files" && f)
      return ok(await service.receive(b, f, Number(params.get("offset")), req));
    if (req.method === "DELETE" && !op) {
      service.remove(b);
      return ok({ ok: true });
    }
    if (req.method === "POST") {
      const data = await read(req);
      if (op === "files") return ok(service.register(b, data));
      if (op === "publish") return ok(service.submit(b, data));
      if (op === "retry") return ok(service.retry(b, data));
      if (op === "aliases") {
        const matches = items.aliases(b, data);
        if (data.apply) service.save(b);
        return ok({ matches });
      }
      if (op === "attach") {
        const row = b.items.find((r) => r.id === data.id);
        if (!row?.later || row.state !== "published" || service.active.has(row.id))
          throw new InputError("录屏状态已变化");
        service.validateSingle({ video: data.url, visible: false });
        if (!data.url) throw new InputError("没有有效录屏");
        db.attachVideo(row.id, data.url);
        row.later = "";
        row.videoError = "";
        service.save(b);
        return ok({ ok: true });
      }
      if (op === "store" && b.single && f) {
        const pos = Number(data.position);
        if (!Number.isInteger(pos) || pos < 1 || pos > 10000) throw new InputError("序号错误");
        return ok({ url: await service.store(b, f, pos) });
      }
      if (op === "edit") {
        const row = b.items.find((r) => r.id === data.id);
        if (data.discard) {
          if (!row || row.state || row.revision !== data.revision) throw new InputError("请刷新后再操作", 409);
          b.items = b.items.filter((i) => i !== row);
        } else if (data.create) {
          const name = String(data.name || "")
            .trim()
            .slice(0, 200);
          if (!name) throw new InputError("请输入应用名");
          b.items.push(items.makeItem(name));
        } else items.edit(b, row, data);
        service.save(b);
        return ok({ ok: true });
      }
      if (op === "defaults" && Array.isArray(data.ids)) {
        for (const r of b.items)
          if (!r.state && data.ids.includes(r.id)) {
            if (!r.tech && ["Swift", "OC", "Flutter", "Other", "RN"].includes(data.tech)) r.tech = data.tech;
            if (!r.group)
              r.group = String(data.group || "")
                .trim()
                .slice(0, 100);
            r.revision++;
          }
        service.save(b);
        return ok({ ok: true });
      }
    }
    throw new InputError("找不到批次操作", 404);
  }
  return { route, service };
}
module.exports = build;
