/**
 * 阿里云 OSS 浏览器直传：后端只签发 PostObject V4 表单，文件由浏览器直接上传到 OSS，不经过本服务。
 * 环境变量（可写在项目根目录 .env）：
 *   OSS_BUCKET              Bucket 名称
 *   OSS_REGION              地域 ID，如 cn-hangzhou
 *   OSS_ACCESS_KEY_ID       建议使用只授权该 Bucket 写入的 RAM 子账号
 *   OSS_ACCESS_KEY_SECRET
 *   OSS_PREFIX              上传目录，默认 resources/uploads
 *   OSS_PUBLIC_BASE         访问域名（CDN 或自定义域名），默认 https://<bucket>.oss-<region>.aliyuncs.com
 * Bucket 需配置跨域规则：来源填后台地址，允许 POST。
 */
const crypto = require("crypto");
const path = require("path");
const { InputError } = require("./db");

const MB = 1024 * 1024;
const KINDS = {
  shot: { max: 20 * MB, ext: /\.(png|jpe?g|webp|avif)$/i, label: "截图支持 png / jpg / webp / avif" },
  video: { max: 500 * MB, ext: /\.(mp4|mov|webm)$/i, label: "录屏支持 mp4 / mov / webm" },
};

const bucket = process.env.OSS_BUCKET || "";
const region = (process.env.OSS_REGION || "").replace(/^oss-/, "");
const keyId = process.env.OSS_ACCESS_KEY_ID || "";
const secret = process.env.OSS_ACCESS_KEY_SECRET || "";
const prefix = (process.env.OSS_PREFIX || "resources/uploads").replace(/^\/+|\/+$/g, "");
const enabled = !!(bucket && region && keyId && secret);
const host = `https://${bucket}.oss-${region}.aliyuncs.com`;
const publicBase = (process.env.OSS_PUBLIC_BASE || host).replace(/\/+$/, "");

const hmac = (key, data) => crypto.createHmac("sha256", key).update(data).digest();

// 返回 { host, fields, url }：浏览器把 fields 和文件（file 字段放最后）以 multipart 表单 POST 到 host
function signUpload(input) {
  if (!enabled) throw new InputError("服务端未配置 OSS，无法上传", 503);
  const kind = KINDS[input && input.type];
  if (!kind) throw new InputError("type 只能是 shot 或 video");
  const folder = String(input.folder || "").trim();
  if (!/^[\w.\-]+$/.test(folder)) throw new InputError("请先填写合法的 folder 再上传");
  const name = path.basename(String(input.filename || "")).replace(/[^\w.\-]+/g, "_");
  if (!kind.ext.test(name)) throw new InputError(kind.label);

  const key = `${prefix}/${folder}/${Date.now().toString(36)}/${name}`;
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

module.exports = { enabled, signUpload };
