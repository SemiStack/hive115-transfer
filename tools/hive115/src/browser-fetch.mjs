export async function browserFetchJson(url, options = {}) {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
  });
  try {
    const page = await browser.newPage();
    const origin = new URL(url).origin;
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    const result = await page.evaluate(async ({ url, method, headers, body }) => {
      const response = await fetch(url, {
        method,
        headers,
        body,
        credentials: "include",
      });
      return {
        ok: response.ok,
        status: response.status,
        text: await response.text(),
      };
    }, {
      url: url.toString(),
      method: options.method || "GET",
      headers: options.headers || {},
      body: options.body || undefined,
    });
    let data;
    try {
      data = result.text ? JSON.parse(result.text) : null;
    } catch {
      throw new Error(`浏览器 fetch 非 JSON 响应: ${result.status} ${result.text.slice(0, 200)}`);
    }
    return { response: result, data };
  } finally {
    await browser.close();
  }
}
