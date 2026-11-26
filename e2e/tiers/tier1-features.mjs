import assert from "node:assert/strict";
import {
  createIsolatedPage,
  installApiMocks,
} from "../lib/browser.mjs";
import {
  createKlinesFixture,
  createPerformersFixture,
  createScreenerFixture,
  createSpaghettiFixture,
} from "../lib/fixtures.mjs";
import {
  assertJournalAiResponseShape,
  assertJournalResponseShape,
  assertKlinesResponseShape,
  assertPerformersResponseShape,
  assertScreenerResponseShape,
  assertSpaghettiResponseShape,
  fetchHtml,
  fetchJson,
} from "../lib/http.mjs";

async function waitForScreenerReady(page) {
  await page.locator("h1").waitFor({ state: "visible", timeout: 15_000 });
  await page.locator('[data-index="0"]').waitFor({ state: "visible", timeout: 15_000 });
}

function dockButton(page, mode) {
  const re = new RegExp(`^(?:[▾⬒◨✕]\\s*)?${mode}$`, "i");
  return page.locator("header").getByRole("button", { name: re }).first();
}

async function clickWatchlistRemove(row) {
  const explicitBtn = row.locator('button[aria-label*="Remove" i], button[title*="Remove" i]');
  if ((await explicitBtn.count()) > 0) {
    await explicitBtn.first().click();
    return;
  }
  await row.getByRole("button", { name: /✕|×|remove|delete/i }).first().click();
}

async function readDiagnosticWsTooltip(page, wsBtn) {
  const titleAttr = (await wsBtn.getAttribute("title")) || "";
  await wsBtn.hover();
  const describedById = await wsBtn.getAttribute("aria-describedby");
  let tooltipText = titleAttr;
  if (describedById) {
    const tipEl = page.locator(`[id="${describedById}"]`);
    if ((await tipEl.count()) > 0) {
      tooltipText = ((await tipEl.first().innerText()) || "").trim() || tooltipText;
    }
  }
  const roleTip = page.locator('[role="tooltip"]').first();
  if ((await roleTip.count()) > 0 && (await roleTip.isVisible().catch(() => false))) {
    tooltipText = ((await roleTip.innerText()) || "").trim() || tooltipText;
  }
  return tooltipText.trim();
}

export const tier1Tests = [
  // =========================================================================
  // F1: Primary Screener Routes & Multi-Exchange API (6 tests)
  // =========================================================================
  {
    id: "T1-F1-01",
    tier: 1,
    feature: "F1",
    title: "Live SSR HTML 200 on / and all 5 /screener/[exchange] routes",
    async run(ctx) {
      const routes = [
        "/",
        "/screener/mexc",
        "/screener/bybit",
        "/screener/gate",
        "/screener/binance",
        "/screener/hyperliquid",
      ];
      for (const route of routes) {
        const res = await fetchHtml(route, { baseUrl: ctx.baseUrl });
        assert.equal(res.status, 200, `Expected HTTP 200 on ${route}, got ${res.status}`);
        assert.ok(res.text.includes("<html"), `Expected HTML document on ${route}`);
        assert.ok(res.text.length > 500, `Expected non-trivial SSR HTML on ${route}`);
      }
    },
  },
  {
    id: "T1-F1-02",
    tier: 1,
    feature: "F1",
    title: "Live GET /api/screener/mexc returns HTTP 200 and ScreenerResponse contract",
    async run(ctx) {
      const res = await fetchJson("/api/screener/mexc", { baseUrl: ctx.baseUrl, timeoutMs: 30_000 });
      assert.equal(res.status, 200, `Expected 200 on /api/screener/mexc, got ${res.status}`);
      assertScreenerResponseShape(res.json, { requireRows: true });
    },
  },
  {
    id: "T1-F1-03",
    tier: 1,
    feature: "F1",
    title: "Live GET /api/screener/{bybit,gate,hyperliquid,binance} contract & graceful 200",
    async run(ctx) {
      for (const ex of ["bybit", "gate", "hyperliquid", "binance"]) {
        const res = await fetchJson(`/api/screener/${ex}`, { baseUrl: ctx.baseUrl, timeoutMs: 30_000 });
        assert.equal(res.status, 200, `Expected HTTP 200 on /api/screener/${ex}, got ${res.status}`);
        assertScreenerResponseShape(res.json, { requireRows: ex !== "binance" && !res.json?.warning });
      }
    },
  },
  {
    id: "T1-F1-04",
    tier: 1,
    feature: "F1",
    title: "Exchange switcher navigation updates route, heading, and table rows",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);
        assert.match(await session.page.locator("h1").textContent(), /MEXC Screener/i);

        await session.page.getByRole("link", { name: /^Bybit$/i }).click();
        await session.page.waitForURL(/\/screener\/bybit/, { timeout: 10_000 });
        await waitForScreenerReady(session.page);
        assert.match(await session.page.locator("h1").textContent(), /Bybit Screener/i);

        await session.page.getByRole("link", { name: /^Gate\.io$/i }).click();
        await session.page.waitForURL(/\/screener\/gate/, { timeout: 10_000 });
        await waitForScreenerReady(session.page);
        assert.match(await session.page.locator("h1").textContent(), /Gate\.io Screener/i);

        await session.page.getByRole("link", { name: /^Hyperliquid$/i }).click();
        await session.page.waitForURL(/\/screener\/hyperliquid/, { timeout: 10_000 });
        await waitForScreenerReady(session.page);
        assert.match(await session.page.locator("h1").textContent(), /Hyperliquid Screener/i);

        session.assertClean("T1-F1-04");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F1-05",
    tier: 1,
    feature: "F1",
    title: "Scope toggle (All vs Active) and Sync button trigger refresh",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        let fetchCount = 0;
        await installApiMocks(session.page, {
          screener: async (ex) => {
            fetchCount += 1;
            return createScreenerFixture(ex);
          },
        });
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);
        const beforeCount = fetchCount;

        const scopeBtn = session.page.getByRole("button", { name: /^(All|Active)\s*\(\d+\)$/i });
        const initialText = (await scopeBtn.textContent()) || "";
        await scopeBtn.click();
        const toggledText = (await scopeBtn.textContent()) || "";
        assert.notEqual(initialText.trim(), toggledText.trim(), "Scope button label should toggle between All and Active");

        await Promise.all([
          session.page.waitForResponse(
            (r) => r.url().includes("/api/screener/") && !r.url().includes("partial=1"),
          ),
          session.page.getByRole("button", { name: /^(?:↻\s*)?Sync$/i }).click(),
        ]);
        assert.ok(fetchCount > beforeCount, "Sync button should trigger a fresh /api/screener fetch");
        session.assertClean("T1-F1-05");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F1-06",
    tier: 1,
    feature: "F1",
    title: "Screener renders expected contracts and core metrics cleanly",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/screener/mexc`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);
        const rowCount = await session.page.locator("[data-index]").count();
        assert.ok(rowCount >= 5, `Expected at least 5 rendered rows, got ${rowCount}`);
        const bodyText = await session.page.locator("body").innerText();
        assert.ok(bodyText.includes("BTC"), "Expected BTC row rendered");
        assert.ok(bodyText.includes("SOL"), "Expected SOL row rendered");
        session.assertClean("T1-F1-06");
      } finally {
        await session.close();
      }
    },
  },

  // =========================================================================
  // F2: Market Klines, Performers & Spaghetti APIs/Pages (6 tests)
  // =========================================================================
  {
    id: "T1-F2-01",
    tier: 1,
    feature: "F2",
    title: "Live GET /api/klines/mexc?symbol=BTC_USDT&interval=15 contract",
    async run(ctx) {
      const res = await fetchJson("/api/klines/mexc?symbol=BTC_USDT&interval=15", {
        baseUrl: ctx.baseUrl,
        timeoutMs: 25_000,
      });
      assert.equal(res.status, 200, `Expected 200 on klines, got ${res.status}`);
      assertKlinesResponseShape(res.json, { requireBars: true });
    },
  },
  {
    id: "T1-F2-02",
    tier: 1,
    feature: "F2",
    title: "Live GET /api/performers/mexc?period=24h contract",
    async run(ctx) {
      const res = await fetchJson("/api/performers/mexc?period=24h", {
        baseUrl: ctx.baseUrl,
        timeoutMs: 25_000,
      });
      assert.equal(res.status, 200, `Expected 200 on performers, got ${res.status}`);
      assertPerformersResponseShape(res.json, "24h");
    },
  },
  {
    id: "T1-F2-03",
    tier: 1,
    feature: "F2",
    title: "Live GET /api/spaghetti/mexc contract",
    async run(ctx) {
      const res = await fetchJson("/api/spaghetti/mexc", {
        baseUrl: ctx.baseUrl,
        timeoutMs: 30_000,
      });
      assert.equal(res.status, 200, `Expected 200 on spaghetti, got ${res.status}`);
      assertSpaghettiResponseShape(res.json);
    },
  },
  {
    id: "T1-F2-04",
    tier: 1,
    feature: "F2",
    title: "/screener/performers switches periods and Gainers/Losers",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page, {
          performers: (period) => createPerformersFixture(period),
        });
        await session.page.goto(`${ctx.baseUrl}/screener/performers`, { waitUntil: "domcontentloaded" });
        await session.page.locator("h1").waitFor({ state: "visible", timeout: 15_000 });
        await session.page.getByText("PEPE", { exact: false }).first().waitFor({ state: "visible", timeout: 10_000 });

        await session.page.getByRole("button", { name: /^7d$/i }).click();
        await session.page.getByText(/Horizon\s+7d/i).waitFor({ state: "visible", timeout: 8_000 });

        await session.page.getByRole("button", { name: /Top Losers/i }).click();
        await session.page.getByText("DOGE", { exact: false }).first().waitFor({ state: "visible", timeout: 8_000 });

        session.assertClean("T1-F2-04");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F2-05",
    tier: 1,
    feature: "F2",
    title: "/screener/mexc/spaghetti/price & /volume render SVG chart and leaderboards",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page, {
          spaghetti: (ex) => createSpaghettiFixture(ex),
        });
        await session.page.goto(`${ctx.baseUrl}/screener/mexc/spaghetti/price`, { waitUntil: "domcontentloaded" });
        const priceChart = session.page.locator('svg[role="img"][aria-label*="Price Spaghetti"]');
        await priceChart.waitFor({ state: "visible", timeout: 15_000 });
        assert.ok((await priceChart.locator("polyline").count()) >= 5, "Expected >= 5 price spaghetti polylines");
        await session.page.getByText(/Relative Leaders/i).waitFor({ state: "visible" });
        await session.page.getByText(/Relative Laggards/i).waitFor({ state: "visible" });

        await session.page.getByRole("link", { name: /Volume Mode/i }).click();
        await session.page.waitForURL(/\/screener\/mexc\/spaghetti\/volume/, { timeout: 10_000 });
        const volChart = session.page.locator('svg[role="img"][aria-label*="Volume Spaghetti"]');
        await volChart.waitFor({ state: "visible", timeout: 15_000 });
        assert.ok((await volChart.locator("polyline").count()) >= 5, "Expected >= 5 volume spaghetti polylines");

        session.assertClean("T1-F2-05");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F2-06",
    tier: 1,
    feature: "F2",
    title: "PerpChart / TV Widget toggle works on /screener/performers",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/screener/performers`, { waitUntil: "domcontentloaded" });
        await session.page.getByText("PEPE", { exact: false }).first().waitFor({ state: "visible", timeout: 10_000 });
        await session.page.locator("tbody tr").first().click();

        const tvToggle = session.page.getByRole("button", { name: /TV Widget/i });
        const perpToggle = session.page.getByRole("button", { name: /% Crosshair|PerpChart/i });
        assert.ok((await perpToggle.count()) > 0, "Performers must expose PerpChart (% Crosshair) toggle");
        assert.ok((await tvToggle.count()) > 0, "Performers must expose TV Widget toggle");

        await perpToggle.first().click();
        assert.ok((await session.page.locator("canvas").count()) >= 2, "PerpChart mode should render dual canvases");

        await tvToggle.first().click();
        await session.page.locator('iframe[title*="TradingView"]').waitFor({ state: "visible", timeout: 8_000 });
        session.assertClean("T1-F2-06");
      } finally {
        await session.close();
      }
    },
  },

  // =========================================================================
  // F3: Search, Filters, Scanners & Keyboard Shortcuts (6 tests)
  // =========================================================================
  {
    id: "T1-F3-01",
    tier: 1,
    feature: "F3",
    title: "Search input filters contracts by symbol",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        const initialCount = await session.page.locator("[data-index]").count();
        assert.ok(initialCount > 1, "Expected multiple rows before search");

        const searchInput = session.page.getByPlaceholder("Search symbols...");
        await searchInput.fill("BTC");
        await session.page.waitForFunction(() => document.querySelectorAll("[data-index]").length === 1);
        const rowText = await session.page.locator('[data-index="0"]').innerText();
        assert.ok(rowText.includes("BTC"), `Expected BTC row after search, got: ${rowText}`);
        session.assertClean("T1-F3-01");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F3-02",
    tier: 1,
    feature: "F3",
    title: "Keyboard shortcuts '/' and Cmd/Ctrl+K focus search input",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.locator("h1").click();
        await session.page.keyboard.press("/");
        const focusedOnSlash = await session.page.evaluate(
          () => document.activeElement?.getAttribute("placeholder") === "Search symbols...",
        );
        assert.ok(focusedOnSlash, "Pressing '/' should focus search input");

        await session.page.locator("h1").click();
        const modKey = process.platform === "darwin" ? "Meta" : "Control";
        await session.page.keyboard.press(`${modKey}+k`);
        const focusedOnModK = await session.page.evaluate(
          () => document.activeElement?.getAttribute("placeholder") === "Search symbols...",
        );
        assert.ok(focusedOnModK, `Pressing ${modKey}+K should focus search input`);
        session.assertClean("T1-F3-02");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F3-03",
    tier: 1,
    feature: "F3",
    title: "Quick scanners filter rows accurately including MEXC 0-Fee and New/Hot",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/screener/mexc`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        const scannerChecks = [
          { name: /High Volume/i, expectedSymbol: "SOL" },
          { name: /OI Spike/i, expectedSymbol: "SOL" },
          { name: /Big Movers/i, expectedSymbol: "SUI" },
          { name: /High Funding/i, expectedSymbol: "PEPE" },
          { name: /Pump/i, expectedSymbol: "SOL" },
          { name: /Squeeze/i, expectedSymbol: "SUI" },
          { name: /0-Fee/i, expectedSymbol: "SOL" },
          { name: /New\/Hot/i, expectedSymbol: "PEPE" },
        ];

        for (const check of scannerChecks) {
          const btn = session.page.getByRole("button", { name: check.name });
          await btn.click();
          await session.page.waitForTimeout(100);
          const count = await session.page.locator("[data-index]").count();
          assert.ok(count >= 1 && count < 11, `Scanner ${check.name} should narrow rows (got ${count})`);
          const text = await session.page.locator("[data-index]").allInnerTexts();
          assert.ok(
            text.some((t) => t.includes(check.expectedSymbol)),
            `Scanner ${check.name} expected to include ${check.expectedSymbol}`,
          );
          await btn.click();
        }
        session.assertClean("T1-F3-03");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F3-04",
    tier: 1,
    feature: "F3",
    title: "Quick Filter bar supports shorthand '> 10m' and 'between' chip creation",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.getByTestId("quick-filter-input").fill("500m");
        const preview = await session.page.getByTestId("quick-filter-live-preview").innerText();
        assert.match(preview, /Live:/i);
        await session.page.getByTestId("quick-filter-add").click();

        const chips = session.page.getByTestId("active-manual-filter-chips");
        await chips.waitFor({ state: "visible", timeout: 5_000 });
        assert.ok((await session.page.locator("[data-index]").count()) < 11, "Quick filter should reduce row count");

        await session.page.getByTestId("quick-filter-op").selectOption("between");
        await session.page.getByTestId("quick-filter-input").fill("100m");
        await session.page.getByTestId("quick-filter-input-max").fill("2b");
        await session.page.getByTestId("quick-filter-add").click();
        assert.match(await chips.innerText(), /between|100/i);

        session.assertClean("T1-F3-04");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F3-05",
    tier: 1,
    feature: "F3",
    title: "OrionFilterModal adds filter and saves preset",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.getByRole("button", { name: /^Filters(\s*\(\d+\))?$/i }).click();
        const modal = session.page.getByTestId("orion-filter-modal");
        await modal.waitFor({ state: "visible", timeout: 8_000 });

        await session.page.getByTestId("modal-filter-input").fill("300m");
        await session.page.getByTestId("modal-filter-add").click();
        assert.match(await session.page.getByTestId("modal-filter-match-count").innerText(), /Showing \d+ \/ \d+/i);

        await modal.getByPlaceholder("Save preset as...").fill("Momentum Majors");
        await modal.getByRole("button", { name: /Save Preset/i }).click();
        await modal.getByRole("button", { name: /^(?:(?:✕\s*)?Close|Close Filter Builder)$/i }).click();
        await modal.waitFor({ state: "hidden", timeout: 5_000 });

        const saved = await session.page.evaluate(() =>
          window.localStorage.getItem("mexc-screener-saved-filter-presets-v1"),
        );
        assert.ok(saved && saved.includes("Momentum Majors"), "Saved filter preset must persist in localStorage");
        session.assertClean("T1-F3-05");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F3-06",
    tier: 1,
    feature: "F3",
    title: "Hide, Exclude, and TradFi/Stocks toggles remove targeted rows",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.getByPlaceholder("BTC,ETH").fill("BTC");
        await session.page.waitForTimeout(100);
        let texts = await session.page.locator("[data-index]").allInnerTexts();
        assert.ok(!texts.some((t) => /\bBTC\b/.test(t)), "Hide input should remove BTC");

        await session.page.getByPlaceholder("1000").fill("PEPE");
        await session.page.waitForTimeout(100);
        texts = await session.page.locator("[data-index]").allInnerTexts();
        assert.ok(!texts.some((t) => t.includes("PEPE")), "Exclude keyword should remove PEPE");

        const hideStocksBtn = session.page.getByRole("button", { name: /Hide US Stocks|US Stocks: OFF/i });
        await hideStocksBtn.click();
        await session.page.waitForTimeout(100);
        texts = await session.page.locator("[data-index]").allInnerTexts();
        assert.ok(!texts.some((t) => t.includes("NVDA")), "Hide US Stocks should hide NVDA");

        session.assertClean("T1-F3-06");
      } finally {
        await session.close();
      }
    },
  },

  // =========================================================================
  // F4: Table Ergonomics, Columns, Alerts & States (6 tests)
  // =========================================================================
  {
    id: "T1-F4-01",
    tier: 1,
    feature: "F4",
    title: "Uniform non-zebra table rows and .tabular-nums numeric alignment",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        const rowCheck = await session.page.evaluate(() => {
          const r0 = document.querySelector('[data-index="0"] > div');
          const r1 = document.querySelector('[data-index="1"] > div');
          const r2 = document.querySelector('[data-index="2"] > div');
          const tableWrap = document.querySelector(".tabular-nums");
          return {
            bg0: r0 ? getComputedStyle(r0).backgroundColor : null,
            bg1: r1 ? getComputedStyle(r1).backgroundColor : null,
            bg2: r2 ? getComputedStyle(r2).backgroundColor : null,
            fontVariantNumeric: tableWrap ? getComputedStyle(tableWrap).fontVariantNumeric : null,
          };
        });
        assert.ok(rowCheck.bg0 && rowCheck.bg1 && rowCheck.bg2, "Expected at least 3 rows");
        assert.equal(rowCheck.bg0, rowCheck.bg1, "Consecutive rows must use uniform non-zebra background");
        assert.equal(rowCheck.bg1, rowCheck.bg2, "Consecutive rows must use uniform non-zebra background");
        assert.match(rowCheck.fontVariantNumeric || "", /tabular-nums/, "Table container must enforce tabular-nums");
        session.assertClean("T1-F4-01");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F4-02",
    tier: 1,
    feature: "F4",
    title: "Large prices >= 1,000 render with comma grouping",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        const btcRowText = await session.page.locator('[data-index]', { hasText: "BTC" }).first().innerText();
        assert.match(btcRowText, /60,609/, `Expected comma-grouped BTC price >= 1,000, got: ${btcRowText}`);
        session.assertClean("T1-F4-02");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F4-03",
    tier: 1,
    feature: "F4",
    title: "Controls use monochrome SVG TerminalIcons without raw OS emoji regression",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.locator('[data-index="0"] > div').first().click();
        await session.page.locator('[data-inline-dropdown="true"]').waitFor({ state: "visible", timeout: 8_000 });

        const forbidden = ["🔥", "🧲", "🆓", "🆕", "🚫", "🇺🇸", "⚡", "📺", "✏️", "📏", "📊", "🚀", "🔊", "🔇", "🎯", "🏷️", "🔔"];
        const scanRoots = async (selectors) => {
          return session.page.evaluate(
            ({ emojis, selectorList }) => {
              const found = new Set();
              for (const sel of selectorList) {
                const roots = Array.from(document.querySelectorAll(sel));
                for (const root of roots) {
                  const nodes = Array.from(root.querySelectorAll("button, a, span, div"));
                  for (const el of nodes) {
                    if (!el.matches("button, a, span") && el.children.length > 0) continue;
                    const txt = el.textContent || "";
                    for (const e of emojis) {
                      if (txt.includes(e)) found.add(e);
                    }
                  }
                }
              }
              return Array.from(found);
            },
            { emojis: forbidden, selectorList: selectors },
          );
        };

        const foundBase = await scanRoots(["header", '[data-inline-dropdown="true"]']);
        const headerSvgs = await session.page.locator("header svg").count();

        await session.page.getByRole("button", { name: /^Columns\s*\(\d+\)$/i }).click();
        await session.page.getByText(/Column Visibility/i).waitFor({ state: "visible", timeout: 8_000 });
        const foundColumns = await scanRoots(['[role="dialog"], div.fixed.inset-0, div.fixed.inset-y-0']);
        await session.page.getByRole("button", { name: /Close Column Visibility/i }).click();

        await session.page.getByRole("button", { name: /^(?:🔔\s*)?Alerts(?:\s*\d+)?$/i }).click();
        await session.page.getByText(/Real-Time Market Alerts/i).waitFor({ state: "visible", timeout: 8_000 });
        const foundAlerts = await scanRoots(['[role="dialog"], div.fixed.inset-0, div.fixed.inset-y-0']);
        await session.page.mouse.click(20, 20);

        const foundEmojis = Array.from(new Set([...foundBase, ...foundColumns, ...foundAlerts]));
        assert.deepEqual(foundEmojis, [], `Found forbidden raw emojis in controls: ${foundEmojis.join(", ")}`);
        assert.ok(headerSvgs >= 4, `Expected monochrome SVG icons in header, found ${headerSvgs}`);
        session.assertClean("T1-F4-03");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F4-04",
    tier: 1,
    feature: "F4",
    title: "1-click ticker copy provides Copied feedback",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await session.context.grantPermissions(["clipboard-read", "clipboard-write"]);
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        const row0 = session.page.locator('[data-index="0"]');
        await row0.hover();
        const copyBtn = row0.locator('button[aria-label*="Copy" i], button[title*="Copy" i]').first();
        await copyBtn.waitFor({ state: "attached", timeout: 5_000 });
        await copyBtn.click({ force: true });

        const hasCopiedIndicator = await session.page.evaluate(() => {
          const text = document.body.innerText;
          const attr = document.querySelector('[aria-label*="Copied" i], [title*="Copied" i]');
          return /Copied/i.test(text) || Boolean(attr);
        });
        assert.ok(hasCopiedIndicator, "Expected Copied visual feedback after 1-click ticker copy");

        const clipboardText = await session.page.evaluate(async () => {
          if (!navigator.clipboard || typeof navigator.clipboard.readText !== "function") return null;
          try {
            return await navigator.clipboard.readText();
          } catch {
            return null;
          }
        });
        if (clipboardText !== null) {
          assert.ok(
            clipboardText === "BTC_USDT" || clipboardText === "BTC",
            `Expected clipboard text to equal "BTC_USDT" or "BTC", got: ${JSON.stringify(clipboardText)}`,
          );
        }
        session.assertClean("T1-F4-04");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F4-05",
    tier: 1,
    feature: "F4",
    title: "OrionColumnVisibilityDrawer toggles column groups and applies Scalper/Core Only presets",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        const colBtn = session.page.getByRole("button", { name: /^Columns\s*\(\d+\)$/i });
        const parseColCount = async () => {
          const txt = await colBtn.innerText();
          const m = txt.match(/Columns\s*\((\d+)\)/i);
          assert.ok(m, `Expected Columns (N) label, got: ${txt}`);
          return Number(m[1]);
        };

        const initialCount = await parseColCount();
        assert.ok(initialCount > 6, `Expected > 6 initial columns, got ${initialCount}`);

        await colBtn.click();
        await session.page.getByText(/Column Visibility/i).waitFor({ state: "visible", timeout: 8_000 });

        await session.page.getByRole("button", { name: /^Core Only$/i }).click();
        const coreCount = await parseColCount();
        assert.equal(coreCount, 6, `Core Only preset should set Columns (6), got Columns (${coreCount})`);

        await session.page.getByRole("button", { name: /^(?:⚡\s*)?Scalper$/i }).click();
        const scalperCount = await parseColCount();
        assert.equal(scalperCount, 22, `Scalper preset should set Columns (22), got Columns (${scalperCount})`);

        const columnsDrawer = session.page
          .locator('[role="dialog"], div.fixed.inset-0, div.fixed.inset-y-0')
          .filter({ hasText: /Column Visibility/i })
          .first();
        const btcCorrGroup = columnsDrawer
          .locator("div", { hasText: "BTC CORR" })
          .filter({ has: session.page.getByRole("button", { name: /^(Show All|Hide All)$/i }) })
          .last();
        const groupToggleBtn = btcCorrGroup.getByRole("button", { name: /^(Show All|Hide All)$/i });
        await groupToggleBtn.click();
        const afterShowGroupCount = await parseColCount();
        assert.notEqual(
          afterShowGroupCount,
          scalperCount,
          `Toggling BTC CORR group Show All must change column count from ${scalperCount}`,
        );
        assert.ok(
          afterShowGroupCount > scalperCount,
          `BTC CORR Show All should increase count (${scalperCount} -> ${afterShowGroupCount})`,
        );

        await groupToggleBtn.click();
        const afterHideGroupCount = await parseColCount();
        assert.equal(afterHideGroupCount, scalperCount, "Toggling BTC CORR Hide All should restore Scalper count");

        await session.page.getByRole("button", { name: /Close Column Visibility/i }).click();
        session.assertClean("T1-F4-05");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F4-06",
    tier: 1,
    feature: "F4",
    title: "OrionAlertsDrawer adds rule, toggles audio mute, and closes on backdrop click",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.getByRole("button", { name: /^(?:🔔\s*)?Alerts(?:\s*\d+)?$/i }).click();
        await session.page.getByText(/Real-Time Market Alerts/i).waitFor({ state: "visible", timeout: 8_000 });

        await session.page.getByPlaceholder(/Alert name/i).fill("BTC Breakout");
        await session.page.getByPlaceholder("e.g. 1k, 50k, 2.5").fill("2");
        await session.page.getByRole("button", { name: /\+ Add Live Alert Rule/i }).click();
        await session.page.getByText("BTC Breakout").waitFor({ state: "visible", timeout: 5_000 });

        const audioBtn = session.page.getByRole("button", { name: /Audio ON|Audio Muted/i });
        const beforeAudio = await audioBtn.innerText();
        await audioBtn.click();
        const afterAudio = await audioBtn.innerText();
        assert.notEqual(beforeAudio.trim(), afterAudio.trim(), "Audio mute button should toggle state");

        await session.page.mouse.click(20, 20);
        await session.page.getByText(/Real-Time Market Alerts/i).waitFor({ state: "hidden", timeout: 5_000 });
        session.assertClean("T1-F4-06");
      } finally {
        await session.close();
      }
    },
  },

  // =========================================================================
  // F5: PerpChart, Chart Dock Modes & Orderflow Matrix (5 tests)
  // =========================================================================
  {
    id: "T1-F5-01",
    tier: 1,
    feature: "F5",
    title: "Row click opens inline Dropdown chart ([data-inline-dropdown='true'])",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.locator('[data-index="0"] > div').first().click();
        const dropdown = session.page.locator('[data-inline-dropdown="true"]');
        await dropdown.waitFor({ state: "visible", timeout: 8_000 });
        assert.ok((await dropdown.locator("canvas").count()) >= 2, "Inline dropdown should render PerpChart canvases");
        session.assertClean("T1-F5-01");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F5-02",
    tier: 1,
    feature: "F5",
    title: "Switching chart dock modes (Dropdown, Top, Sidebar, Off) updates layout",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.locator('[data-index="0"] > div').first().click();
        await session.page.locator('[data-inline-dropdown="true"]').waitFor({ state: "visible", timeout: 8_000 });

        await dockButton(session.page, "Top").click();
        assert.equal(await session.page.locator('[data-inline-dropdown="true"]').count(), 0, "Top mode removes inline dropdown");
        await session.page.getByRole("button", { name: /Close Chart/i }).waitFor({ state: "visible" });

        await dockButton(session.page, "Sidebar").click();
        await session.page.getByRole("button", { name: /Compact/i }).waitFor({ state: "visible" });

        await dockButton(session.page, "Off").click();
        assert.equal(await session.page.getByRole("button", { name: /Close Chart/i }).count(), 0, "Off mode hides chart");
        session.assertClean("T1-F5-02");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F5-03",
    tier: 1,
    feature: "F5",
    title: "PerpChart renders dual canvas, switches TF, toggles indicators, Auto Fit & Measure",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        let lastInterval = null;
        await installApiMocks(session.page, {
          klines: (ex, symbol, interval) => {
            lastInterval = interval;
            return createKlinesFixture({ exchange: ex, symbol, interval });
          },
        });
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);
        await session.page.locator('[data-index="0"] > div').first().click();
        await session.page.locator("canvas").first().waitFor({ state: "visible", timeout: 8_000 });
        assert.ok((await session.page.locator("canvas").count()) >= 2, "Expected 2 PerpChart canvases");

        const chartPanel = session.page.locator('[data-inline-dropdown="true"]');
        await chartPanel.waitFor({ state: "visible", timeout: 8_000 });
        await Promise.all([
          session.page.waitForResponse((r) => r.url().includes("/api/klines/") && r.url().includes("interval=60")),
          chartPanel.getByRole("button", { name: /^1h$/i }).click(),
        ]);
        assert.equal(lastInterval, "60", "Selecting 1h timeframe should request interval=60");

        for (const ind of ["MA 36", "MA 60", "BB", "VWAP", "RSI"]) {
          await session.page.getByRole("button", { name: ind, exact: true }).click();
        }
        await session.page.getByRole("button", { name: /Auto Fit/i }).click();
        await session.page.getByRole("button", { name: /Measure/i }).click();
        session.assertClean("T1-F5-03");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F5-04",
    tier: 1,
    feature: "F5",
    title: "TV Widget mode renders TradingView iframe",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);
        await session.page.locator('[data-index="0"] > div').first().click();
        await session.page.getByRole("button", { name: /TV Widget/i }).click();
        const iframe = session.page.locator('iframe[title*="TradingView"]');
        await iframe.waitFor({ state: "visible", timeout: 8_000 });
        const src = await iframe.getAttribute("src");
        assert.match(src || "", /tradingview\.com\/widgetembed/, "Expected TradingView widgetembed URL");
        session.assertClean("T1-F5-04");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F5-05",
    tier: 1,
    feature: "F5",
    title: "Collapsible Multi-Timeframe Orderflow Matrix expands and shows 5m..1d metrics",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);
        await session.page.locator('[data-index="0"] > div').first().click();

        const matrixToggle = session.page.getByText(/Multi-Timeframe Orderflow Matrix/i);
        await matrixToggle.waitFor({ state: "visible", timeout: 8_000 });
        const vdeltaRow = session.page.getByText(/VDelta \$/i);
        await vdeltaRow.waitFor({ state: "visible", timeout: 5_000 });
        await matrixToggle.click();
        await vdeltaRow.waitFor({ state: "hidden", timeout: 5_000 });
        await matrixToggle.click();
        await vdeltaRow.waitFor({ state: "visible", timeout: 5_000 });
        session.assertClean("T1-F5-05");
      } finally {
        await session.close();
      }
    },
  },

  // =========================================================================
  // F6: Watchlist & Cross-Route Persistence (5 tests)
  // =========================================================================
  {
    id: "T1-F6-01",
    tier: 1,
    feature: "F6",
    title: "Star button toggles mexc-screener-watchlist-v1 in localStorage",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        const starBtn = session.page.locator('button[aria-label*="Add BTC to watchlist" i]').first();
        await starBtn.click();

        const stored = await session.page.evaluate(() =>
          JSON.parse(window.localStorage.getItem("mexc-screener-watchlist-v1") || "[]"),
        );
        assert.ok(stored.includes("mexc:BTC_USDT"), `Expected mexc:BTC_USDT in watchlist, got ${JSON.stringify(stored)}`);

        await session.page.locator('button[aria-label*="Remove BTC from watchlist" i]').first().click();
        const storedAfter = await session.page.evaluate(() =>
          JSON.parse(window.localStorage.getItem("mexc-screener-watchlist-v1") || "[]"),
        );
        assert.ok(!storedAfter.includes("mexc:BTC_USDT"), "Unstarring should remove mexc:BTC_USDT");
        session.assertClean("T1-F6-01");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F6-02",
    tier: 1,
    feature: "F6",
    title: "Watch Only and Pin Starred toolbar filters work on Screener",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser, {
        initialLocalStorage: {
          "mexc-screener-watchlist-v1": JSON.stringify(["mexc:PEPE_USDT"]),
        },
      });
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.getByRole("button", { name: /Pin Starred/i }).click();
        await session.page.waitForTimeout(100);
        const firstText = await session.page.locator('[data-index="0"]').innerText();
        assert.ok(firstText.includes("PEPE"), `Pin Starred should move PEPE to first row, got: ${firstText}`);

        await session.page.getByRole("button", { name: /Watch Only/i }).click();
        await session.page.waitForFunction(() => document.querySelectorAll("[data-index]").length === 1);
        session.assertClean("T1-F6-02");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F6-03",
    tier: 1,
    feature: "F6",
    title: "/screener/watchlist displays starred contracts and persists across reload",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.locator('button[aria-label*="Add SOL to watchlist" i]').first().click();
        await session.page.getByRole("link", { name: /Watchlist/i }).click();
        await session.page.waitForURL(/\/screener\/watchlist/, { timeout: 10_000 });
        await session.page.getByText("SOL", { exact: false }).first().waitFor({ state: "visible", timeout: 10_000 });

        await session.page.reload({ waitUntil: "domcontentloaded" });
        await session.page.getByText("SOL", { exact: false }).first().waitFor({ state: "visible", timeout: 10_000 });
        session.assertClean("T1-F6-03");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F6-04",
    tier: 1,
    feature: "F6",
    title: "/screener/watchlist manual add/remove and Load MEXC Core Pack",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/screener/watchlist`, { waitUntil: "domcontentloaded" });
        await session.page.locator("h1").waitFor({ state: "visible", timeout: 10_000 });

        await session.page.getByRole("button", { name: /Load MEXC Core Pack/i }).click();
        await session.page.getByText("BTC", { exact: false }).first().waitFor({ state: "visible", timeout: 10_000 });

        await session.page.getByPlaceholder(/Add symbol/i).fill("AI16Z");
        await session.page.getByRole("button", { name: /\+ Add to Watchlist/i }).click();
        await session.page.getByText("AI16Z", { exact: false }).first().waitFor({ state: "visible", timeout: 8_000 });

        const ai16zRow = session.page.locator("tbody tr", { hasText: "AI16Z" }).first();
        await clickWatchlistRemove(ai16zRow);
        await session.page.waitForFunction(
          () => !JSON.parse(window.localStorage.getItem("mexc-screener-watchlist-v1") || "[]").includes("mexc:AI16Z_USDT"),
        );
        session.assertClean("T1-F6-04");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F6-05",
    tier: 1,
    feature: "F6",
    title: "/screener/watchlist PerpChart toggle and Screener WS LIVE tooltip",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser, {
        initialLocalStorage: {
          "mexc-screener-watchlist-v1": JSON.stringify(["mexc:BTC_USDT"]),
        },
      });
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/screener/watchlist`, { waitUntil: "domcontentloaded" });
        await session.page.getByText("BTC", { exact: false }).first().waitFor({ state: "visible", timeout: 10_000 });
        await session.page.locator("tbody tr").first().click();

        const perpBtn = session.page.getByRole("button", { name: /% Crosshair|PerpChart/i });
        assert.ok((await perpBtn.count()) > 0, "Watchlist must expose PerpChart (% Crosshair) toggle");
        await perpBtn.first().click();
        assert.ok((await session.page.locator("canvas").count()) >= 2, "Watchlist PerpChart must render dual canvases");

        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);
        const wsBtn = session.page.getByRole("button", { name: /WS LIVE|CONNECTING|PAUSED/i });
        await wsBtn.waitFor({ state: "visible", timeout: 8_000 });
        const wsTooltip = await readDiagnosticWsTooltip(session.page, wsBtn);
        assert.ok(
          wsTooltip.length > 15 && /feed|stream|ws|websocket|reconnect|latency|coalesc|live|mexc/i.test(wsTooltip),
          `WS status button must expose meaningful diagnostic tooltip, got: ${JSON.stringify(wsTooltip)}`,
        );
        session.assertClean("T1-F6-05");
      } finally {
        await session.close();
      }
    },
  },

  // =========================================================================
  // F7: Execution Journal & Analytics (5 tests)
  // =========================================================================
  {
    id: "T1-F7-01",
    tier: 1,
    feature: "F7",
    title: "Live GET /api/journal and /api/journal/ai return HTTP 200 gracefully",
    async run(ctx) {
      const [jRes, aiRes] = await Promise.all([
        fetchJson("/api/journal?range=all", { baseUrl: ctx.baseUrl, timeoutMs: 25_000 }),
        fetchJson("/api/journal/ai?range=all", { baseUrl: ctx.baseUrl, timeoutMs: 25_000 }),
      ]);
      assert.equal(jRes.status, 200, `Expected 200 on /api/journal, got ${jRes.status}`);
      assert.equal(aiRes.status, 200, `Expected 200 on /api/journal/ai, got ${aiRes.status}`);
      assertJournalResponseShape(jRes.json);
      assertJournalAiResponseShape(aiRes.json);
    },
  },
  {
    id: "T1-F7-02",
    tier: 1,
    feature: "F7",
    title: "/screener/journal loads and switches range selector (24h..All)",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/screener/journal`, { waitUntil: "domcontentloaded" });
        await session.page.getByText(/MEXC Execution Journal/i).waitFor({ state: "visible", timeout: 12_000 });

        const rangeGroup = session.page.getByRole("button", { name: /^7d$/i }).locator("..");
        await rangeGroup.getByRole("button", { name: /^7d$/i }).click();
        await session.page.waitForFunction(() => window.localStorage.getItem("journalRange") === "7d");
        await rangeGroup.getByRole("button", { name: /^All$/i }).click();
        await session.page.waitForFunction(() => window.localStorage.getItem("journalRange") === "all");
        session.assertClean("T1-F7-02");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F7-03",
    tier: 1,
    feature: "F7",
    title: "Load Demo Session populates stats, Leak Cost, Kill-Switch, and Recent Trades",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/screener/journal`, { waitUntil: "domcontentloaded" });
        await session.page.getByRole("button", { name: /Load Demo Session/i }).click();

        await session.page.getByText(/Demo Session Active/i).waitFor({ state: "visible", timeout: 8_000 });
        await session.page.getByText(/Leak Cost by Category/i).waitFor({ state: "visible" });
        await session.page.getByText(/Kill-Switch Simulation/i).waitFor({ state: "visible" });
        const recentTradesHeader = await session.page.getByText(/Recent Trades \(\d+\)/i).innerText();
        assert.doesNotMatch(recentTradesHeader, /Recent Trades \(0\)/i, "Demo Session must populate trades");
        session.assertClean("T1-F7-03");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F7-04",
    tier: 1,
    feature: "F7",
    title: "Demo AI Coach clears stale 'No Trade Data' / 'AI insights unavailable' and reflects demo trades",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/screener/journal`, { waitUntil: "domcontentloaded" });
        await session.page.getByText(/AI insights unavailable/i).waitFor({ state: "visible", timeout: 10_000 });

        await session.page.getByRole("button", { name: /Load Demo Session/i }).click();
        await session.page.getByText(/Demo Session Active/i).waitFor({ state: "visible", timeout: 8_000 });

        const aiSectionText = await session.page.locator("section", { hasText: "AI Coach" }).innerText();
        assert.doesNotMatch(aiSectionText, /No Trade Data/i, "Demo AI Coach must not show stale No Trade Data");
        assert.doesNotMatch(aiSectionText, /AI insights unavailable/i, "Demo AI Coach must replace unavailable state");
        assert.doesNotMatch(aiSectionText, /Based on 0 trades/i, "Demo AI Coach must reflect non-zero demo trades");
        session.assertClean("T1-F7-04");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F7-05",
    tier: 1,
    feature: "F7",
    title: "Journal Trade Drilldown SVG chart, leak/side/outcome filters, and CSV export",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/screener/journal`, { waitUntil: "domcontentloaded" });
        await session.page.getByRole("button", { name: /Load Demo Session/i }).click();

        const drillSvg = session.page.locator('svg[role="img"][aria-label="Selected trade chart"]');
        await drillSvg.waitFor({ state: "visible", timeout: 10_000 });
        assert.ok((await drillSvg.locator("polyline").count()) >= 1, "Trade drilldown SVG should render price polyline");

        await session.page.getByRole("button", { name: /^long$/i }).click();
        await session.page.getByRole("button", { name: /^losses$/i }).click();
        await session.page.getByRole("button", { name: /^Export CSV$/i }).waitFor({ state: "visible" });
        await session.page.getByRole("button", { name: /^Export CSV$/i }).click();
        session.assertClean("T1-F7-05");
      } finally {
        await session.close();
      }
    },
  },

  // =========================================================================
  // F8: Compact Header & Responsive Viewports (5 tests)
  // =========================================================================
  {
    id: "T1-F8-01",
    tier: 1,
    feature: "F8",
    title: "Desktop 1440x900 compact header height (<= 280px & < 35% viewport) and zero horizontal overflow",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser, { viewport: { width: 1440, height: 900 } });
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        const metrics = await session.page.evaluate(() => {
          const header = document.querySelector("header");
          const rect = header ? header.getBoundingClientRect() : null;
          return {
            headerHeight: rect ? rect.height : 9999,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            innerHeight: window.innerHeight,
          };
        });
        assert.ok(metrics.headerHeight <= 280, `Desktop header too tall: ${metrics.headerHeight}px (expected <= 280px)`);
        assert.ok(
          metrics.headerHeight < metrics.innerHeight * 0.35,
          `Desktop header ${metrics.headerHeight}px exceeds 35% of ${metrics.innerHeight}px`,
        );
        assert.ok(
          metrics.scrollWidth <= metrics.innerWidth,
          `Desktop horizontal overflow: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
        );
        session.assertClean("T1-F8-01");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F8-02",
    tier: 1,
    feature: "F8",
    title: "Mobile 500x772 header height < viewportHeight (no sticky lockout) and zero horizontal overflow",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser, { viewport: { width: 500, height: 772 } });
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        const metrics = await session.page.evaluate(() => {
          const header = document.querySelector("header");
          const rect = header ? header.getBoundingClientRect() : null;
          const pos = header ? getComputedStyle(header).position : "";
          return {
            headerHeight: rect ? rect.height : 9999,
            position: pos,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            innerHeight: window.innerHeight,
          };
        });
        if (metrics.position === "sticky" || metrics.position === "fixed") {
          assert.ok(
            metrics.headerHeight < metrics.innerHeight * 0.55,
            `Sticky mobile header locks viewport: ${metrics.headerHeight}px on ${metrics.innerHeight}px`,
          );
        } else {
          assert.ok(
            metrics.headerHeight < metrics.innerHeight,
            `Mobile header height ${metrics.headerHeight}px >= viewport ${metrics.innerHeight}px`,
          );
        }
        assert.ok(metrics.scrollWidth <= metrics.innerWidth, "Mobile 500px must have zero horizontal page overflow");
        session.assertClean("T1-F8-02");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F8-03",
    tier: 1,
    feature: "F8",
    title: "Mobile 390x844 responsive layout keeps table visible without horizontal page overflow",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser, { viewport: { width: 390, height: 844 } });
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        const check = await session.page.evaluate(() => {
          const row = document.querySelector('[data-index="0"]');
          const rect = row ? row.getBoundingClientRect() : null;
          return {
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            rowVisible: Boolean(rect && rect.height > 0 && rect.width > 0),
          };
        });
        assert.ok(check.rowVisible, "Table rows must remain visible on 390x844 mobile viewport");
        assert.ok(check.scrollWidth <= check.innerWidth, `Horizontal overflow on 390px: ${check.scrollWidth} > ${check.innerWidth}`);
        session.assertClean("T1-F8-03");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F8-04",
    tier: 1,
    feature: "F8",
    title: "All primary routes render with zero pageerror, console.error, and a11y form warnings",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        const routes = [
          "/",
          "/screener/bybit",
          "/screener/performers",
          "/screener/mexc/spaghetti/price",
          "/screener/watchlist",
          "/screener/journal",
        ];
        for (const route of routes) {
          await session.page.goto(`${ctx.baseUrl}${route}`, { waitUntil: "domcontentloaded" });
          await session.page.locator("h1").waitFor({ state: "visible", timeout: 12_000 });
          await session.page.waitForTimeout(200);
        }
        session.assertClean("T1-F8-04");
        session.assertNoA11yFormWarnings("T1-F8-04");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T1-F8-05",
    tier: 1,
    feature: "F8",
    title: "Header panels preserved in expected top-to-bottom arrangement",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser, { viewport: { width: 1440, height: 900 } });
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        const orderCheck = await session.page.evaluate(() => {
          const topOf = (el) => (el ? el.getBoundingClientRect().top : -1);
          const h1 = document.querySelector("h1");
          const search = document.querySelector('input[placeholder="Search symbols..."]');
          const scanner = Array.from(document.querySelectorAll("button")).find((b) =>
            /High Volume/i.test(b.textContent || ""),
          );
          const quickBar = document.querySelector('[data-testid="quick-filter-bar"]');
          const tfTab = Array.from(document.querySelectorAll("button")).find((b) =>
            /Orion Default/i.test(b.textContent || ""),
          );
          const firstRow = document.querySelector('[data-index="0"]');
          return {
            navTop: topOf(h1),
            toolbarTop: topOf(search),
            scannerTop: topOf(scanner),
            quickTop: topOf(quickBar),
            tfTop: topOf(tfTab),
            tableTop: topOf(firstRow),
          };
        });
        assert.ok(orderCheck.navTop >= 0 && orderCheck.toolbarTop >= orderCheck.navTop, "Toolbar must sit at/below Nav");
        assert.ok(orderCheck.scannerTop >= orderCheck.toolbarTop, "Scanners must sit below Toolbar");
        assert.ok(orderCheck.quickTop >= orderCheck.scannerTop, "Quick Filter must sit below Scanners");
        assert.ok(orderCheck.tfTop >= orderCheck.quickTop, "TF/Core Cols must sit below Quick Filter");
        assert.ok(orderCheck.tableTop > orderCheck.tfTop, "Table rows must sit below Header panels");
        session.assertClean("T1-F8-05");
      } finally {
        await session.close();
      }
    },
  },
];
