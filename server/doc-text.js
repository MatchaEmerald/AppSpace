// 文档解析放在受限的子进程中，避免大文档卡住管理接口。
const fs = require("node:fs/promises");
async function extract(file, ext) {
  let text;
  if (ext === "docx") text = (await require("mammoth").extractRawText({ path: file })).value;
  else if (ext === "pdf") {
    const { PDFParse } = require("pdf-parse");
    const parser = new PDFParse({ data: await fs.readFile(file) });
    try {
      text = (await parser.getText({ pageJoiner: "" })).text;
    } finally {
      await parser.destroy();
    }
  } else text = await fs.readFile(file, "utf8");
  const bundleId =
    text.match(/^\s*(?:bundle[ _-]?id|package|包名)\s*[:：]\s*([a-z\d-]+(?:\.[a-z\d-]+)+)\s*$/im)?.[1] || "";
  const app = text.match(/^\s*(?:app|应用名)\s*[:：]\s*([^\r\n]{1,120})$/im)?.[1]?.trim() || "";
  text = text
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/https?:\/\/[^\s)]+/gi, "")
    .replace(/(?:sk-[a-z\d_-]{16,}|(?:password|token|api[_ -]?key|密钥|密码)\s*[:=：]\s*\S+)/gi, "[已移除]")
    .replace(/\0/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (text.length < 5 || text.includes("\uFFFD")) throw Error("缺少可读取的正文，请使用 UTF-8 文本或带文字的文档");
  if (text.length > 90000) throw Error("正文超过 9 万字，请精简后重新导入");
  return { text, bundleId, app };
}
if (require.main === module)
  extract(process.argv[2], process.argv[3])
    .then((s) => process.stdout.write(JSON.stringify(s)))
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
module.exports = extract;
