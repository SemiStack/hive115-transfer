import fs from "node:fs";
import { spawn } from "node:child_process";
import { hdhiveBrowserProfileDir } from "./config.mjs";
import { getSecret, hasSecret, setSecret } from "./keychain.mjs";
import { acquireProfileLock, withProfileLock } from "./profile-lock.mjs";
import { rankResources } from "./rank.mjs";

const HDHIVE_WEB_COOKIE_ACCOUNT = "hdhive_web.cookies";
const HDHIVE_COOKIE_KEYS = ["token", "refresh_token", "csrf_access_token"];
const HDHIVE_REQUIRED_COOKIE_KEYS = ["token", "refresh_token"];
const USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";
const SHARE_URL_RE = /https?:\/\/(?:115cdn\.com|115\.com)\/s\/[A-Za-z0-9]+(?:\?[^"'<>\s)）\]]*)?/i;

export async function hdhiveWebLogin(config, { headless = false, timeoutMs = 300000 } = {}) {
  const { context, page } = await openHdhiveContext({ headless });
  try {
    await loadSavedCookiesIntoContext(context, config);
    await page.goto(config.hdhive.baseUrl, { waitUntil: "domcontentloaded" });
    if ((await pageHasValidSession(page)) === true) {
      await saveHdhiveCookiesFromContext(context);
      console.log("HDHive Web 登录态已有效，Cookie 已保存到 macOS Keychain。");
      return;
    }

    await page.goto(new URL("/login?redirect=%2F", config.hdhive.baseUrl).toString(), { waitUntil: "domcontentloaded" });
    console.log("已打开 HDHive 登录页。请在窗口里通过 Telegram 登录；检测到登录成功后会自动保存 Cookie 并退出。");
    await waitForHdhiveLogin(page, timeoutMs);
    await saveHdhiveCookiesFromContext(context);
    console.log("HDHive Web 登录已确认，长期 Cookie 已保存到 macOS Keychain。");
  } finally {
    await context.close();
  }
}

export async function hdhiveWebLoginManual(config, { timeoutMs = 600000 } = {}) {
  fs.mkdirSync(hdhiveBrowserProfileDir, { recursive: true });
  const chrome = findChromeExecutable();
  const loginUrl = new URL("/login?redirect=%2F", config.hdhive.baseUrl).toString();
  console.log("即将打开一个普通 Chrome 窗口使用 hive115 专用 profile。");
  console.log("请在该窗口里完成 HDHive / Telegram 登录；登录成功后关闭这个 Chrome 窗口，CLI 会继续保存 Cookie。");
  const lock = await acquireProfileLock("hdhive-browser-profile");
  try {
    await runChromeUntilClosed(chrome, [
      `--user-data-dir=${hdhiveBrowserProfileDir}`,
      "--no-first-run",
      "--new-window",
      loginUrl,
    ], timeoutMs);
  } finally {
    await lock.release();
  }
  await hdhiveWebSaveProfileCookies(config);
  console.log("HDHive Web 登录 Cookie 已从专用 Chrome profile 保存到 macOS Keychain。");
}

export async function hdhiveWebLoginCdp(config, { port = 7116, timeoutMs = 600000 } = {}) {
  return withProfileLock("hdhive-browser-profile", async () => {
    fs.mkdirSync(hdhiveBrowserProfileDir, { recursive: true });
    const chrome = findChromeExecutable();
    const loginUrl = new URL("/login?redirect=%2F", config.hdhive.baseUrl).toString();
    const child = spawn(chrome, [
      `--user-data-dir=${hdhiveBrowserProfileDir}`,
      "--no-first-run",
      "--new-window",
      `--remote-debugging-port=${port}`,
      "--remote-debugging-address=127.0.0.1",
      loginUrl,
    ], { stdio: "ignore" });
    let browser;
    try {
      console.log(`已打开 HDHive 专用登录窗口，profile: ${hdhiveBrowserProfileDir}`);
      console.log("请在该窗口里完成 Telegram 登录；如果这个 profile 已登录 Telegram，通常只需要点击 Log in as。检测到有效登录态后会自动保存。");
      await waitForCdp(port, 15000);
      const { chromium } = await import("playwright-core");
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      const context = browser.contexts()[0];
      if (!context) throw new Error("无法连接到 HDHive 专用 Chrome context");
      const cookies = await waitForValidHdhiveSession(context, timeoutMs, { baseUrl: config.hdhive.baseUrl });
      saveHdhiveCookies(cookies);
      console.log("HDHive Web 登录 Cookie 已保存到 macOS Keychain。");
    } finally {
      await browser?.close().catch(() => {});
      child.kill("SIGTERM");
    }
  });
}

export async function hdhiveWebOpenLogin(config) {
  fs.mkdirSync(hdhiveBrowserProfileDir, { recursive: true });
  const chrome = findChromeExecutable();
  const loginUrl = new URL("/login?redirect=%2F", config.hdhive.baseUrl).toString();
  const lock = await acquireProfileLock("hdhive-browser-profile");
  const child = spawn(chrome, [
    `--user-data-dir=${hdhiveBrowserProfileDir}`,
    "--no-first-run",
    "--new-window",
    loginUrl,
  ], { stdio: "ignore", detached: true });
  if (!child.pid) {
    await lock.release();
    throw new Error("HDHive 登录窗口启动失败：没有取得 Chrome 进程 pid");
  }
  child.unref();
  await lock.transferToPid(child.pid, "HDHive open-login Chrome window");
  return {
    opened: true,
    profileDir: hdhiveBrowserProfileDir,
    url: loginUrl,
    lock: lock.path,
  };
}

export async function hdhiveWebSaveProfileCookies(config = { hdhive: { baseUrl: "https://hdhive.com" } }) {
  const { context } = await openHdhiveContext({ headless: true });
  try {
    const cookies = await waitForValidHdhiveSession(context, 30000, { baseUrl: config.hdhive.baseUrl });
    saveHdhiveCookies(cookies);
  } finally {
    await context.close();
  }
}

export function hdhiveWebAuthStatus() {
  const cookies = parseCookieString(getSecret(HDHIVE_WEB_COOKIE_ACCOUNT));
  return {
    cookies: hasSecret(HDHIVE_WEB_COOKIE_ACCOUNT),
    token: Boolean(cookies.token),
    refreshToken: Boolean(cookies.refresh_token),
    csrf: Boolean(cookies.csrf_access_token),
    profile: fs.existsSync(hdhiveBrowserProfileDir),
  };
}

export async function hdhiveWebCheck(config, { headless = false } = {}) {
  try {
    const result = await hdhiveWebFetchText(config, "/api/public/auth/refresh", {
      method: "POST",
      headers: { "x-skip-auth-refresh": "true" },
      skipRefresh: true,
      authRequired: true,
    });
    return {
      ok: result.response.ok,
      status: result.response.status,
      cookies: hdhiveWebAuthStatus(),
    };
  } catch (error) {
    if (!shouldUseHdhiveBrowserFallback(error)) {
      return {
        ok: false,
        mode: "keychain",
        error: error.message,
        cookies: hdhiveWebAuthStatus(),
      };
    }
    return hdhiveWebCheckBrowser(config, { headless, cause: error });
  }
}

export async function hdhiveWebResolveMedia(config, type, tmdbId, { headless = false } = {}) {
  const url = new URL(`/tmdb/${type}/${tmdbId}`, config.hdhive.baseUrl);
  try {
    const response = await fetch(url, {
      headers: webHeaders(config),
      signal: AbortSignal.timeout(20000),
    });
    const html = await response.text();
    if (!response.ok) throw new Error(`HDHive TMDB 跳转解析失败: HTTP ${response.status}`);
    return mediaPageFromPath(config, type, tmdbId, parseMediaPath(type, html));
  } catch (error) {
    return hdhiveWebResolveMediaBrowser(config, type, tmdbId, { headless, cause: error });
  }
}

export async function hdhiveWebChooseBestResource(config, type, tmdbId, { headless = false, browserFallback = true } = {}) {
  const mediaPage = await hdhiveWebResolveMedia(config, type, tmdbId, { headless });
  let resources = [];
  let source = "html";

  try {
    const html = await hdhiveWebFetchText(config, mediaPage.path);
    resources = extractResourcesFromHtml(html.text);
  } catch (error) {
    if (!browserFallback || !shouldUseHdhiveBrowserFallback(error)) throw error;
  }

  if (!resources.length && browserFallback) {
    source = "browser-dom";
    resources = await hdhiveWebCollectResourceCards(config, mediaPage.url, { headless });
  }

  const one15Resources = resources.filter((resource) => resource.website === "115" || resource.href?.includes("/resource/115/"));
  const ranked = rankResources(one15Resources.length ? one15Resources : resources);
  return {
    mediaPage,
    source,
    resources,
    ranked,
    best: ranked[0] || null,
    one15Only: one15Resources.length > 0,
  };
}

export async function hdhiveWebCollectResourceCards(config, url, { headless = false } = {}) {
  const { context, page } = await openHdhiveContext({ headless });
  try {
    await loadSavedCookiesIntoContext(context, config);
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
    if (page.url().includes("/login")) {
      throw new Error("HDHive Web 登录态失效，请先运行 `hive115 hdhive-web login`");
    }
    const session = await pageHasValidSession(page);
    if (session !== true) {
      throw new Error("HDHive Web 登录态失效，请先运行 `hive115 hdhive-web login-cdp`");
    }
    await page.waitForFunction(() => document.querySelectorAll('a[href*="/resource/"]').length > 0, null, { timeout: 20000 }).catch(() => {});
    const htmlResources = extractResourcesFromHtml(await page.content());
    if (htmlResources.length) {
      await saveHdhiveCookiesFromContext(context);
      return htmlResources;
    }
    const cards = await page.$$eval('a[href*="/resource/"]', (anchors) => {
      return anchors.map((anchor) => ({
        href: anchor.href,
        text: anchor.innerText || anchor.textContent || "",
      }));
    });
    await saveHdhiveCookiesFromContext(context);
    return normalizeCardResources(cards);
  } finally {
    await context.close();
  }
}

export async function hdhiveWebUnlockResource(config, resourceHref, { headless = false, timeoutMs = 45000 } = {}) {
  if (!headless) {
    return hdhiveWebUnlockResourceCdp(config, resourceHref, { timeoutMs });
  }
  const url = new URL(resourceHref, config.hdhive.baseUrl).toString();
  const { context, page } = await openHdhiveContext({ headless });
  try {
    await loadSavedCookiesIntoContext(context, config);
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
    if (page.url().includes("/login")) {
      throw new Error("HDHive Web 登录态失效，请先运行 `hive115 hdhive-web login`");
    }

    const before = await extractShareUrlFromPage(page);
    if (before?.shareUrl) {
      await saveHdhiveCookiesFromContext(context);
      return { resourceUrl: url, shareUrl: before.shareUrl, alreadyUnlocked: true };
    }

    const button = page.getByRole("button", { name: /确定解锁/ }).first();
    if (!(await button.count())) {
      const text = await safeBodyText(page);
      if (/向右滑动完成验证|验证码验证/.test(text)) {
        throw new Error("HDHive 要求人机验证；请用 `hive115 hdhive-web unlock --url ... --headed` 完成一次验证后重试。");
      }
      throw new Error(`资源页没有找到“确定解锁”按钮，也没有可解析的 115 链接: ${url}`);
    }

    await Promise.allSettled([
      page.waitForURL(/115(?:cdn)?\.com\/s\//, { timeout: timeoutMs }),
      button.click(),
    ]);

    const currentUrl = page.url();
    const currentMatch = normalizeShareText(currentUrl).match(SHARE_URL_RE)?.[0];
    if (currentMatch) {
      await saveHdhiveCookiesFromContext(context);
      return { resourceUrl: url, shareUrl: currentMatch, alreadyUnlocked: false, navigated: true };
    }

    await page.waitForTimeout(1500);
    const after = await extractShareUrlFromPage(page);
    if (after?.shareUrl) {
      await saveHdhiveCookiesFromContext(context);
      return { resourceUrl: url, shareUrl: after.shareUrl, alreadyUnlocked: false };
    }

    const text = await safeBodyText(page);
    if (/向右滑动完成验证|验证码验证/.test(text)) {
      throw new Error("HDHive 要求人机验证；请用 `hive115 hdhive-web unlock --url ... --headed` 完成一次验证后重试。");
    }
    throw new Error("解锁后没有捕获到 115 分享链接");
  } finally {
    await context.close();
  }
}

export async function hdhiveWebUnlockResourceCdp(config, resourceHref, { port = 7117, timeoutMs = 45000 } = {}) {
  return withProfileLock("hdhive-browser-profile", async () => {
    const url = new URL(resourceHref, config.hdhive.baseUrl).toString();
    fs.mkdirSync(hdhiveBrowserProfileDir, { recursive: true });
    const chrome = findChromeExecutable();
    const child = spawn(chrome, [
      `--user-data-dir=${hdhiveBrowserProfileDir}`,
      "--no-first-run",
      "--new-window",
      `--remote-debugging-port=${port}`,
      "--remote-debugging-address=127.0.0.1",
      url,
    ], { stdio: "ignore" });
    let browser;
    try {
      await waitForCdp(port, 15000);
      const { chromium } = await import("playwright-core");
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      const context = browser.contexts()[0];
      if (!context) throw new Error("无法连接到 HDHive 资源页 Chrome context");
      await loadSavedCookiesIntoContext(context, config);
      const page = context.pages().find((item) => item.url().startsWith(url)) || context.pages()[0] || await context.newPage();
      if (page.url() === "about:blank") await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(1500);

      if (page.url().includes("/login")) {
        throw new Error("HDHive Web 登录态失效，请先运行 `hive115 hdhive-web login-cdp`");
      }

      const before = await extractShareUrlFromPage(page);
      if (before?.shareUrl) {
        await saveHdhiveCookiesFromContext(context).catch(() => {});
        return { resourceUrl: url, shareUrl: before.shareUrl, alreadyUnlocked: true, mode: "cdp" };
      }

      const button = page.getByRole("button", { name: /确定解锁/ }).first();
      if (await button.count()) {
        await Promise.allSettled([
          page.waitForURL(/115(?:cdn)?\.com\/s\//, { timeout: timeoutMs }),
          button.click(),
        ]);
        const currentUrl = page.url();
        const currentMatch = normalizeShareText(currentUrl).match(SHARE_URL_RE)?.[0];
        if (currentMatch) {
          await saveHdhiveCookiesFromContext(context).catch(() => {});
          return { resourceUrl: url, shareUrl: currentMatch, alreadyUnlocked: false, navigated: true, mode: "cdp" };
        }
        await page.waitForTimeout(1500);
        const after = await extractShareUrlFromPage(page);
        if (after?.shareUrl) {
          await saveHdhiveCookiesFromContext(context).catch(() => {});
          return { resourceUrl: url, shareUrl: after.shareUrl, alreadyUnlocked: false, mode: "cdp" };
        }
      }

      const text = await safeBodyText(page);
      if (/向右滑动完成验证|验证码验证/.test(text)) {
        throw new Error("HDHive 要求人机验证；请在弹出的 HDHive 专用窗口里完成验证后重试。");
      }
      throw new Error(`资源页没有找到“确定解锁”按钮，也没有可解析的 115 链接: ${url}`);
    } finally {
      await browser?.close().catch(() => {});
      child.kill("SIGTERM");
    }
  });
}

async function openHdhiveContext({ headless }) {
  fs.mkdirSync(hdhiveBrowserProfileDir, { recursive: true });
  const lock = await acquireProfileLock("hdhive-browser-profile");
  const { chromium } = await import("playwright-core");
  let context;
  try {
    context = await chromium.launchPersistentContext(hdhiveBrowserProfileDir, {
      channel: "chrome",
      headless,
      viewport: { width: 1440, height: 1000 },
      locale: "zh-CN",
    });
    bindLockToContextClose(context, lock);
    const page = context.pages()[0] || await context.newPage();
    return { context, page };
  } catch (error) {
    await lock.release();
    throw error;
  }
}

async function hdhiveWebResolveMediaBrowser(config, type, tmdbId, { headless, cause } = {}) {
  const targetUrl = new URL(`/tmdb/${type}/${tmdbId}`, config.hdhive.baseUrl).toString();
  const { context, page } = await openHdhiveContext({ headless });
  try {
    await loadSavedCookiesIntoContext(context, config);
    await page.goto(targetUrl, { waitUntil: "domcontentloaded" });
    await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
    if (page.url().includes("/login")) {
      throw new Error("HDHive Web 登录态失效，请先运行 `hive115 hdhive-web login-cdp`");
    }
    const currentPath = new URL(page.url()).pathname;
    const path = parseMediaPath(type, currentPath) || parseMediaPath(type, await page.content());
    await saveHdhiveCookiesFromContext(context).catch(() => {});
    if (path) return mediaPageFromPath(config, type, tmdbId, path);
    const suffix = cause ? `；HTTP fallback 原因: ${cause.message}` : "";
    throw new Error(`无法从 HDHive 浏览器页面解析 ${type}/${tmdbId} 的详情页地址${suffix}`);
  } finally {
    await context.close();
  }
}

async function hdhiveWebCheckBrowser(config, { headless, cause } = {}) {
  try {
    const { context, page } = await openHdhiveContext({ headless });
    try {
      await loadSavedCookiesIntoContext(context, config);
      await page.goto(config.hdhive.baseUrl, { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
      const result = await pageHasValidSession(page);
      if (result === true) {
        await saveHdhiveCookiesFromContext(context).catch(() => {});
      }
      return {
        ok: result === true,
        mode: "browser",
        browserCheck: result,
        fallbackFrom: cause?.message,
        cookies: hdhiveWebAuthStatus(),
      };
    } finally {
      await context.close();
    }
  } catch (browserError) {
    return {
      ok: false,
      mode: "browser",
      error: browserError.message,
      fallbackFrom: cause?.message,
      cookies: hdhiveWebAuthStatus(),
    };
  }
}

function parseMediaPath(type, text) {
  const redirectPath = String(text || "").match(new RegExp(`NEXT_REDIRECT;replace;(\\/${type}\\/[a-f0-9]{32});`))?.[1];
  return redirectPath || String(text || "").match(new RegExp(`\\/${type}\\/[a-f0-9]{32}`))?.[0] || "";
}

function mediaPageFromPath(config, type, tmdbId, path) {
  if (!path) throw new Error(`无法从 HDHive 页面解析 ${type}/${tmdbId} 的详情页地址`);
  const slug = path.split("/").pop();
  return {
    type,
    tmdbId: String(tmdbId),
    slug,
    path,
    url: new URL(path, config.hdhive.baseUrl).toString(),
  };
}

function findChromeExecutable() {
  const candidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error("没有找到 Google Chrome 可执行文件");
  return found;
}

function runChromeUntilClosed(chrome, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(chrome, args, { stdio: "ignore" });
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error("等待手动 Chrome 登录窗口关闭超时"));
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function waitForHdhiveLogin(page, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastStatus = "";
  while (Date.now() < deadline) {
    const result = await pageHasValidSession(page);
    if (result === true) {
      await page.waitForTimeout(1000);
      return;
    }
    lastStatus = result?.status || result?.error || "";
    await page.waitForTimeout(2000);
  }
  throw new Error(`等待 HDHive 登录超时${lastStatus ? `: ${lastStatus}` : ""}`);
}

async function pageHasValidSession(page) {
  try {
    return await page.evaluate(async () => {
      try {
        const response = await fetch("/api/public/auth/refresh", {
          method: "POST",
          credentials: "include",
          headers: { "x-skip-auth-refresh": "true" },
        });
        return response.ok ? true : { status: String(response.status) };
      } catch (error) {
        return { error: String(error?.message || error) };
      }
    });
  } catch (error) {
    return { error: String(error?.message || error) };
  }
}

async function saveHdhiveCookiesFromContext(context) {
  const cookies = await context.cookies(["https://hdhive.com/"]);
  saveHdhiveCookies(cookies);
}

function saveHdhiveCookies(cookies) {
  const cookieDict = Object.fromEntries(
    cookies
      .filter((cookie) => cookie.domain.includes("hdhive.com"))
      .map((cookie) => [cookie.name, cookie.value]),
  );
  const missing = HDHIVE_REQUIRED_COOKIE_KEYS.filter((key) => !cookieDict[key]);
  if (missing.length) {
    throw new Error(`HDHive 登录成功但缺少关键 Cookie: ${missing.join(", ")}`);
  }
  setSecret(HDHIVE_WEB_COOKIE_ACCOUNT, buildCookieString(cookieDict));
}

async function waitForCdp(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`等待 Chrome CDP 端口 ${port} 启动超时`);
}

export async function waitForValidHdhiveSession(context, timeoutMs, {
  baseUrl = "https://hdhive.com",
  pollMs = 1000,
} = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastStatus = "";
  while (Date.now() < deadline) {
    const cookies = await context.cookies([baseUrl]);
    const names = new Set(cookies.filter((cookie) => cookie.domain.includes("hdhive.com") && cookie.value).map((cookie) => cookie.name));
    const missing = HDHIVE_REQUIRED_COOKIE_KEYS.filter((key) => !names.has(key));
    if (missing.length) {
      lastStatus = `缺少 Cookie: ${missing.join(", ")}`;
      await new Promise((resolve) => setTimeout(resolve, pollMs));
      continue;
    }

    const page = await contextPageForSessionCheck(context, baseUrl);
    const result = await pageHasValidSession(page);
    if (result === true) {
      return context.cookies([baseUrl]);
    }
    lastStatus = result?.status || result?.error || "登录态无效";
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  throw new Error(`等待 HDHive Web 有效登录态超时${lastStatus ? `: ${lastStatus}` : ""}`);
}

async function contextPageForSessionCheck(context, baseUrl) {
  const page = context.pages()[0] || await context.newPage();
  const currentUrl = typeof page.url === "function" ? page.url() : "";
  if ((!currentUrl || currentUrl === "about:blank") && typeof page.goto === "function") {
    await page.goto(baseUrl, { waitUntil: "domcontentloaded" }).catch(() => {});
  }
  return page;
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

async function loadSavedCookiesIntoContext(context, config) {
  const cookieString = getSecret(HDHIVE_WEB_COOKIE_ACCOUNT);
  if (!cookieString) return;
  const cookies = parseCookieString(cookieString);
  await context.addCookies(Object.entries(cookies).map(([name, value]) => ({
    name,
    value,
    domain: new URL(config.hdhive.baseUrl).hostname,
    path: "/",
    secure: true,
    sameSite: "Lax",
  })));
}

async function hdhiveWebFetchText(config, input, { method = "GET", body, headers = {}, authRequired = true, skipRefresh = false } = {}) {
  const url = new URL(input, config.hdhive.baseUrl);
  const cookieString = getSecret(HDHIVE_WEB_COOKIE_ACCOUNT);
  if (!cookieString && authRequired) {
    throw new Error("HDHive Web 未登录，请先运行 `hive115 hdhive-web login-cdp`。");
  }
  const response = await fetch(url, {
    method,
    headers: {
      ...webHeaders(config),
      ...(cookieString ? { Cookie: cookieString } : {}),
      ...csrfHeader(cookieString, method),
      ...headers,
    },
    body,
    signal: AbortSignal.timeout(25000),
  });
  mergeSetCookieHeader(response, cookieString);
  if (response.status === 401 && !skipRefresh) {
    await refreshHdhiveWebSession(config);
    return hdhiveWebFetchText(config, input, { method, body, headers, authRequired, skipRefresh: true });
  }
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`HDHive Web 请求失败: HTTP ${response.status} ${text.slice(0, 180)}`);
  }
  return { response, text };
}

export function shouldUseHdhiveBrowserFallback(error) {
  const message = String(error?.message || error || "");
  return !/HDHive Web 未登录|请先运行 `hive115 hdhive-web login-cdp`/.test(message);
}

async function refreshHdhiveWebSession(config) {
  await hdhiveWebFetchText(config, "/api/public/auth/refresh", {
    method: "POST",
    headers: { "x-skip-auth-refresh": "true" },
    skipRefresh: true,
  });
}

function webHeaders(config) {
  return {
    "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.7",
    "User-Agent": USER_AGENT,
    "Referer": config.hdhive.baseUrl,
  };
}

function csrfHeader(cookieString, method) {
  if (method.toUpperCase() === "GET") return {};
  const csrf = parseCookieString(cookieString).csrf_access_token;
  return csrf ? { "X-CSRF-TOKEN": csrf } : {};
}

function mergeSetCookieHeader(response, previousCookieString) {
  const setCookies = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : splitSetCookieHeader(response.headers.get("set-cookie") || "");
  if (!setCookies.length) return;

  const cookies = parseCookieString(previousCookieString);
  for (const header of setCookies) {
    const [pair] = header.split(";");
    const eq = pair.indexOf("=");
    if (eq === -1) continue;
    const key = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1);
    if (!key) continue;
    if (value) cookies[key] = value;
    else delete cookies[key];
  }
  if (cookies.refresh_token || cookies.token) {
    setSecret(HDHIVE_WEB_COOKIE_ACCOUNT, buildCookieString(cookies));
  }
}

function splitSetCookieHeader(value) {
  if (!value) return [];
  return value.split(/,(?=\s*[^;,]+=)/g).map((item) => item.trim()).filter(Boolean);
}

function extractResourcesFromHtml(html) {
  const text = extractNextFlightText(html);
  const resources = [];
  const seen = new Set();
  let index = 0;
  while (true) {
    index = text.indexOf("\"share_size\"", index);
    if (index === -1) break;
    const objectText = findEnclosingJsonObject(text, index);
    index += 12;
    if (!objectText) continue;
    try {
      const resource = normalizeResource(JSON.parse(objectText));
      if (!resource.slug || seen.has(resource.slug)) continue;
      seen.add(resource.slug);
      resources.push(resource);
    } catch {
      continue;
    }
  }
  return resources;
}

function extractNextFlightText(html) {
  const chunks = [];
  for (const match of html.matchAll(/self\.__next_f\.push\((\[.*?\])\)<\/script>/gs)) {
    try {
      const payload = JSON.parse(match[1]);
      for (const item of payload) {
        if (typeof item === "string") chunks.push(item);
      }
    } catch {
      continue;
    }
  }
  return normalizeShareText(chunks.join("\n"));
}

function findEnclosingJsonObject(text, index) {
  const min = Math.max(0, index - 8000);
  for (let start = index; start >= min; start -= 1) {
    if (text[start] !== "{") continue;
    const end = findJsonObjectEnd(text, start);
    if (end > index) return text.slice(start, end + 1);
  }
  return "";
}

function findJsonObjectEnd(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === "\"") {
        inString = false;
      }
      continue;
    }
    if (char === "\"") inString = true;
    if (char === "{") depth += 1;
    if (char === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function normalizeCardResources(cards) {
  const seen = new Set();
  return cards
    .map((card) => {
      const match = card.href.match(/\/resource\/(?:(115|189)\/)?([a-f0-9]{32})/);
      if (!match) return null;
      const text = cleanText(card.text);
      const slug = match[2];
      const website = match[1] || (text.includes("115") ? "115" : "unknown");
      return normalizeResource({
        slug,
        website,
        href: card.href,
        title: firstMeaningfulLine(text),
        remark: text,
        share_size: extractSize(text),
        video_resolution: extractMatches(text, /\b(?:480P|720P|1080P|2K|4K|8K|2160P)\b/gi),
        source: extractMatches(text, /\b(?:REMUX|BluRay|Blu-ray|BDRip|WEB-DL|WEBRip|HDTV|ISO)\b|蓝光原盘/gi),
        subtitle_language: extractMatches(text, /简中|繁中|中字|中文|简英|繁英|内封|外挂/gi),
      });
    })
    .filter(Boolean)
    .filter((resource) => {
      if (seen.has(resource.slug)) return false;
      seen.add(resource.slug);
      return true;
    });
}

function normalizeResource(resource) {
  const href = resource.href || resource.full_url || resource.resource_url || resource.url_path || resource.path;
  const route = resource.website === "115" ? `/resource/115/${resource.slug}` : `/resource/${resource.slug}`;
  return {
    ...resource,
    href: href?.startsWith("http") ? href : route,
    website: resource.website || (href?.includes("/resource/115/") ? "115" : "unknown"),
    title: resource.title || resource.name || resource.remark || resource.raw_text || "",
    description: resource.description || resource.remark || resource.raw_text || "",
  };
}

async function extractShareUrlFromPage(page) {
  const [links, text] = await Promise.all([
    page.$$eval("a[href]", (anchors) => anchors.map((anchor) => anchor.href)).catch(() => []),
    safeBodyText(page),
  ]);
  const combined = `${links.join("\n")}\n${text}`;
  const shareUrl = extractShareUrlFromText(combined);
  return shareUrl ? { shareUrl } : null;
}

function extractShareUrlFromText(input) {
  const text = normalizeShareText(input);
  const url = text.match(SHARE_URL_RE)?.[0];
  if (!url) return "";
  if (/[?&](password|pwd)=/i.test(url)) return url;
  const nearby = text.slice(Math.max(0, text.indexOf(url) - 100), text.indexOf(url) + url.length + 160);
  const code = nearby.match(/(?:访问码|提取码|密码|accessCode|access_code)[：:\s"']*([A-Za-z0-9]{2,16})/i)?.[1];
  if (!code) return url;
  const parsed = new URL(url);
  parsed.searchParams.set("password", code);
  return parsed.toString();
}

function normalizeShareText(input) {
  return String(input || "")
    .replace(/\\u0026/g, "&")
    .replace(/&amp;/g, "&")
    .replace(/\\\//g, "/")
    .replace(/\\"/g, "\"");
}

async function safeBodyText(page) {
  try {
    return await page.locator("body").innerText({ timeout: 3000 });
  } catch {
    return "";
  }
}

function parseCookieString(cookieString) {
  const cookies = {};
  for (const part of String(cookieString || "").split(";")) {
    const [rawKey, ...rawValue] = part.trim().split("=");
    const key = rawKey?.trim();
    if (!key) continue;
    cookies[key] = rawValue.join("=");
  }
  return cookies;
}

function buildCookieString(cookieDict) {
  const entries = [];
  for (const key of HDHIVE_COOKIE_KEYS) {
    if (cookieDict[key]) entries.push([key, cookieDict[key]]);
  }
  for (const [key, value] of Object.entries(cookieDict || {})) {
    if (!HDHIVE_COOKIE_KEYS.includes(key) && value) entries.push([key, value]);
  }
  return entries.map(([key, value]) => `${key}=${value}`).join("; ");
}

function cleanText(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function firstMeaningfulLine(text) {
  return String(text || "").split(/\n| {2,}/).map((line) => line.trim()).find(Boolean) || String(text || "").slice(0, 120);
}

function extractSize(text) {
  return String(text || "").match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB|T|G|M)\b/i)?.[0] || "";
}

function extractMatches(text, regex) {
  return [...new Set([...String(text || "").matchAll(regex)].map((match) => match[0]))];
}
