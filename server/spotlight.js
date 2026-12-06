const LIMIT = 5;

// 与前台一致，截图按文件名序号展示，优先使用未标为商店列表图的截图。
function prepareShots(paths, storeListShots) {
  const excluded = new Set(Array.isArray(storeListShots) ? storeListShots : []);
  const sorted = paths.map((path, i) => {
    const match = /(\d+)\.[a-z0-9]+$/i.exec(path);
    return { path, no: match ? Number(match[1]) : i + 1 };
  }).sort((a, b) => a.no - b.no);
  const shots = sorted.map((s) => s.path);
  const clean = sorted.filter((s) => !excluded.has(s.no)).map((s) => s.path);
  return { shots, showcase: clean.length ? clean : shots, cleanFirst: !!sorted.length && !excluded.has(sorted[0].no) };
}

const eligible = (video, showcase) => !!video && showcase.length >= 3;

module.exports = { LIMIT, prepareShots, eligible };
