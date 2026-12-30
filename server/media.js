const fs = require("node:fs/promises");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const sharp = require("sharp");
// 避免 Windows 上 libvips 的文件缓存锁住待清理的临时文件。
sharp.cache({ files: 0 });
const run = promisify(execFile);
const options = { windowsHide: true, timeout: 15 * 60000, maxBuffer: 64 * 1024 * 1024 };
const noGain = "无损处理后体积未减小，已阻止上传，请替换文件";
const decode = (file) => sharp(file, { limitInputPixels: 24000000, failOn: "error" });
const pixels = (s) => s.autoOrient().ensureAlpha().raw().toBuffer({ resolveWithObject: true });

async function image(input, out) {
  const source = decode(input);
  const meta = await source.metadata();
  if (!["png", "jpeg", "webp", "heif"].includes(meta.format) || meta.pages > 1 || meta.depth !== "uchar")
    throw Error("请选择单帧 8 位 PNG、JPEG、WebP 或 AVIF");
  const raw = await pixels(source.clone());
  const size = (await fs.stat(input)).size;
  let best;
  for (const ext of ["webp", "png"]) {
    const encoder = decode(input).autoOrient().keepIccProfile();
    const buffer = await (
      ext === "webp"
        ? encoder.webp({ lossless: true, effort: 6 })
        : encoder.png({ compressionLevel: 9, adaptiveFiltering: true, palette: false })
    ).toBuffer();
    const result = await pixels(decode(buffer));
    if (
      raw.info.width !== result.info.width ||
      raw.info.height !== result.info.height ||
      !raw.data.equals(result.data)
    )
      continue;
    if (!best || buffer.length < best.buffer.length) best = { ext, buffer };
  }
  if (!best) throw Error("像素或透明度未通过无损校验，请更换原图");
  if (best.buffer.length >= size) throw Error(noGain);
  await fs.writeFile(out + "." + best.ext, best.buffer);
  return { ext: best.ext, bytes: best.buffer.length, method: "无损压缩 · 逐像素校验" };
}

const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";
const ffprobe = process.env.FFPROBE_PATH || "ffprobe";
const limits = [
  "-v",
  "error",
  "-protocol_whitelist",
  "file",
  "-format_whitelist",
  "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm",
];
async function inspect(file) {
  const { stdout } = await run(
    ffprobe,
    [...limits, "-show_streams", "-show_data_hash", "sha256", "-of", "json", file],
    options
  );
  const streams = JSON.parse(stdout).streams;
  const videos = streams.filter((s) => s.codec_type === "video");
  const audio = streams.filter((s) => s.codec_type === "audio");
  if (videos.length !== 1 || audio.length > 1 || streams.length !== videos.length + audio.length)
    throw Error("仅支持一路视频、至多一路音频的录屏");
  const v = videos[0];
  if (!v.width || !v.height || v.width * v.height > 16000000 || v.disposition?.attached_pic)
    throw Error("录屏尺寸或轨道不支持");
  const webm = ["vp9", "vp8"].includes(v.codec_name) && !["aac", "mp3"].includes(audio[0]?.codec_name);
  if (
    !(webm || ["h264", "hevc", "av1"].includes(v.codec_name)) ||
    (audio.length && !(webm ? ["opus", "vorbis"] : ["aac", "mp3"]).includes(audio[0].codec_name))
  )
    throw Error("该录屏编码无法无损封装为网页视频，请换用 H.264/AAC 或 WebM");
  const info = [v, ...audio].map((s) => [
    s.codec_name,
    s.width,
    s.height,
    s.pix_fmt,
    s.color_range,
    s.color_space,
    s.color_transfer,
    s.color_primaries,
    s.sample_rate,
    s.channels,
    s.extradata_hash,
    s.side_data_list?.find((d) => d.rotation != null)?.rotation ?? Number(s.tags?.rotate || 0),
  ]);
  const display = [
    v.width,
    v.height,
    v.pix_fmt,
    v.color_range || "tv",
    v.color_space,
    v.color_transfer,
    v.color_primaries,
    v.sample_aspect_ratio || "1:1",
    info[0].at(-1),
    ...info.slice(1),
  ];
  return {
    ext: webm ? "webm" : "mp4",
    info: JSON.stringify(info),
    display: JSON.stringify(display),
    canEncode: v.pix_fmt === "yuv420p" && !info[0].at(-1),
    hasAudio: !!audio.length,
  };
}

// 对每条流的每个压缩包校验有效负载和时间线，避免重编码、变速或丢失音频。
async function packets(file, stream) {
  const { stdout } = await run(
    ffprobe,
    [
      ...limits,
      "-select_streams",
      stream,
      "-show_packets",
      "-show_data_hash",
      "sha256",
      "-show_entries",
      stream === "v:0" ? "packet=pts_time,dts_time,duration_time,data_hash" : "packet=pts_time,dts_time,data_hash",
      "-of",
      "compact=p=0",
      file,
    ],
    options
  );
  if (!stdout.includes("SHA256:")) throw Error("无法校验录屏数据");
  return stdout;
}

// MOV 与 MP4 对 AAC 尾包的填充时长表达不同。除逐包数据与 PTS 外，再比较实际解码的全部音频采样。
async function samples(file) {
  const { stdout } = await run(
    ffmpeg,
    [
      "-nostdin",
      "-xerror",
      ...limits,
      "-i",
      file,
      "-map",
      "0:a:0",
      "-c:a",
      "pcm_f32le",
      "-f",
      "hash",
      "-hash",
      "sha256",
      "-",
    ],
    options
  );
  if (!stdout.includes("SHA256=")) throw Error("无法校验录屏音频");
  return stdout;
}

async function frames(file) {
  const { stdout } = await run(
    ffmpeg,
    [
      "-nostdin",
      "-xerror",
      ...limits,
      "-i",
      file,
      "-map",
      "0:v:0",
      "-vsync",
      "0",
      "-f",
      "framehash",
      "-hash",
      "sha256",
      "-",
    ],
    options
  );
  const hashes = stdout
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => l.split(",").at(-1).trim());
  if (!hashes.length) throw Error("无法验证解码画面");
  const timeline = await run(
    ffprobe,
    [
      ...limits,
      "-select_streams",
      "v:0",
      "-show_frames",
      "-show_entries",
      "frame=best_effort_timestamp_time,duration_time,pkt_duration_time",
      "-of",
      "json",
      file,
    ],
    options
  );
  const times = JSON.parse(timeline.stdout).frames.map((f) => [
    f.best_effort_timestamp_time,
    f.duration_time || f.pkt_duration_time,
  ]);
  if (times.length !== hashes.length || times.some((t) => t[0] == null)) throw Error("帧数或时间信息不完整");
  return JSON.stringify([times, hashes]);
}

async function video(input, out) {
  try {
    const src = await inspect(input);
    const file = out + "." + src.ext;
    await run(
      ffmpeg,
      [
        "-nostdin",
        "-y",
        ...limits,
        "-i",
        input,
        "-map",
        "0:v:0",
        "-map",
        "0:a:0?",
        "-c",
        "copy",
        "-map_metadata",
        "-1",
        "-map_chapters",
        "-1",
        "-fflags",
        "+bitexact",
        ...(src.ext === "mp4" ? ["-movflags", "+faststart"] : []),
        file,
      ],
      options
    );
    const size = (await fs.stat(input)).size;
    let bytes = (await fs.stat(file)).size;
    let method = "无损封装 · 音视频逐包校验";
    const recode = bytes >= size;
    if (recode) {
      if (!src.canEncode) throw Error(noGain);
      // 封装优化无收益时尝试真正的无损编码。输出体积达到原片大小即停止，避免占满暂存区。
      await run(
        ffmpeg,
        [
          "-nostdin",
          "-y",
          ...limits,
          "-i",
          input,
          "-map",
          "0:v:0",
          "-map",
          "0:a:0?",
          "-map_metadata",
          "-1",
          "-map_chapters",
          "-1",
          "-c:a",
          "copy",
          "-vsync",
          "0",
          "-c:v",
          "libvpx-vp9",
          "-lossless",
          "1",
          "-pix_fmt",
          "yuv420p",
          "-speed",
          "4",
          "-row-mt",
          "1",
          "-threads",
          "3",
          "-fs",
          String(size),
          ...(src.ext === "mp4" ? ["-tag:v", "vp09", "-movflags", "+faststart"] : []),
          file,
        ],
        options
      );
      bytes = (await fs.stat(file)).size;
      if (bytes >= size) throw Error(noGain);
      if ((await inspect(file)).display !== src.display || (await frames(input)) !== (await frames(file)))
        throw Error("解码画面、色彩或时间轴与原片不一致");
      method = "VP9 无损压缩 · 逐帧校验";
    } else if ((await inspect(file)).info !== src.info) throw Error("视频参数、色彩或方向校验失败");
    for (const stream of [...(recode ? [] : ["v:0"]), ...(src.hasAudio ? ["a:0"] : [])]) {
      if ((await packets(input, stream)) !== (await packets(file, stream)))
        throw Error("音视频数据或时间轴不一致，已拦截");
    }
    if (src.hasAudio && (await samples(input)) !== (await samples(file))) throw Error("解码音频采样不一致");
    await run(ffmpeg, ["-nostdin", "-xerror", ...limits, "-i", file, "-f", "null", "-"], options);
    return { ext: src.ext, bytes, method };
  } catch (e) {
    if (e.code === "ENOENT" || e.code === "EACCES" || e.code === "EPERM")
      throw Error("请在服务端安装 FFmpeg 和 ffprobe");
    if (e.cmd) throw Error("录屏无法解码、封装或校验，请检查视频格式");
    throw e;
  }
}
module.exports = { image, video };
