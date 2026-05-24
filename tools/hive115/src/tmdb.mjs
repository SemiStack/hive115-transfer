const TMDB_BASE_URL = "https://www.themoviedb.org";

export async function searchTmdbWebsite(query, type = "movie") {
  const url = new URL(`/search/${type}`, TMDB_BASE_URL);
  url.searchParams.set("query", query);
  url.searchParams.set("language", "zh-CN");

  const response = await fetch(url, {
    headers: {
      "accept": "text/html,application/xhtml+xml",
      "user-agent": "hive115/0.1 (+local automation)",
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`TMDB 搜索失败: HTTP ${response.status}`);
  return parseTmdbSearchHtml(await response.text(), type);
}

export function parseTmdbSearchHtml(html, type = "movie") {
  const results = [];
  const pattern = new RegExp(
    `<a\\b[^>]*data-media-type=["']${type}["'][^>]*href=["']/${type}/(\\d+)(?:-[^"'?]*)?(?:\\?[^"']*)?["'][^>]*>\\s*<h2\\b[^>]*>([\\s\\S]*?)</h2>\\s*</a>\\s*(?:<span\\b[^>]*class=["'][^"']*release_date[^"']*["'][^>]*>([\\s\\S]*?)</span>)?`,
    "gi",
  );

  const seen = new Set();
  for (const match of html.matchAll(pattern)) {
    const id = Number(match[1]);
    if (!Number.isFinite(id) || seen.has(id)) continue;
    seen.add(id);

    const { title, originalTitle } = splitTitle(stripTags(match[2]));
    const dateText = stripTags(match[3] || "");
    const item = {
      id,
      media_type: type,
      source: "tmdb-website",
    };
    if (type === "tv") {
      item.name = title;
      if (originalTitle) item.original_name = originalTitle;
      item.first_air_date = normalizeChineseDate(dateText);
    } else {
      item.title = title;
      if (originalTitle) item.original_title = originalTitle;
      item.release_date = normalizeChineseDate(dateText);
    }
    results.push(item);
  }
  return results;
}

function stripTags(value) {
  return decodeHtml(String(value || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim());
}

function splitTitle(value) {
  const match = value.match(/^(.*?)\s+\(([^()]*)\)$/);
  if (!match) return { title: value };
  return { title: match[1], originalTitle: match[2] };
}

function normalizeChineseDate(value) {
  const match = value.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (!match) return value;
  return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
}

function decodeHtml(value) {
  const named = {
    amp: "&",
    gt: ">",
    lt: "<",
    quot: "\"",
    apos: "'",
    "#39": "'",
    nbsp: " ",
  };
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, key) => {
    const lower = key.toLowerCase();
    if (lower.startsWith("#x")) return String.fromCodePoint(Number.parseInt(lower.slice(2), 16));
    if (lower.startsWith("#")) return String.fromCodePoint(Number.parseInt(lower.slice(1), 10));
    return named[lower] || entity;
  });
}
