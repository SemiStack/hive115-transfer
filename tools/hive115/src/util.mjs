export function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const raw = arg.slice(2);
    const eq = raw.indexOf("=");
    if (eq !== -1) {
      flags[raw.slice(0, eq)] = raw.slice(eq + 1);
      continue;
    }
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      flags[raw] = true;
    } else {
      flags[raw] = next;
      i += 1;
    }
  }
  return { positional, flags };
}

export function printJson(value) {
  console.log(JSON.stringify(value, null, 2));
}

export function required(value, name) {
  if (value === undefined || value === null || value === "") {
    throw new Error(`缺少参数: ${name}`);
  }
  return value;
}

export function normalizeType(type) {
  if (["movie", "电影"].includes(type)) return "movie";
  if (["tv", "show", "series", "剧集", "电视剧"].includes(type)) return "tv";
  throw new Error(`未知媒体类型: ${type}`);
}

export function parseShareUrl(input) {
  const url = new URL(input);
  const match = url.pathname.match(/\/s\/([^/?#]+)/);
  if (!match) {
    throw new Error(`无法从分享链接解析 share_code: ${input}`);
  }
  return {
    shareCode: match[1],
    receiveCode: url.searchParams.get("password") || url.searchParams.get("pwd") || "",
  };
}

export function escapeShell(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}
