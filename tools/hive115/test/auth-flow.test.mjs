import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { shouldUseHdhiveBrowserFallback, waitForValidHdhiveSession } from "../src/hdhive-web.mjs";
import { acquireProfileLock } from "../src/profile-lock.mjs";
import { one15FetchJson, planOne15ReceiveFallback } from "../src/one15-web.mjs";

test("HDHive CDP login waits for a validated session instead of cookie names only", async () => {
  let checks = 0;
  const cookies = [
    { domain: ".hdhive.com", name: "token", value: "stale-token" },
    { domain: ".hdhive.com", name: "refresh_token", value: "stale-refresh" },
  ];
  const page = {
    url: () => "https://hdhive.com/login?redirect=%2F",
    evaluate: async () => {
      checks += 1;
      return checks === 1 ? { status: "401" } : true;
    },
    waitForTimeout: async () => {},
  };
  const context = {
    cookies: async () => cookies,
    pages: () => [page],
  };

  const result = await waitForValidHdhiveSession(context, 1000, {
    baseUrl: "https://hdhive.com",
    pollMs: 0,
  });

  assert.equal(result, cookies);
  assert.equal(checks, 2);
});

test("profile locks reject concurrent use and can be released", async () => {
  const lockDir = fs.mkdtempSync(path.join(os.tmpdir(), "hive115-lock-test-"));
  const first = await acquireProfileLock("hdhive-browser-profile", {
    lockDir,
    timeoutMs: 50,
    pollMs: 5,
  });

  await assert.rejects(
    () => acquireProfileLock("hdhive-browser-profile", {
      lockDir,
      timeoutMs: 25,
      pollMs: 5,
    }),
    /profile.*正在使用|lock/i,
  );

  await first.release();
  const second = await acquireProfileLock("hdhive-browser-profile", {
    lockDir,
    timeoutMs: 50,
    pollMs: 5,
  });
  await second.release();
});

test("115 fetch helper passes an abort signal to network requests", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, options = {}) => {
    assert.ok(options.signal, "expected fetch to receive an AbortSignal");
    return new Response(JSON.stringify({ state: true }), { status: 200 });
  };
  try {
    assert.deepEqual(
      await one15FetchJson("https://webapi.115.com/example", {
        authRequired: false,
        timeoutMs: 1234,
      }),
      { state: true },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("115 receive planning fails clearly when app receive fails and fileId is unavailable", () => {
  const decision = planOne15ReceiveFallback({
    appResult: { state: false, error: "请重新登录" },
    fileId: "",
    debug: false,
  });

  assert.equal(decision.useWebFallback, false);
  assert.match(decision.result.error, /fileId/);
  assert.equal(decision.result.method, "webapi/share/receive");
  assert.equal(decision.result.previousAttempt.error, "请重新登录");
});

test("HDHive browser fallback is skipped when no web credentials are saved", () => {
  assert.equal(
    shouldUseHdhiveBrowserFallback(new Error("HDHive Web 未登录，请先运行 `hive115 hdhive-web login-cdp`。")),
    false,
  );
  assert.equal(
    shouldUseHdhiveBrowserFallback(new Error("HDHive TMDB 跳转解析失败: HTTP 403")),
    true,
  );
});
