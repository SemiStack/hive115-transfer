const BAD_WORDS = ["失效", "疑似", "不可用", "撤销", "invalid", "dead"];
const HDR_WORDS = ["hdr", "hdr10", "hdr10+", "dovi", "dolby vision", "杜比视界"];
const CHINESE_SUB_WORDS = ["简中", "繁中", "中字", "中文", "简英", "繁英", "内封", "外挂"];
const PREMIUM_SOURCE_WORDS = ["remux", "blu-ray", "bluray", "蓝光原盘", "原盘", "iso"];

export function rankResources(resources) {
  return [...resources]
    .map((resource) => ({ resource, score: scoreResource(resource) }))
    .sort((a, b) => b.score.total - a.score.total);
}

export function scoreResource(resource) {
  const text = [
    resource.title,
    resource.description,
    resource.share_size,
    resource.video_resolution,
    resource.source,
    resource.subtitle_language,
    resource.subtitle_type,
    resource.pan_type,
  ].flat().filter(Boolean).join(" ").toLowerCase();

  const sizeGb = parseSizeGb(resource.share_size);
  const score = {
    resolution: hasAny(text, ["4k", "2160"]) ? 240 : hasAny(text, ["1080"]) ? 80 : 0,
    hdr: hasAny(text, HDR_WORDS) ? 160 : 0,
    subtitles: hasAny(text, CHINESE_SUB_WORDS) ? 120 : 0,
    source: hasAny(text, PREMIUM_SOURCE_WORDS) ? 90 : 0,
    size: Math.min(sizeGb, 120),
    unlocked: resource.is_unlocked ? 20 : 0,
    penalty: hasAny(text, BAD_WORDS) ? -600 : 0,
  };
  return {
    ...score,
    sizeGb,
    total: Object.values(score).reduce((sum, value) => sum + value, 0),
  };
}

export function parseSizeGb(value) {
  if (!value) return 0;
  const raw = String(value).trim().toLowerCase();
  const match = raw.match(/([\d.]+)\s*(tb|t|gb|g|mb|m)?/i);
  if (!match) return 0;
  const num = Number(match[1]);
  const unit = match[2] || "g";
  if (!Number.isFinite(num)) return 0;
  if (["tb", "t"].includes(unit)) return num * 1024;
  if (["mb", "m"].includes(unit)) return num / 1024;
  return num;
}

function hasAny(text, words) {
  return words.some((word) => text.includes(word.toLowerCase()));
}
