(() => {
  const { api } = window.Admin;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const request = (id, action, body) => api("POST", "/admin/batches/" + id + "/" + action, body);
  async function sendFiles(id, entries, progress = () => {}, paused = () => false, to) {
    const files = entries.map(({ file, path, kind }) => ({ path, kind, size: file.size, mtime: file.lastModified }));
    const { accepted, chunk } = await request(id, "files", { files, to });
    const total = accepted.reduce((n, a, i) => n + (a ? files[i].size : 0), 0);
    let sent = accepted.reduce((n, a) => n + (a?.offset || 0), 0);
    let next = 0;
    const errors = [];
    async function worker() {
      while (next < entries.length) {
        const i = next++;
        const f = accepted[i];
        if (!f) {
          errors.push(files[i].path + "（格式、大小或目录不支持）");
          continue;
        }
        const { file } = entries[i];
        try {
          while (f.offset < file.size) {
            while (paused()) await sleep(300);
            const end = Math.min(f.offset + chunk, file.size);
            for (let attempt = 0; ; attempt++) {
              try {
                const response = await fetch(`/api/admin/batches/${id}/files/${f.id}?offset=${f.offset}`, {
                  method: "PUT",
                  credentials: "same-origin",
                  headers: { "Content-Type": "application/octet-stream" },
                  body: file.slice(f.offset, end),
                  signal: AbortSignal.timeout(90000),
                });
                if (!response.ok) throw Error((await response.json().catch(() => null))?.error || "传输失败");
                break;
              } catch (e) {
                if (attempt === 2) throw e;
                await sleep(700 * (attempt + 1));
                const resumed = await request(id, "files", { files: [files[i]] });
                if (resumed.accepted[0]?.offset === end) break;
              }
            }
            sent += end - f.offset;
            f.offset = end;
            progress(Math.round((sent * 100) / total), file.name);
          }
        } catch (e) {
          errors.push(files[i].path + "（" + e.message + "）");
        }
      }
    }
    await Promise.all(Array.from({ length: 3 }, worker));
    return { errors, accepted };
  }
  async function single(files, kind, position, onProgress, onStored) {
    const { id } = await api("POST", "/admin/batches", { single: true });
    const { errors, accepted } = await sendFiles(
      id,
      files.map((file) => ({ file, path: file.name, kind })),
      (p, name) => onProgress(`传入临时区 ${p}% · ${name}`)
    );
    if (errors.length) throw Error(errors.join("、"));
    for (const file of accepted) {
      onProgress("正在无损处理与校验…");
      for (;;) {
        const f = (await api("GET", "/admin/batches/" + id)).files[file.id];
        if (f.status === "failed") throw Error(f.error);
        if (f.status === "done") break;
        await sleep(800);
      }
      onProgress("校验通过，正在上传 OSS…");
      const r = await request(id, "store/" + file.id, { position: position++ });
      onStored(r.url);
    }
  }
  window.Transfer = { sendFiles, single, request };
})();
