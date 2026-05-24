import fs from "node:fs";
import { browserProfileDir } from "./config.mjs";
import { getSecret, hasSecret, setSecret } from "./keychain.mjs";
import { acquireProfileLock } from "./profile-lock.mjs";
import { parseShareUrl } from "./util.mjs";

const ONE15_COOKIE_ACCOUNT = "one15.cookies";
const ONE15_COOKIE_KEYS = ["UID", "CID", "SEID", "KID"];
const ONE15_REQUIRED_COOKIE_KEYS = ["UID", "CID", "SEID"];

export async function one15Login({ headless = false } = {}) {
  const { context, page } = await openOne15Context({ headless });
  try {
    await page.goto("https://115.com/", { waitUntil: "domcontentloaded" });
    console.log("已打开 115 登录页。请扫码并在手机上确认登录；检测到登录成功后会自动退出。");
    await waitForOne15Login(page);
    await saveOne15CookiesFromContext(context);
    console.log("115 登录已确认，长期 Cookie 已保存到 macOS Keychain。");
  } finally {
    await context.close();
  }
}

export function one15AuthStatus() {
  const cookies = parseOne15CookieString(getSecret(ONE15_COOKIE_ACCOUNT));
  return {
    cookies: hasSecret(ONE15_COOKIE_ACCOUNT),
    uid: Boolean(cookies.UID),
    cid: Boolean(cookies.CID),
    seid: Boolean(cookies.SEID),
    kid: Boolean(cookies.KID),
  };
}

export async function one15Check({ cid = "0" } = {}) {
  const status = one15AuthStatus();
  if (!status.cookies || !status.uid || !status.cid || !status.seid) {
    return {
      ok: false,
      status,
      error: "115 Cookie 不完整或不存在，请运行 `hive115 115 login` 并扫码。",
    };
  }

  try {
    const result = await one15List({ cid, limit: 1 });
    const list = result?.data || result?.list || [];
    const ok = result?.state === true;
    return {
      ok,
      status,
      list: {
        state: result?.state,
        errno: result?.errno,
        error: result?.error,
        cid: result?.cid,
        count: list.length,
      },
      ...(ok ? {} : { error: result?.error || result?.message || `115 目录检查失败 errno=${result?.errno ?? "unknown"}` }),
    };
  } catch (error) {
    return {
      ok: false,
      status,
      error: String(error?.message || error),
    };
  }
}

export async function one15Snap(shareUrl, { headless = true } = {}) {
  const { shareCode, receiveCode } = parseShareUrl(shareUrl);
  const url = new URL("https://webapi.115.com/share/snap");
  url.searchParams.set("share_code", shareCode);
  url.searchParams.set("receive_code", receiveCode);
  url.searchParams.set("offset", "0");
  url.searchParams.set("limit", "100");
  url.searchParams.set("cid", "0");
  url.searchParams.set("format", "json");
  return one15FetchJson(url, {
    authRequired: false,
    headers: one15BrowserHeaders(),
  });
}

export async function one15Receive(shareUrl, { fileId, cid, headless = true, debug = false }) {
  const { shareCode, receiveCode } = parseShareUrl(shareUrl);
  if (!cid) throw new Error("缺少目标 115 cid，先配置 movieCid/tvCid");

  const appPayload = new URLSearchParams();
  appPayload.set("share_code", shareCode);
  appPayload.set("receive_code", receiveCode);
  appPayload.set("cid", cid);
  const appResult = await one15FetchJson("https://proapi.115.com/android/2.0/share/receive", {
    method: "POST",
    body: appPayload,
    headers: one15AppHeaders(),
  });
  const fallbackPlan = planOne15ReceiveFallback({ appResult, fileId, debug });
  if (fallbackPlan.result) {
    return fallbackPlan.result;
  }

  const webPayload = new URLSearchParams();
  webPayload.set("share_code", shareCode);
  webPayload.set("receive_code", receiveCode);
  webPayload.set("file_id", fileId);
  webPayload.set("cid", cid);
  const webResult = await one15FetchJson("https://webapi.115.com/share/receive", {
    method: "POST",
    body: webPayload,
    headers: one15BrowserHeaders(),
  });
  const result = { method: "webapi/share/receive", fallbackUsed: true, ...webResult };
  if (debug || webResult?.state !== true) {
    result.previousAttempt = { method: "proapi/android/share/receive", ...appResult };
  }
  return result;
}

export function planOne15ReceiveFallback({ appResult, fileId, debug = false }) {
  if (appResult?.state === true) {
    return {
      useWebFallback: false,
      result: { method: "proapi/android/share/receive", ...appResult },
    };
  }
  if (!fileId) {
    return {
      useWebFallback: false,
      result: {
        state: false,
        method: "webapi/share/receive",
        fallbackUsed: false,
        error: "115 share/snap 未返回 fileId，且 Android receive 接口失败，无法调用 webapi/share/receive。请先确认该分享链接仍有效，或重新运行 snap 检查。",
        previousAttempt: { method: "proapi/android/share/receive", ...appResult },
      },
    };
  }
  return { useWebFallback: true, result: null, debug };
}

export async function one15List({ cid = "0", limit = 115, headless = true } = {}) {
  const url = new URL("https://aps.115.com/natsort/files.php");
  url.searchParams.set("aid", "1");
  url.searchParams.set("cid", cid);
  url.searchParams.set("o", "user_ptime");
  url.searchParams.set("asc", "0");
  url.searchParams.set("offset", "0");
  url.searchParams.set("show_dir", "1");
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("natsort", "1");
  url.searchParams.set("record_open_time", "1");
  url.searchParams.set("format", "json");
  return one15FetchJson(url, {
    headers: one15BrowserHeaders(),
  });
}

export async function one15FindFolder(name, { cid = "0", headless = true } = {}) {
  const result = await one15List({ cid, headless });
  const list = result?.data || result?.list || [];
  return {
    ...result,
    matches: list.filter((item) => (item?.n || item?.name || "").trim() === name && isFolder(item)),
  };
}

export async function one15CreateFolder(name, { pid = "0" } = {}) {
  const folderName = String(name || "").trim();
  if (!folderName) throw new Error("缺少 115 文件夹名称");
  const payload = new URLSearchParams();
  payload.set("pid", pid);
  payload.set("cname", folderName);
  return one15FetchJson("https://webapi.115.com/files/add", {
    method: "POST",
    body: payload,
    headers: one15BrowserHeaders(),
  });
}

async function openOne15Context({ headless }) {
  fs.mkdirSync(browserProfileDir, { recursive: true });
  const lock = await acquireProfileLock("one15-browser-profile");
  const { chromium } = await import("playwright-core");
  let context;
  try {
    context = await chromium.launchPersistentContext(browserProfileDir, {
      channel: "chrome",
      headless,
      viewport: { width: 1440, height: 1000 },
    });
    bindLockToContextClose(context, lock);
    const page = context.pages()[0] || await context.newPage();
    return { context, page };
  } catch (error) {
    await lock.release();
    throw error;
  }
}

async function waitForOne15Login(page) {
  const deadline = Date.now() + 5 * 60 * 1000;
  let lastError = "";
  while (Date.now() < deadline) {
    const result = await page.evaluate(async () => {
      try {
        const navResponse = await fetch("https://my.115.com/?ct=ajax&ac=nav&_=1592880717857&js_return=__USER_INFO__", { credentials: "include" });
        const navText = await navResponse.text();
        const navJsonText = navText.replace(/^\s*var\s+__USER_INFO__\s*=\s*/, "").replace(/;\s*$/, "");
        const nav = JSON.parse(navJsonText);

        const url = new URL("https://aps.115.com/natsort/files.php");
        url.searchParams.set("aid", "1");
        url.searchParams.set("cid", "0");
        url.searchParams.set("offset", "0");
        url.searchParams.set("show_dir", "1");
        url.searchParams.set("limit", "1");
        url.searchParams.set("format", "json");
        const response = await fetch(url, { credentials: "include" });
        const files = await response.json();
        return { state: nav?.state === true && files?.state === true, nav, files };
      } catch (error) {
        return { state: false, error: String(error?.message || error) };
      }
    });
    if (result?.state === true) {
      await page.waitForTimeout(5000);
      return;
    }
    lastError = result?.error || result?.message || result?.nav?.error || result?.files?.error || "";
    await page.waitForTimeout(2000);
  }
  throw new Error(`等待 115 登录超时${lastError ? `: ${lastError}` : ""}`);
}

function isFolder(item) {
  return item?.fc === 0 || item?.ico === "folder" || item?.is_dir === 1 || item?.is_dir === true;
}

async function saveOne15CookiesFromContext(context) {
  const cookies = await context.cookies([
    "https://115.com/",
    "https://webapi.115.com/",
    "https://proapi.115.com/",
    "https://aps.115.com/",
    "https://passportapi.115.com/",
  ]);
  const cookieString = buildOne15CookieString(Object.fromEntries(
    cookies
      .filter((cookie) => ONE15_COOKIE_KEYS.includes(cookie.name))
      .map((cookie) => [cookie.name, cookie.value]),
  ));
  const parsed = parseOne15CookieString(cookieString);
  const missing = ONE15_REQUIRED_COOKIE_KEYS.filter((key) => !parsed[key]);
  if (missing.length) {
    throw new Error(`115 登录成功但缺少关键 Cookie: ${missing.join(", ")}`);
  }
  setSecret(ONE15_COOKIE_ACCOUNT, cookieString);
}

export async function one15FetchJson(url, { method = "GET", body, headers = {}, authRequired = true, timeoutMs = 25000 } = {}) {
  const cookieString = getOne15CookieString({ required: authRequired });
  const response = await fetch(url, {
    method,
    headers: {
      ...headers,
      ...(body instanceof URLSearchParams ? { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" } : {}),
      ...(cookieString ? { Cookie: cookieString } : {}),
    },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch (error) {
    throw new Error(`115 返回了非 JSON 响应: HTTP ${response.status} ${text.slice(0, 200)}`);
  }
  if (!response.ok) {
    return { state: false, status: response.status, ...payload };
  }
  return payload;
}

function bindLockToContextClose(context, lock) {
  const originalClose = context.close.bind(context);
  let released = false;
  context.close = async (...args) => {
    try {
      return await originalClose(...args);
    } finally {
      if (!released) {
        released = true;
        await lock.release();
      }
    }
  };
}

function getOne15CookieString({ required }) {
  const cookieString = getSecret(ONE15_COOKIE_ACCOUNT);
  if (!cookieString && required) {
    throw new Error("115 未登录或长期 Cookie 不存在，请先运行 `hive115 115 login` 并扫码。");
  }
  return cookieString;
}

export function parseOne15CookieString(cookieString) {
  const cookies = {};
  for (const part of String(cookieString || "").split(";")) {
    const [rawKey, ...rawValue] = part.trim().split("=");
    const key = rawKey?.trim();
    if (!key) continue;
    cookies[key] = rawValue.join("=");
  }
  return cookies;
}

export function buildOne15CookieString(cookieDict) {
  return ONE15_COOKIE_KEYS
    .map((key) => [key, cookieDict?.[key]])
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([key, value]) => `${key}=${value}`)
    .join("; ");
}

function one15BrowserHeaders() {
  return {
    "Connection": "keep-alive",
    "Accept": "application/json, text/javascript, */*; q=0.01",
    "Origin": "https://115.com",
    "Referer": "https://115.com/",
    "Accept-Language": "zh-CN,zh;q=0.9",
    "X-Requested-With": "XMLHttpRequest",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/62.0.3202.94 Safari/537.36 115Browser/9.1.1",
  };
}

function one15AppHeaders() {
  return {
    "Accept": "application/json, text/plain, */*",
    "Connection": "keep-alive",
    "User-Agent": "Mozilla/5.0 (V2329A; 16; zh;) 115disk/37.0.2",
  };
}
