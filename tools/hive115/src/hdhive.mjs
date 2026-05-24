import { browserFetchJson } from "./browser-fetch.mjs";
import { getSecret, setSecret } from "./keychain.mjs";
import { rankResources } from "./rank.mjs";
import { searchTmdbWebsite } from "./tmdb.mjs";
import { execFile } from "node:child_process";
import http from "node:http";

const ACCESS_ACCOUNT = "hdhive_access_token";
const REFRESH_ACCOUNT = "hdhive_refresh_token";
const SECRET_ACCOUNT = "hdhive_app_secret";

export function hdhiveAuthorizeUrl(config, state = crypto.randomUUID()) {
  const url = new URL("/openapi/authorize", config.hdhive.baseUrl);
  url.searchParams.set("client_id", config.hdhive.clientId);
  url.searchParams.set("redirect_uri", config.hdhive.redirectUri);
  url.searchParams.set("scope", config.hdhive.scope);
  url.searchParams.set("state", state);
  url.searchParams.set("response_mode", "redirect");
  return { url: url.toString(), state };
}

export async function exchangeHdhiveCode(config, code) {
  const data = await hdhivePublicPost(config, "/api/public/openapi/oauth/token", {
    grant_type: "authorization_code",
    code,
    redirect_uri: config.hdhive.redirectUri,
  });
  saveHdhiveTokens(data.data);
  return data;
}

export async function hdhiveLoginInteractive(config, { openBrowser = true, timeoutMs = 180000 } = {}) {
  const redirect = new URL(config.hdhive.redirectUri);
  if (!["127.0.0.1", "localhost"].includes(redirect.hostname)) {
    throw new Error(`当前回调地址不是本地地址，无法启动本地监听: ${config.hdhive.redirectUri}`);
  }
  const port = Number(redirect.port || 80);
  const path = redirect.pathname || "/";
  const { url, state } = hdhiveAuthorizeUrl(config);

  let server;
  const done = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("等待 HDHive OAuth 回调超时"));
      server?.close();
    }, timeoutMs);

    server = http.createServer(async (request, response) => {
      try {
        const callbackUrl = new URL(request.url || "/", config.hdhive.redirectUri);
        if (callbackUrl.pathname !== path) {
          response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
          response.end("not found");
          return;
        }
        const callbackState = callbackUrl.searchParams.get("state");
        const code = callbackUrl.searchParams.get("code");
        const error = callbackUrl.searchParams.get("error") || callbackUrl.searchParams.get("message");
        if (callbackState !== state) throw new Error("HDHive OAuth state 不匹配");
        if (error) throw new Error(`HDHive OAuth 返回错误: ${error}`);
        if (!code) throw new Error("HDHive OAuth 回调缺少 code");
        const result = await exchangeHdhiveCode(config, code);
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        response.end("<!doctype html><meta charset=\"utf-8\"><title>hive115</title><body>HDHive 授权已完成，可以关闭此页面。</body>");
        clearTimeout(timer);
        server.close();
        resolve(result);
      } catch (error) {
        response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
        response.end(String(error?.message || error));
        clearTimeout(timer);
        server.close();
        reject(error);
      }
    });

    server.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });

  await new Promise((resolve, reject) => {
    server.listen(port, redirect.hostname, resolve);
    server.on("error", reject);
  });

  if (openBrowser) execFile("/usr/bin/open", [url], () => {});
  return { url, result: await done };
}

export async function getPublicIp() {
  const response = await fetch("https://api.ipify.org", { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`获取公网 IP 失败: HTTP ${response.status}`);
  return (await response.text()).trim();
}

export async function refreshHdhiveToken(config) {
  const refreshToken = getSecret(REFRESH_ACCOUNT);
  if (!refreshToken) throw new Error("Keychain 中没有 HDHive refresh token，请先授权");
  const data = await hdhivePublicPost(config, "/api/public/openapi/oauth/refresh", {
    refresh_token: refreshToken,
  });
  saveHdhiveTokens(data.data);
  return data;
}

export async function pingHdhive(config) {
  return hdhivePublicGet(config, "/api/open/ping");
}

export async function searchTmdb(config, query, type = "movie") {
  const path = type === "tv" ? "/go-api/proxy/tmdb/3/search/tv" : "/go-api/proxy/tmdb/3/search/movie";
  const url = new URL(path, config.hdhive.baseUrl);
  url.searchParams.set("query", query);
  url.searchParams.set("language", "zh-CN");
  url.searchParams.set("page", "1");
  try {
    const data = await fetchJson(url, {});
    const results = data?.data?.results || data?.results || [];
    if (results.length) return results;
  } catch (error) {
    if (!isLoginRequired(error)) throw error;
  }
  return searchTmdbWebsite(query, type);
}

export async function getResources(config, type, tmdbId) {
  return hdhiveAuthed(config, `/api/open/resources/${type}/${tmdbId}`);
}

export async function unlockResources(config, slugs) {
  return hdhiveAuthed(config, "/api/open/resources/unlock", {
    method: "POST",
    body: JSON.stringify(Array.isArray(slugs) ? { slugs } : { slug: slugs }),
  });
}

export async function chooseBestResource(config, type, tmdbId) {
  const resourcesResponse = await getResources(config, type, tmdbId);
  const resources = resourcesResponse.data || [];
  const ranked = rankResources(resources);
  return {
    resourcesResponse,
    ranked,
    best: ranked[0] || null,
  };
}

export function setHdhiveAppSecret(secret) {
  setSecret(SECRET_ACCOUNT, secret);
}

export function hdhiveAuthStatus() {
  return {
    appSecret: Boolean(getSecret(SECRET_ACCOUNT)),
    accessToken: Boolean(getSecret(ACCESS_ACCOUNT)),
    refreshToken: Boolean(getSecret(REFRESH_ACCOUNT)),
  };
}

function saveHdhiveTokens(data) {
  if (data?.access_token) setSecret(ACCESS_ACCOUNT, data.access_token);
  if (data?.refresh_token) setSecret(REFRESH_ACCOUNT, data.refresh_token);
}

async function hdhivePublicPost(config, path, body) {
  const secret = getSecret(SECRET_ACCOUNT);
  if (!secret) throw new Error("Keychain 中没有 HDHive app secret");
  return fetchJson(new URL(path, config.hdhive.baseUrl), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": secret,
    },
    body: JSON.stringify(body),
  });
}

async function hdhivePublicGet(config, path) {
  const secret = getSecret(SECRET_ACCOUNT);
  if (!secret) throw new Error("Keychain 中没有 HDHive app secret");
  return fetchJson(new URL(path, config.hdhive.baseUrl), {
    headers: {
      "x-api-key": secret,
    },
  });
}

async function hdhiveAuthed(config, path, options = {}) {
  const secret = getSecret(SECRET_ACCOUNT);
  const accessToken = getSecret(ACCESS_ACCOUNT);
  if (!secret) throw new Error("Keychain 中没有 HDHive app secret");
  if (!accessToken) throw new Error("Keychain 中没有 HDHive access token，请先授权");
  const run = () => fetchJson(new URL(path, config.hdhive.baseUrl), {
    method: options.method || "GET",
    headers: {
      "content-type": "application/json",
      "x-api-key": secret,
      "authorization": `Bearer ${getSecret(ACCESS_ACCOUNT)}`,
      ...(options.headers || {}),
    },
    body: options.body,
  });
  try {
    return await run();
  } catch (error) {
    if (error.code !== "OPENAPI_REFRESH_REQUIRED") throw error;
    await refreshHdhiveToken(config);
    return run();
  }
}

async function fetchJson(url, options) {
  const requestOptions = {
    ...options,
    headers: {
      "user-agent": "hive115/0.1 (+local automation)",
      ...(options.headers || {}),
    },
  };
  let response;
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      response = await fetch(url, {
        ...requestOptions,
        signal: AbortSignal.timeout(15000),
      });
      break;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
  if (!response) {
    const result = await browserFetchJson(url, requestOptions);
    return assertJsonResponse(result.response, result.data);
  }
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    const error = new Error(`非 JSON 响应: ${response.status} ${text.slice(0, 200)}`);
    error.code = String(response.status);
    error.status = response.status;
    throw error;
  }
  return assertJsonResponse(response, data);
}

function assertJsonResponse(response, data) {
  if (!response.ok || data?.success === false) {
    const error = new Error(data?.description || data?.message || `HTTP ${response.status}`);
    error.code = data?.code || String(response.status);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

function isLoginRequired(error) {
  return error?.status === 401
    || error?.status === 403
    || error?.code === "401"
    || error?.code === "403"
    || String(error?.message || error).includes("请先登录");
}
