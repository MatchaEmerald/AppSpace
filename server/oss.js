/**
 * 后端使用 PostObject V4 将已通过无损校验的产物写入 OSS，不向浏览器暴露签名。
 * 桶固定为 appspace-assets（华北2 北京）。密钥从环境变量读取：OSS_ACCESS_KEY_ID、OSS_ACCESS_KEY_SECRET
 * （建议 RAM 子账号，权限只需该 Bucket 的 oss:PutObject）。
 */
const crypto = require("crypto");
const fs = require("node:fs");
const path = require("path");
const { InputError } = require("./db");

const MB = 1024 * 1024;
const KINDS = {
  icon: { max: 20 * MB, ext: /\.(png|webp)$/i, label: "图标格式不支持" },
  shot: { max: 20 * MB, ext: /\.(png|jpe?g|webp|avif)$/i, label: "截图支持 png / jpg / webp / avif" },
  video: { max: 500 * MB, ext: /\.(mp4|mov|webm)$/i, label: "录屏支持 mp4 / mov / webm" },
};

const bucket = "appspace-assets";
const region = "cn-beijing";
const prefix = "resources/uploads";
const keyId = process.env.OSS_ACCESS_KEY_ID || "";
const secret = process.env.OSS_ACCESS_KEY_SECRET || "";
const enabled = !!(keyId && secret);
const host = `https://${bucket}.oss-${region}.aliyuncs.com`;
const publicBase = host;

const hmac = (key, data) => crypto.createHmac("sha256", key).update(data).digest();

function signUpload(input) {
  if (!enabled) throw new InputError("服务端未配置 OSS，无法上传", 503);
  const kind = KINDS[input && input.type];
  if (!kind) throw new InputError("请选择图标、截图或录屏");
  const folder = String(input.folder || "").trim();
  if (!/^[\w.\-]+$/.test(folder)) throw new InputError("素材目录错误");
  const name = path.basename(String(input.filename || "")).replace(/[^\w.\-]+/g, "_");
  if (!kind.ext.test(name)) throw new InputError(kind.label);

  const key = `${prefix}/${folder}/${input.id}/${name}`;
  const now = new Date();
  const iso = now.toISOString();
  const date = iso.slice(0, 10).replace(/-/g, "");
  const xDate = iso.replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const credential = `${keyId}/${date}/${region}/oss/aliyun_v4_request`;

  const policy = Buffer.from(
    JSON.stringify({
      expiration: new Date(now.getTime() + 10 * 60 * 1000).toISOString(),
      conditions: [
        { bucket },
        { "x-oss-signature-version": "OSS4-HMAC-SHA256" },
        { "x-oss-credential": credential },
        { "x-oss-date": xDate },
        ["eq", "$key", key],
        ["content-length-range", 1, kind.max],
      ],
    })
  ).toString("base64");

  let signingKey = hmac("aliyun_v4" + secret, date);
  signingKey = hmac(signingKey, region);
  signingKey = hmac(signingKey, "oss");
  signingKey = hmac(signingKey, "aliyun_v4_request");
  const signature = crypto.createHmac("sha256", signingKey).update(policy).digest("hex");

  return {
    host,
    url: `${publicBase}/${key}`,
    maxSize: kind.max,
    fields: {
      key,
      policy,
      "x-oss-signature-version": "OSS4-HMAC-SHA256",
      "x-oss-credential": credential,
      "x-oss-date": xDate,
      "x-oss-signature": signature,
    },
  };
}

async function upload(file, media, filename) {
  if (!media.verified || !(media.bytes > 0 && media.bytes < media.size) ||
      fs.statSync(file).size !== media.bytes) throw Error("文件未通过无损校验");
  const sig = signUpload({type:media.kind,folder:"verified",id:media.id,filename});
  if (media.bytes > sig.maxSize) throw Error("压缩后文件仍超过 OSS 上传限制");
  const form = new FormData();
  for (const [k,v] of Object.entries(sig.fields)) form.append(k,v);
  const type = (media.kind==="video"?"video/":"image/") + media.ext;
  form.append("file",await fs.openAsBlob(file,{type}),filename);
  const response = await fetch(sig.host,{method:"POST",body:form,redirect:"error",signal:AbortSignal.timeout(900000)});
  await response.body?.cancel();
  if (!response.ok) throw Error("OSS 上传失败 HTTP " + response.status);
  const verify = await fetch(sig.url,{method:"HEAD",signal:AbortSignal.timeout(20000),redirect:"error"});
  if (!verify.ok || Number(verify.headers.get("content-length"))!==media.bytes)
    throw Error("OSS 文件不可读取或大小不一致，请重试");
  return sig.url;
}
module.exports = { enabled, upload };
