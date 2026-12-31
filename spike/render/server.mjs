// Temporary: measures whether Chromium fits on a small Render instance (issue 2).
// Opens a fixed list of pages once at startup. It takes no input from visitors.
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { chromium } from "playwright";

const PAGES = [
  "https://www.bing.com/search?q=tallest+building+in+europe",
  "https://lite.duckduckgo.com/lite/?q=tallest+building+in+europe",
  "https://search.brave.com/search?q=tallest+building+in+europe",
  "https://www.mojeek.com/search?q=tallest+building+in+europe",
  "https://en.wikipedia.org/w/index.php?search=tallest+building+in+europe&fulltext=1",
];
const BLOCKED =
  /captcha|unusual traffic|are you a robot|verify you are human|access denied|anomaly/i;

const report = { state: "running", startedAt: new Date().toISOString(), pages: [] };

const readNumber = async (path) => {
  const text = await readFile(path, "utf8").catch(() => "");
  return /^\d+$/.test(text.trim()) ? Number(text) : null;
};
// cgroup v2 first, then v1
const memory = async (v2, v1) => {
  const bytes =
    (await readNumber(`/sys/fs/cgroup/${v2}`)) ?? (await readNumber(`/sys/fs/cgroup/memory/${v1}`));
  return bytes === null ? null : Math.round(bytes / 1024 / 1024);
};
const memoryNow = () => memory("memory.current", "memory.usage_in_bytes");
const memoryPeak = () => memory("memory.peak", "memory.max_usage_in_bytes");

async function visit(browser, url) {
  const started = Date.now();
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  try {
    const page = await context.newPage();
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 40_000 });
    await page.waitForTimeout(4_000); // results are often added by a script
    const text = await page.locator("body").innerText({ timeout: 30_000 });
    const loadedMs = Date.now() - started;
    const image = await page.screenshot({ type: "jpeg", quality: 60, timeout: 60_000 });
    return {
      url,
      status: response?.status() ?? null,
      title: await page.title(),
      textLength: text.length,
      textStart: text.slice(0, 200),
      looksBlocked: BLOCKED.test(text.slice(0, 5000)),
      loadedMs,
      withScreenshotMs: Date.now() - started,
      screenshotKb: Math.round(image.length / 1024),
      memoryMb: await memoryNow(),
    };
  } catch (error) {
    return {
      url,
      error: String(error).split("\n")[0],
      ms: Date.now() - started,
      memoryMb: await memoryNow(),
    };
  } finally {
    await context.close().catch(() => {});
  }
}

async function measure() {
  const started = Date.now();
  report.memoryBeforeMb = await memoryNow();
  report.sandbox = await chromium
    .launch({ chromiumSandbox: true })
    .then((opened) => opened.close())
    .then(
      () => "works",
      (error) => String(error).slice(0, 600),
    );
  const browser = await chromium.launch({ args: ["--disable-dev-shm-usage", "--disable-gpu"] });
  report.launchMs = Date.now() - started;
  for (const url of PAGES) report.pages.push(await visit(browser, url));
  await browser.close();
  report.state = "done";
  report.totalMs = Date.now() - started;
}

createServer(async (request, response) => {
  if (request.url === "/healthz") return response.end("ok");
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify({ ...report, memoryPeakMb: await memoryPeak() }, null, 2));
}).listen(process.env.PORT ?? 3000);

measure()
  .catch((error) => Object.assign(report, { state: "failed", error: String(error).split("\n")[0] }))
  .finally(() => console.log(JSON.stringify(report)));
