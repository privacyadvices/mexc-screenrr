import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  createJournalAiUnavailableFixture,
  createJournalEmptyFixture,
  createKlinesFixture,
  createPerformersFixture,
  createScreenerFixture,
  createSpaghettiFixture,
  createTradeChartFixture,
} from "./fixtures.mjs";

const KNOWN_PLAYWRIGHT_PATHS = [
  "/Users/ishara/teamwork_projects/slideshow_webapp/node_modules/playwright-core/index.mjs",
  "/Users/ishara/.npm/_npx/ac56acf9ae97d38a/node_modules/playwright/index.mjs",
  "/Users/ishara/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs",
];

function safeReaddir(dirPath) {
  try {
    return fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
}

function fileExists(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function discoverPlaywrightPaths() {
  const candidates = [];
  const seen = new Set();
  const addCandidate = (p) => {
    if (!p) return;
    const resolved = path.resolve(p);
    if (!seen.has(resolved) && fileExists(resolved)) {
      seen.add(resolved);
      candidates.push(resolved);
    }
  };

  if (process.env.PLAYWRIGHT_MODULE_PATH) {
    addCandidate(process.env.PLAYWRIGHT_MODULE_PATH);
  }

  if (process.env.NODE_PATH) {
    for (const dir of process.env.NODE_PATH.split(path.delimiter).filter(Boolean)) {
      addCandidate(path.join(dir, "playwright", "index.mjs"));
      addCandidate(path.join(dir, "playwright-core", "index.mjs"));
    }
  }

  addCandidate(path.join(process.cwd(), "node_modules", "playwright", "index.mjs"));
  addCandidate(path.join(process.cwd(), "node_modules", "playwright-core", "index.mjs"));

  for (const p of KNOWN_PLAYWRIGHT_PATHS) {
    addCandidate(p);
  }

  const home = os.homedir();
  const npxRoot = path.join(home, ".npm", "_npx");
  for (const entry of safeReaddir(npxRoot)) {
    if (!entry.isDirectory()) continue;
    addCandidate(path.join(npxRoot, entry.name, "node_modules", "playwright", "index.mjs"));
    addCandidate(path.join(npxRoot, entry.name, "node_modules", "playwright-core", "index.mjs"));
  }

  const linksRoot = path.join(home, "Library", "Caches", "ms-playwright", ".links");
  for (const entry of safeReaddir(linksRoot)) {
    const linkPath = path.join(linksRoot, entry.name);
    addCandidate(path.join(linkPath, "index.mjs"));
    addCandidate(path.join(linkPath, "node_modules", "playwright", "index.mjs"));
    addCandidate(path.join(linkPath, "node_modules", "playwright-core", "index.mjs"));
  }

  return candidates;
}

export function discoverChromiumExecutables() {
  const executables = [];
  const seen = new Set();
  const addExec = (p) => {
    if (!p) return;
    const resolved = path.resolve(p);
    if (!seen.has(resolved) && fileExists(resolved)) {
      seen.add(resolved);
      executables.push(resolved);
    }
  };

  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    addExec(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH);
  }

  addExec("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
  addExec("/Applications/Chromium.app/Contents/MacOS/Chromium");

  const msPlaywrightDir = path.join(os.homedir(), "Library", "Caches", "ms-playwright");
  for (const entry of safeReaddir(msPlaywrightDir)) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(msPlaywrightDir, entry.name);
    if (entry.name.startsWith("chromium-")) {
      addExec(path.join(dir, "chrome-mac-arm64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"));
      addExec(path.join(dir, "chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"));
    }
    if (entry.name.startsWith("chromium_headless_shell-")) {
      addExec(path.join(dir, "chrome-headless-shell-mac-arm64", "chrome-headless-shell"));
      addExec(path.join(dir, "chrome-headless-shell-mac-x64", "chrome-headless-shell"));
    }
  }

  return executables;
}

export async function loadPlaywrightModule() {
  const candidates = discoverPlaywrightPaths();
  if (candidates.length === 0) {
    throw new Error(
      "No Playwright module found. Set PLAYWRIGHT_MODULE_PATH or install playwright/playwright-core.",
    );
  }

  const errors = [];
  for (const modPath of candidates) {
    try {
      const mod = await import(pathToFileURL(modPath).href);
      const chromium = mod.chromium ?? mod.default?.chromium;
      if (chromium && typeof chromium.launch === "function") {
        return { chromium, modulePath: modPath };
      }
    } catch (err) {
      errors.push(`${modPath}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  throw new Error(`Failed to import Playwright from candidates:\n${errors.join("\n")}`);
}

export async function launchHeadlessBrowser() {
  const candidates = discoverPlaywrightPaths();
  const executables = discoverChromiumExecutables();
  const attemptErrors = [];

  for (const modPath of candidates) {
    let mod;
    try {
      mod = await import(pathToFileURL(modPath).href);
    } catch (err) {
      attemptErrors.push(`${modPath} import error: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }

    const chromium = mod.chromium ?? mod.default?.chromium;
    if (!chromium || typeof chromium.launch !== "function") continue;

    try {
      const browser = await chromium.launch({
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"],
      });
      return {
        browser,
        modulePath: modPath,
        executablePath: "bundled",
        version: browser.version(),
      };
    } catch (defaultErr) {
      attemptErrors.push(`${modPath} default launch: ${defaultErr instanceof Error ? defaultErr.message : String(defaultErr)}`);
    }

    for (const execPath of executables) {
      try {
        const browser = await chromium.launch({
          headless: true,
          executablePath: execPath,
          args: ["--no-sandbox", "--disable-dev-shm-usage"],
        });
        return {
          browser,
          modulePath: modPath,
          executablePath: execPath,
          version: browser.version(),
        };
      } catch (execErr) {
        attemptErrors.push(`${modPath} (${execPath}): ${execErr instanceof Error ? execErr.message : String(execErr)}`);
      }
    }
  }

  throw new Error(`Failed to launch headless Chromium:\n${attemptErrors.join("\n")}`);
}

function isExpectedExternalNoise(text) {
  return (
    /tradingview\.com/i.test(text) ||
    /wss?:\/\/(contract\.mexc|stream\.bybit|fx-ws\.gateio|fstream\.binance|api\.hyperliquid)/i.test(text) ||
    /coingecko\.com/i.test(text) ||
    /ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_TIMED_OUT|ERR_INTERNET_DISCONNECTED/i.test(text)
  );
}

function matchesPatternList(text, patterns) {
  for (const pattern of patterns) {
    if (typeof pattern === "string" && text.includes(pattern)) return true;
    if (pattern instanceof RegExp && pattern.test(text)) return true;
  }
  return false;
}

let activeRunTimeoutMs = 30_000;
const activeTrackedContexts = new Set();

export function configureRunContextTracker(timeoutMs) {
  activeRunTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 30_000;
}

export async function cleanupTrackedContexts() {
  const closers = Array.from(activeTrackedContexts);
  activeTrackedContexts.clear();
  await Promise.allSettled(closers.map((fn) => fn()));
}

export async function createIsolatedPage(browser, options = {}) {
  const viewport = options.viewport ?? { width: 1440, height: 900 };
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
    ? options.timeoutMs
    : activeRunTimeoutMs;
  const context = await browser.newContext({ viewport });

  let closed = false;
  const closeSession = async () => {
    if (closed) return;
    closed = true;
    activeTrackedContexts.delete(closeSession);
    await context.close().catch(() => {});
  };
  activeTrackedContexts.add(closeSession);
  if (typeof options.registerCleanup === "function") {
    options.registerCleanup(closeSession);
  }

  if (options.initialLocalStorage && typeof options.initialLocalStorage === "object") {
    const entries = options.initialLocalStorage;
    await context.addInitScript((seed) => {
      try {
        if (!window.sessionStorage.getItem("__e2e_ls_seeded")) {
          for (const [k, v] of Object.entries(seed)) {
            window.localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v));
          }
          window.sessionStorage.setItem("__e2e_ls_seeded", "1");
        }
      } catch {
        // Ignore non-origin pages like about:blank
      }
    }, entries);
  }

  const page = await context.newPage();
  page.setDefaultTimeout(timeoutMs);
  page.setDefaultNavigationTimeout(timeoutMs);
  const pageErrors = [];
  const consoleErrors = [];
  const consoleWarnings = [];
  const allowConsolePatterns = options.allowConsolePatterns ?? [];
  const ignoreExternalErrors = Boolean(options.ignoreExternalErrors);

  page.on("pageerror", (err) => {
    const msg = err instanceof Error ? err.stack || err.message : String(err);
    if (!matchesPatternList(msg, allowConsolePatterns)) {
      pageErrors.push(msg);
    }
  });

  page.on("console", (msg) => {
    const type = msg.type();
    const text = msg.text();
    if (type === "error") {
      if (matchesPatternList(text, allowConsolePatterns)) return;
      if (ignoreExternalErrors && isExpectedExternalNoise(text)) return;
      consoleErrors.push(text);
    } else if (type === "warning") {
      if (/incorrect use of <label for=|form field.*id|name.*attribute|autocomplete/i.test(text)) {
        consoleWarnings.push(text);
      }
    }
  });

  return {
    context,
    page,
    pageErrors,
    consoleErrors,
    consoleWarnings,
    assertClean(label = "page") {
      if (pageErrors.length > 0 || consoleErrors.length > 0) {
        const details = [
          ...pageErrors.map((e) => `[pageerror] ${e}`),
          ...consoleErrors.map((e) => `[console.error] ${e}`),
        ].join("\n");
        throw new Error(`Unexpected runtime errors on ${label}:\n${details}`);
      }
    },
    assertNoA11yFormWarnings(label = "page") {
      if (consoleWarnings.length > 0) {
        throw new Error(`Form accessibility console warnings on ${label}:\n${consoleWarnings.join("\n")}`);
      }
    },
    async close() {
      await closeSession();
    },
  };
}

export async function installApiMocks(page, overrides = {}) {
  if (overrides.mockWebSocket !== false) {
    await page.addInitScript(() => {
      const NativeWebSocket = window.WebSocket;
      class MockExchangeWebSocket {
        static CONNECTING = 0;
        static OPEN = 1;
        static CLOSING = 2;
        static CLOSED = 3;

        constructor(url, protocols) {
          const urlStr = String(url);
          if (/^wss?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(urlStr)) {
            return new NativeWebSocket(url, protocols);
          }
          this.url = urlStr;
          this.readyState = 0;
          this.bufferedAmount = 0;
          this.extensions = "";
          this.protocol = "";
          this.binaryType = "blob";
          this.onopen = null;
          this.onmessage = null;
          this.onerror = null;
          this.onclose = null;
          this._listeners = { open: [], message: [], error: [], close: [] };
          window.__e2eMockWsCount = (window.__e2eMockWsCount || 0) + 1;

          setTimeout(() => {
            if (this.readyState !== 0) return;
            this.readyState = 1;
            const evt = new Event("open");
            if (typeof this.onopen === "function") this.onopen(evt);
            for (const fn of this._listeners.open) fn(evt);
          }, 10);
        }

        addEventListener(type, fn) {
          if (this._listeners[type] && typeof fn === "function") {
            this._listeners[type].push(fn);
          }
        }

        removeEventListener(type, fn) {
          if (this._listeners[type]) {
            this._listeners[type] = this._listeners[type].filter((item) => item !== fn);
          }
        }

        send() {}

        close() {
          if (this.readyState === 3) return;
          this.readyState = 3;
          const evt = new Event("close");
          if (typeof this.onclose === "function") this.onclose(evt);
          for (const fn of this._listeners.close) fn(evt);
        }
      }
      window.WebSocket = MockExchangeWebSocket;
    });
  }

  await page.route("https://s.tradingview.com/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: "<!doctype html><html><body style=\"background:#0a0a0a;color:#a3a3a3;font-family:sans-serif;padding:12px;\">TradingView Mock Widget</body></html>",
    });
  });

  await page.route("**/api/**", async (route) => {
    const reqUrl = new URL(route.request().url());
    const pathname = reqUrl.pathname;

    if (typeof overrides.onRequest === "function") {
      const handled = await overrides.onRequest(route, reqUrl);
      if (handled) return;
    }

    const screenerMatch = pathname.match(/^\/api\/screener\/([a-z0-9_-]+)$/i);
    if (screenerMatch) {
      const ex = screenerMatch[1].toLowerCase();
      if (typeof overrides.screener === "function") {
        const res = await overrides.screener(ex, reqUrl);
        await route.fulfill({
          status: res.status ?? 200,
          contentType: "application/json",
          body: JSON.stringify(res.body ?? res),
        });
        return;
      }
      if (overrides.screener) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(overrides.screener),
        });
        return;
      }
      const rawSymbols = reqUrl.searchParams.get("symbols");
      const symbols = rawSymbols ? rawSymbols.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(createScreenerFixture(ex, { symbols })),
      });
      return;
    }

    const klinesMatch = pathname.match(/^\/api\/klines\/([a-z0-9_-]+)$/i);
    if (klinesMatch) {
      const ex = klinesMatch[1].toLowerCase();
      const symbol = reqUrl.searchParams.get("symbol") || "BTC_USDT";
      const interval = reqUrl.searchParams.get("interval") || "15";
      if (typeof overrides.klines === "function") {
        const res = await overrides.klines(ex, symbol, interval, reqUrl);
        await route.fulfill({
          status: res.status ?? 200,
          contentType: "application/json",
          body: JSON.stringify(res.body ?? res),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(overrides.klines ?? createKlinesFixture({ exchange: ex, symbol, interval })),
      });
      return;
    }

    if (pathname === "/api/performers/mexc") {
      const period = reqUrl.searchParams.get("period") || "24h";
      const payload = typeof overrides.performers === "function"
        ? await overrides.performers(period, reqUrl)
        : (overrides.performers ?? createPerformersFixture(period));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(payload),
      });
      return;
    }

    const spagMatch = pathname.match(/^\/api\/spaghetti\/([a-z0-9_-]+)$/i);
    if (spagMatch) {
      const ex = spagMatch[1].toLowerCase();
      const payload = typeof overrides.spaghetti === "function"
        ? await overrides.spaghetti(ex, reqUrl)
        : (overrides.spaghetti ?? createSpaghettiFixture(ex));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(payload),
      });
      return;
    }

    if (pathname === "/api/journal/trade-chart") {
      const payload = typeof overrides.tradeChart === "function"
        ? await overrides.tradeChart(reqUrl)
        : (overrides.tradeChart ?? createTradeChartFixture({
          symbol: reqUrl.searchParams.get("symbol"),
          openTime: reqUrl.searchParams.get("openTime"),
          closeTime: reqUrl.searchParams.get("closeTime"),
          entryPrice: reqUrl.searchParams.get("entryPrice"),
          exitPrice: reqUrl.searchParams.get("exitPrice"),
        }));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(payload),
      });
      return;
    }

    if (pathname === "/api/journal/ai") {
      const payload = typeof overrides.journalAi === "function"
        ? await overrides.journalAi(reqUrl)
        : (overrides.journalAi ?? createJournalAiUnavailableFixture());
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(payload),
      });
      return;
    }

    if (pathname === "/api/journal") {
      const range = reqUrl.searchParams.get("range") || "all";
      const payload = typeof overrides.journal === "function"
        ? await overrides.journal(range, reqUrl)
        : (overrides.journal ?? createJournalEmptyFixture(range));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(payload),
      });
      return;
    }

    await route.continue();
  });
}

export async function measurePerpChartHudOverlap(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const plotArea = canvas?.parentElement;
    const chartRoot = plotArea?.parentElement;
    if (!plotArea || !chartRoot) {
      return { missing: true, reason: "Missing PerpChart root or plot container" };
    }

    const plotBox = plotArea.getBoundingClientRect();
    if (!plotBox || plotBox.width === 0 || plotBox.height === 0) {
      return { missing: true, reason: "Missing PerpChart plotArea dimensions" };
    }

    const autoFit = Array.from(chartRoot.querySelectorAll("button")).find((b) =>
      /Auto Fit/i.test(b.textContent || ""),
    );
    const controlsBar = autoFit?.parentElement;
    const controlsBox = controlsBar?.getBoundingClientRect();
    if (!controlsBox || controlsBox.width === 0 || controlsBox.height === 0) {
      return { missing: true, reason: "Missing PerpChart controls bar" };
    }

    const row1 = controlsBar?.parentElement;
    const hudBar = row1?.parentElement;
    const ohlcContainer = Array.from(row1?.children || []).find(
      (el) =>
        el !== controlsBar &&
        /O\s[\s\S]*H\s[\s\S]*L\s[\s\S]*C\s/.test(el.textContent || ""),
    );
    const maContainer = Array.from(hudBar?.children || []).find(
      (el) => el !== row1 && /MA\s*36/i.test(el.textContent || ""),
    );

    if (!ohlcContainer) {
      return { missing: true, reason: "Missing PerpChart OHLC legend container" };
    }
    if (!maContainer) {
      return { missing: true, reason: "Missing PerpChart MA legend container" };
    }

    const targets = [
      { name: "ohlc", el: ohlcContainer },
      { name: "ma", el: maContainer },
    ];
    const boxes = [];
    const overlaps = [];

    const rectsOverlap = (a, b) =>
      !(
        a.right <= b.left + 1 ||
        a.left >= b.right - 1 ||
        a.bottom <= b.top + 1 ||
        a.top >= b.bottom - 1
      );

    for (let i = 0; i < targets.length; i += 1) {
      const r = targets[i].el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) {
        return { missing: true, reason: `Zero-size PerpChart legend row: ${targets[i].name}` };
      }
      const box = {
        index: i,
        name: targets[i].name,
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
      };
      boxes.push(box);
      if (rectsOverlap(r, controlsBox)) {
        overlaps.push({ ...box, against: "controlsBar" });
      }
      if (rectsOverlap(r, plotBox)) {
        overlaps.push({ ...box, against: "plotArea" });
      }
    }

    const ohlcRect = ohlcContainer.getBoundingClientRect();
    const maRect = maContainer.getBoundingClientRect();
    if (rectsOverlap(ohlcRect, maRect)) {
      overlaps.push({ name: "ohlc", against: "ma" });
    }
    if (rectsOverlap(controlsBox, plotBox)) {
      overlaps.push({ name: "controlsBar", against: "plotArea" });
    }

    return {
      missing: false,
      legendRowCount: targets.length,
      overlaps,
      boxes,
      controlsBox: {
        left: controlsBox.left,
        top: controlsBox.top,
        right: controlsBox.right,
        bottom: controlsBox.bottom,
      },
      plotBox: {
        left: plotBox.left,
        top: plotBox.top,
        right: plotBox.right,
        bottom: plotBox.bottom,
      },
    };
  });
}
