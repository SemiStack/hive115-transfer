import { loadConfig, updateConfig, configPath, browserProfileDir, hdhiveBrowserProfileDir } from "./config.mjs";
import { hdhiveAuthorizeUrl, exchangeHdhiveCode, hdhiveAuthStatus, hdhiveLoginInteractive, refreshHdhiveToken, pingHdhive, getPublicIp, searchTmdb, chooseBestResource, unlockResources, setHdhiveAppSecret } from "./hdhive.mjs";
import { hdhiveWebAuthStatus, hdhiveWebCheck, hdhiveWebChooseBestResource, hdhiveWebLogin, hdhiveWebLoginCdp, hdhiveWebLoginManual, hdhiveWebOpenLogin, hdhiveWebResolveMedia, hdhiveWebSaveProfileCookies, hdhiveWebUnlockResource } from "./hdhive-web.mjs";
import { one15AuthStatus, one15Check, one15CreateFolder, one15FindFolder, one15List, one15Login, one15Receive, one15Snap } from "./one15-web.mjs";
import { normalizeType, parseArgs, printJson, required } from "./util.mjs";
import fs from "node:fs";

export async function main(argv) {
  const [command, subcommand, ...rest] = argv;
  const config = loadConfig();

  if (!command || ["-h", "--help", "help"].includes(command)) {
    return help();
  }

  if (command === "config") {
    return configCommand(subcommand, rest);
  }

  if (command === "auth") {
    return authCommand(config, subcommand, rest);
  }

  if (command === "hdhive-web") {
    return hdhiveWebCommand(config, subcommand, rest);
  }

  if (command === "search") {
    const { positional, flags } = parseArgs([subcommand, ...rest].filter(Boolean));
    const query = required(positional.join(" "), "query");
    const type = normalizeType(flags.type || "movie");
    const results = await searchTmdb(config, query, type);
    return printJson(results.slice(0, Number(flags.limit || 5)));
  }

  if (command === "pick") {
    const { flags } = parseArgs([subcommand, ...rest].filter(Boolean));
    const type = normalizeType(required(flags.type, "--type"));
    const tmdbId = required(flags["tmdb-id"], "--tmdb-id");
    const result = await chooseBestResource(config, type, tmdbId);
    return printJson(result);
  }

  if (command === "unlock") {
    const { flags } = parseArgs([subcommand, ...rest].filter(Boolean));
    const slug = required(flags.slug, "--slug");
    const result = await unlockResources(config, slug);
    return printJson(result);
  }

  if (command === "transfer") {
    return transferCommand(config, [subcommand, ...rest].filter(Boolean));
  }

  if (command === "115") {
    return one15Command(subcommand, rest);
  }

  throw new Error(`未知命令: ${command}`);
}

function help() {
  console.log(`hive115

常用命令:
  hive115 config show
  hive115 config set --hdhive-client-id app_xxx --hdhive-app-secret SECRET
  hive115 config set --hdhive-client-id app_xxx --hdhive-app-secret-stdin
  hive115 auth hdhive-url
  hive115 auth hdhive-login
  hive115 auth hdhive-exchange --code CODE
  hive115 auth hdhive-ping
  hive115 auth public-ip
  hive115 auth status
  hive115 hdhive-web login
  hive115 hdhive-web login-cdp
  hive115 hdhive-web open-login
  hive115 hdhive-web login-manual
  hive115 hdhive-web save-cookies
  hive115 hdhive-web status --check
  hive115 hdhive-web resolve "truman show" --type movie
  hive115 hdhive-web pick "truman show" --type movie
  hive115 hdhive-web unlock --url "https://hdhive.com/resource/115/..."
  hive115 search "truman show" --type movie
  hive115 pick --type movie --tmdb-id 37165
  hive115 unlock --slug RESOURCE_SLUG
  hive115 transfer "truman show" --type movie --dry-run
  hive115 transfer "truman show" --type movie --mode openapi
  hive115 115 status
  hive115 115 status --check
  hive115 115 login
  hive115 115 list --cid 0
  hive115 115 find-folder "电影" --cid 0
  hive115 115 mkdir "电影" --pid 0
  hive115 115 snap "https://115cdn.com/s/xxx?password=yyyy"
  hive115 115 receive "https://115cdn.com/s/xxx?password=yyyy" --cid TARGET_CID

配置文件: ${configPath}
HDHive 登录恢复 profile: ${hdhiveBrowserProfileDir}
115 浏览器 profile: ${browserProfileDir}
`);
}

function configCommand(subcommand, rest) {
  if (subcommand === "show") return printJson(redacted(loadConfig()));
  if (subcommand !== "set") throw new Error("config 仅支持 show/set");
  const { flags } = parseArgs(rest);
  const patch = {};
  if (flags["hdhive-client-id"]) patch.hdhive = { ...(patch.hdhive || {}), clientId: flags["hdhive-client-id"] };
  if (flags["hdhive-redirect-uri"]) patch.hdhive = { ...(patch.hdhive || {}), redirectUri: flags["hdhive-redirect-uri"] };
  if (flags["hdhive-scope"]) patch.hdhive = { ...(patch.hdhive || {}), scope: flags["hdhive-scope"] };
  if (flags["115-movie-cid"]) patch.one15 = { ...(patch.one15 || {}), movieCid: flags["115-movie-cid"] };
  if (flags["115-tv-cid"]) patch.one15 = { ...(patch.one15 || {}), tvCid: flags["115-tv-cid"] };
  if (flags["hdhive-app-secret"]) setHdhiveAppSecret(flags["hdhive-app-secret"]);
  if (flags["hdhive-app-secret-stdin"]) setHdhiveAppSecret(fs.readFileSync(0, "utf8").trim());
  const next = Object.keys(patch).length ? updateConfig(patch) : loadConfig();
  return printJson(redacted(next));
}

async function authCommand(config, subcommand, rest) {
  if (subcommand === "status") {
    const { flags } = parseArgs(rest);
    return printJson({
      hdhive: hdhiveAuthStatus(),
      hdhiveWeb: flags.check ? await hdhiveWebCheck(config) : hdhiveWebAuthStatus(),
      one15: flags.check ? await one15Check() : one15AuthStatus(),
    });
  }
  if (subcommand === "public-ip") return printJson({ ip: await getPublicIp() });
  if (subcommand === "hdhive-url") {
    const { url, state } = hdhiveAuthorizeUrl(config);
    return printJson({ url, state });
  }
  if (subcommand === "hdhive-login") {
    const { flags } = parseArgs(rest);
    const { url, result } = await hdhiveLoginInteractive(config, {
      openBrowser: flags.open !== "false",
      timeoutMs: Number(flags.timeout || 180000),
    });
    return printJson({ url, result: redactTokenResponse(result) });
  }
  if (subcommand === "hdhive-exchange") {
    const { flags } = parseArgs(rest);
    const result = await exchangeHdhiveCode(config, required(flags.code, "--code"));
    return printJson(redactTokenResponse(result));
  }
  if (subcommand === "hdhive-refresh") {
    const result = await refreshHdhiveToken(config);
    return printJson(redactTokenResponse(result));
  }
  if (subcommand === "hdhive-ping") {
    const result = await pingHdhive(config);
    return printJson(result);
  }
  throw new Error("auth 支持 status/public-ip/hdhive-url/hdhive-login/hdhive-exchange/hdhive-refresh/hdhive-ping");
}

async function transferCommand(config, argv) {
  const { positional, flags } = parseArgs(argv);
  const query = required(positional.join(" "), "query");
  const type = normalizeType(flags.type || "movie");
  const mode = flags.mode || "web";
  if (mode === "web") return transferWebCommand(config, query, type, flags);
  if (mode !== "openapi") throw new Error(`未知 transfer 模式: ${mode}`);

  const tmdbResults = await searchTmdb(config, query, type);
  const media = tmdbResults[0];
  if (!media?.id) throw new Error(`没有找到 TMDB 结果: ${query}`);
  const pick = await chooseBestResource(config, type, media.id);
  if (!pick.best) throw new Error(`HDHive 没有资源: ${query} / ${media.id}`);
  if (flags["dry-run"]) {
    return printJson({ media, best: pick.best });
  }
  const cid = type === "tv" ? config.one15.tvCid : config.one15.movieCid;
  if (!cid) {
    return printJson({
      media,
      best: pick.best,
      next: "尚未配置 115 目标 cid，未解锁 HDHive。请设置 --115-movie-cid 或 --115-tv-cid 后重试。",
    });
  }
  const one15Preflight = await ensureOne15Ready(cid);
  const unlock = await unlockResources(config, pick.best.resource.slug);
  const link = firstUnlockedLink(unlock);
  if (!link?.full_url && !link?.url) {
    return printJson({ media, best: pick.best, one15Preflight, unlock, warning: "解锁响应里没有可识别分享链接" });
  }
  const shareUrl = link.full_url || appendCode(link.url, link.access_code);
  const snap = await one15Snap(shareUrl);
  const fileId = firstFileId(snap);
  const receive = await one15Receive(shareUrl, { fileId, cid });
  return printJson({ media, best: pick.best, one15Preflight, unlock, snapSummary: summarizeSnap(snap), receive });
}

async function transferWebCommand(config, query, type, flags) {
  const tmdbResults = await searchTmdb(config, query, type);
  const media = tmdbResults[0];
  if (!media?.id) throw new Error(`没有找到 TMDB 结果: ${query}`);
  const pick = await hdhiveWebChooseBestResource(config, type, media.id, {
    headless: flags.headless === true || flags.headless === "true",
  });
  if (!pick.best) throw new Error(`HDHive Web 没有可识别资源: ${query} / ${media.id}`);
  if (!pick.one15Only) throw new Error("HDHive Web 找到了资源，但没有 115 网盘资源，无法直接转存到 115。");
  if (flags["dry-run"]) {
    return printJson({ media, best: pick.best, source: pick.source, mediaPage: pick.mediaPage });
  }
  const cid = type === "tv" ? config.one15.tvCid : config.one15.movieCid;
  if (!cid) {
    return printJson({
      media,
      best: pick.best,
      next: "尚未配置 115 目标 cid，未解锁 HDHive。请设置 --115-movie-cid 或 --115-tv-cid 后重试。",
    });
  }
  const one15Preflight = await ensureOne15Ready(cid);
  const unlock = await hdhiveWebUnlockResource(config, pick.best.resource.href, {
    headless: flags.headless === true || flags.headless === "true",
  });
  const snap = await one15Snap(unlock.shareUrl);
  const fileId = firstFileId(snap);
  const receive = await one15Receive(unlock.shareUrl, { fileId, cid });
  return printJson({ media, best: pick.best, one15Preflight, unlock, snapSummary: summarizeSnap(snap), receive });
}

async function hdhiveWebCommand(config, subcommand, rest) {
  if (subcommand === "login") {
    const { flags } = parseArgs(rest);
    await hdhiveWebLogin(config, {
      headless: flags.headless === true || flags.headless === "true",
      timeoutMs: Number(flags.timeout || 300000),
    });
    return;
  }
  if (subcommand === "login-manual") {
    const { flags } = parseArgs(rest);
    await hdhiveWebLoginManual(config, {
      timeoutMs: Number(flags.timeout || 600000),
    });
    return;
  }
  if (subcommand === "login-cdp") {
    const { flags } = parseArgs(rest);
    await hdhiveWebLoginCdp(config, {
      port: Number(flags.port || 7116),
      timeoutMs: Number(flags.timeout || 600000),
    });
    return;
  }
  if (subcommand === "open-login") {
    return printJson(await hdhiveWebOpenLogin(config));
  }
  if (subcommand === "save-cookies") {
    await hdhiveWebSaveProfileCookies(config);
    return printJson(hdhiveWebAuthStatus());
  }
  if (subcommand === "status") {
    const { flags } = parseArgs(rest);
    return printJson(flags.check ? await hdhiveWebCheck(config) : hdhiveWebAuthStatus());
  }
  if (subcommand === "resolve") {
    const { positional, flags } = parseArgs(rest);
    const type = normalizeType(flags.type || "movie");
    const tmdbId = flags["tmdb-id"] || (await firstTmdbId(config, positional.join(" "), type));
    return printJson(await hdhiveWebResolveMedia(config, type, tmdbId, {
      headless: flags.headless === true || flags.headless === "true",
    }));
  }
  if (subcommand === "pick") {
    const { positional, flags } = parseArgs(rest);
    const type = normalizeType(flags.type || "movie");
    const tmdbId = flags["tmdb-id"] || (await firstTmdbId(config, positional.join(" "), type));
    return printJson(await hdhiveWebChooseBestResource(config, type, tmdbId, {
      headless: flags.headless === true || flags.headless === "true",
      browserFallback: flags["no-browser"] !== true,
    }));
  }
  if (subcommand === "unlock") {
    const { positional, flags } = parseArgs(rest);
    const url = flags.url || positional[0];
    return printJson(await hdhiveWebUnlockResource(config, required(url, "--url"), {
      headless: flags.headless === true || flags.headless === "true",
    }));
  }
  throw new Error("hdhive-web 支持 login/login-cdp/open-login/login-manual/save-cookies/status/resolve/pick/unlock");
}

async function one15Command(subcommand, rest) {
  if (subcommand === "status") {
    const { flags } = parseArgs(rest);
    return printJson(flags.check ? await one15Check({ cid: flags.cid || "0" }) : one15AuthStatus());
  }
  if (subcommand === "login") {
    await one15Login({ headless: false });
    return;
  }
  if (subcommand === "snap") {
    const { positional, flags } = parseArgs(rest);
    const result = await one15Snap(required(positional[0], "share-url"), { headless: flags.headless !== "false" });
    return printJson(result);
  }
  if (subcommand === "list") {
    const { flags } = parseArgs(rest);
    const result = await one15List({
      cid: flags.cid || "0",
      limit: Number(flags.limit || 115),
      headless: flags.headless !== "false",
    });
    return printJson(summarizeOne15List(result));
  }
  if (subcommand === "find-folder") {
    const { positional, flags } = parseArgs(rest);
    const result = await one15FindFolder(required(positional.join(" "), "folder-name"), {
      cid: flags.cid || "0",
      headless: flags.headless !== "false",
    });
    return printJson(summarizeOne15List(result));
  }
  if (subcommand === "mkdir") {
    const { positional, flags } = parseArgs(rest);
    const result = await one15CreateFolder(required(positional.join(" "), "folder-name"), {
      pid: flags.pid || flags.cid || "0",
    });
    return printJson(result);
  }
  if (subcommand === "receive") {
    const { positional, flags } = parseArgs(rest);
    const result = await one15Receive(required(positional[0], "share-url"), {
      fileId: flags["file-id"],
      cid: required(flags.cid, "--cid"),
      headless: flags.headless !== "false",
      debug: flags.debug === true || flags.debug === "true",
    });
    return printJson(result);
  }
  throw new Error("115 支持 status/login/list/find-folder/mkdir/snap/receive");
}

async function ensureOne15Ready(cid) {
  const result = await one15Check({ cid });
  if (!result.ok) {
    throw new Error(`115 登录态不可用：${result.error || "目录检查失败"}。请运行 \`hive115 115 login\` 并扫码后重试。`);
  }
  return result;
}

function redacted(config) {
  return { ...config, secrets: { hdhive: hdhiveAuthStatus(), one15: one15AuthStatus() } };
}

function redactTokenResponse(result) {
  return {
    ...result,
    data: result?.data ? {
      ...result.data,
      access_token: result.data.access_token ? "[stored-in-keychain]" : undefined,
      refresh_token: result.data.refresh_token ? "[stored-in-keychain]" : undefined,
    } : result?.data,
  };
}

function firstUnlockedLink(response) {
  const data = response?.data;
  if (Array.isArray(data?.results)) return data.results.find((item) => item?.full_url || item?.url);
  if (Array.isArray(data)) return data.find((item) => item?.full_url || item?.url);
  return data;
}

function appendCode(url, code) {
  if (!code) return url;
  const parsed = new URL(url);
  if (!parsed.searchParams.get("password") && !parsed.searchParams.get("pwd")) {
    parsed.searchParams.set("password", code);
  }
  return parsed.toString();
}

async function firstTmdbId(config, query, type) {
  required(query, "query 或 --tmdb-id");
  const results = await searchTmdb(config, query, type);
  const media = results[0];
  if (!media?.id) throw new Error(`没有找到 TMDB 结果: ${query}`);
  return media.id;
}

function firstFileId(snap) {
  const list = snap?.data?.list || snap?.data?.items || snap?.list || [];
  const item = list.find((entry) => entry?.fid || entry?.file_id || entry?.cid);
  return item?.fid || item?.file_id || item?.cid || "";
}

function summarizeSnap(snap) {
  const list = snap?.data?.list || snap?.data?.items || snap?.list || [];
  return {
    state: snap?.state,
    count: list.length,
    first: list[0] ? {
      name: list[0].n || list[0].name || list[0].file_name,
      fid: list[0].fid || list[0].file_id,
      cid: list[0].cid,
      size: list[0].s || list[0].size,
    } : null,
  };
}

function summarizeOne15List(result) {
  const list = result?.data || result?.list || [];
  return {
    state: result?.state,
    errno: result?.errno,
    error: result?.error,
    cid: result?.cid,
    count: list.length,
    items: list.map((item) => ({
      name: item.n || item.name,
      cid: one15FolderId(item),
      fid: item.fid,
      pc: item.pc,
      isDir: item.fc === 0 || item.ico === "folder" || item.is_dir === 1 || item.is_dir === true,
      size: item.s || item.size,
    })),
    matches: Array.isArray(result?.matches) ? result.matches.map((item) => ({
      name: item.n || item.name,
      cid: one15FolderId(item),
      fid: item.fid,
      pc: item.pc,
    })) : undefined,
  };
}

function one15FolderId(item) {
  return item?.cid || item?.fid || item?.file_id || item?.id || "";
}
