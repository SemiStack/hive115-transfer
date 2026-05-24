import test from "node:test";
import assert from "node:assert/strict";
import { rankResources, parseSizeGb } from "../src/rank.mjs";
import { parseTmdbSearchHtml } from "../src/tmdb.mjs";
import { buildOne15CookieString, parseOne15CookieString } from "../src/one15-web.mjs";

test("parseSizeGb handles common HDHive size strings", () => {
  assert.equal(parseSizeGb("60.16G"), 60.16);
  assert.equal(parseSizeGb("1.5T"), 1536);
  assert.equal(Number(parseSizeGb("512M").toFixed(1)), 0.5);
});

test("rankResources prefers 4K HDR Chinese subtitle large resources", () => {
  const ranked = rankResources([
    {
      slug: "small",
      title: "1080p Web-DL",
      video_resolution: ["1080P"],
      share_size: "8G",
      subtitle_language: ["英文"],
    },
    {
      slug: "best",
      title: "2160p UHD Blu-ray DoVi HDR10 HEVC",
      video_resolution: ["4K"],
      source: ["蓝光原盘/ISO"],
      share_size: "60.16G",
      subtitle_language: ["简中", "繁中", "简英双语"],
      subtitle_type: ["内封"],
    },
    {
      slug: "bad",
      title: "4K HDR 疑似失效",
      video_resolution: ["4K"],
      share_size: "178G",
      subtitle_language: ["简中"],
    },
  ]);
  assert.equal(ranked[0].resource.slug, "best");
});

test("parseTmdbSearchHtml extracts movie ids and titles", () => {
  const html = `
    <a data-media-type="movie" href="/movie/37165-the-truman-show?language=zh-CN">
      <h2><span>楚门的世界</span><span class="font-light"> (The Truman Show)</span></h2>
    </a>
    <span class="release_date w-full font-light">1998 年 06 月 04 日</span>
  `;
  assert.deepEqual(parseTmdbSearchHtml(html, "movie"), [{
    id: 37165,
    media_type: "movie",
    source: "tmdb-website",
    title: "楚门的世界",
    original_title: "The Truman Show",
    release_date: "1998-06-04",
  }]);
});

test("115 cookie helpers keep only durable auth cookies in order", () => {
  const cookie = buildOne15CookieString({
    SEID: "seid-value",
    KID: "kid-value",
    UID: "uid-value",
    CID: "cid-value",
    ignored: "x",
  });
  assert.equal(cookie, "UID=uid-value; CID=cid-value; SEID=seid-value; KID=kid-value");
  assert.deepEqual(parseOne15CookieString(cookie), {
    UID: "uid-value",
    CID: "cid-value",
    SEID: "seid-value",
    KID: "kid-value",
  });
});
