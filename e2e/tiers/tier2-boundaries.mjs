import assert from "node:assert/strict";
import {
  createIsolatedPage,
  installApiMocks,
  measurePerpChartHudOverlap,
} from "../lib/browser.mjs";
import {
  createPerformersFixture,
  createScreenerFixture,
  createSpaghettiFixture,
} from "../lib/fixtures.mjs";
import {
  assertKlinesResponseShape,
  assertScreenerResponseShape,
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

async function ensureCategoryBarOpen(page) {
  const onlyBtn = page.getByRole("button", { name: /^(?:🎯\s*)?Only$/i }).first();
  if (!(await onlyBtn.isVisible().catch(() => false))) {
    await page.getByRole("button", { name: /Categories/i }).click();
    await onlyBtn.waitFor({ state: "visible", timeout: 5_000 });
  }
}

async function clickWatchlistRemove(row) {
  const explicitBtn = row.locator('button[aria-label*="Remove" i], button[title*="Remove" i]');
  if ((await explicitBtn.count()) > 0) {
    await explicitBtn.first().click();
    return;
  }
  await row.getByRole("button", { name: /✕|×|remove|delete/i }).first().click();
}

function assertNeutralColor(colorStr, label) {
  const m = String(colorStr || "").match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  assert.ok(m, `${label}: expected computable rgb(...) color, got ${JSON.stringify(colorStr)}`);
  const r = Number(m[1]);
  const g = Number(m[2]);
  const b = Number(m[3]);
  const spread = Math.max(r, g, b) - Math.min(r, g, b);
  assert.ok(
    spread <= 20,
    `${label}: expected neutral muted gray color (max-min <= 20), got ${colorStr} (r=${r}, g=${g}, b=${b})`,
  );
}

export const tier2Tests = [
  // =========================================================================
  // F1: Primary Screener Routes & Multi-Exchange API Boundaries (5 tests)
  // =========================================================================
  {
    id: "T2-F1-01",
    tier: 2,
    feature: "F1",
    title: "Unknown /screener/unknown-exchange returns HTTP 404",
    async run(ctx) {
      const res = await fetchHtml("/screener/unknown-exchange", { baseUrl: ctx.baseUrl });
      assert.equal(res.status, 404, `Expected 404 on unknown exchange route, got ${res.status}`);
    },
  },
  {
    id: "T2-F1-02",
    tier: 2,
    feature: "F1",
    title: "Live /api/screener/mexc?symbols=BTC_USDT&partial=1 returns partial response",
    async run(ctx) {
      const res = await fetchJson("/api/screener/mexc?symbols=BTC_USDT&partial=1", {
        baseUrl: ctx.baseUrl,
        timeoutMs: 25_000,
      });
      assert.equal(res.status, 200, `Expected 200 on partial screener request, got ${res.status}`);
      assertScreenerResponseShape(res.json, { requireRows: true });
      assert.ok(res.json.rows.some((r) => r.symbol === "BTC_USDT"), "Partial response should include BTC_USDT");
    },
  },
  {
    id: "T2-F1-03",
    tier: 2,
    feature: "F1",
    title: "Live /api/screener/mexc with >25 symbols truncates/handles cleanly",
    async run(ctx) {
      const symbols = Array.from({ length: 30 }, (_, i) => `SYM${i}_USDT`);
      symbols[0] = "BTC_USDT";
      symbols[1] = "ETH_USDT";
      const res = await fetchJson(`/api/screener/mexc?symbols=${encodeURIComponent(symbols.join(","))}&partial=1`, {
        baseUrl: ctx.baseUrl,
        timeoutMs: 25_000,
      });
      assert.equal(res.status, 200, `Expected 200 when >25 symbols requested, got ${res.status}`);
      assertScreenerResponseShape(res.json);
      assert.ok(res.json.rows.length <= 25, `Expected truncated <= 25 rows, got ${res.json.rows.length}`);
    },
  },
  {
    id: "T2-F1-04",
    tier: 2,
    feature: "F1",
    title: "Live /api/screener/binance graceful 200 fallback contract",
    async run(ctx) {
      const res = await fetchJson("/api/screener/binance", {
        baseUrl: ctx.baseUrl,
        timeoutMs: 25_000,
      });
      assert.equal(res.status, 200, `Expected HTTP 200 on /api/screener/binance even if geo-blocked, got ${res.status}`);
      assertScreenerResponseShape(res.json);
      if (res.json.rows.length === 0) {
        assert.equal(typeof res.json.warning, "string", "Empty binance fallback must include warning message");
      }
    },
  },
  {
    id: "T2-F1-05",
    tier: 2,
    feature: "F1",
    title: "Screener API 500 error state renders error banner + Retry CTA that recovers",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser, {
        allowConsolePatterns: [/status of 500/i, /Failed to load resource/i],
      });
      try {
        let shouldFail = true;
        await installApiMocks(session.page, {
          screener: (ex) => {
            if (shouldFail) {
              return { status: 500, body: { error: "Upstream unavailable" } };
            }
            return { status: 200, body: createScreenerFixture(ex) };
          },
        });
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await session.page.getByText(/Failed to load/i).waitFor({ state: "visible", timeout: 10_000 });
        const retryBtn = session.page.getByRole("button", { name: /Retry/i });
        await retryBtn.waitFor({ state: "visible", timeout: 5_000 });

        shouldFail = false;
        await retryBtn.click();
        await waitForScreenerReady(session.page);
        assert.ok((await session.page.locator("[data-index]").count()) > 0, "Retry must recover screener table rows");
        session.assertClean("T2-F1-05");
      } finally {
        await session.close();
      }
    },
  },

  // =========================================================================
  // F2: Market Klines, Performers & Spaghetti Boundaries (6 tests)
  // =========================================================================
  {
    id: "T2-F2-01",
    tier: 2,
    feature: "F2",
    title: "Live /api/klines/mexc without symbol returns HTTP 400",
    async run(ctx) {
      const res = await fetchJson("/api/klines/mexc", { baseUrl: ctx.baseUrl });
      assert.equal(res.status, 400, `Expected 400 when symbol missing, got ${res.status}`);
      assert.ok(res.json?.error, "Expected JSON error message");
    },
  },
  {
    id: "T2-F2-02",
    tier: 2,
    feature: "F2",
    title: "Live /api/klines/mexc?symbol=BTC_USDT&limit=10 and limit=9999 clamp cleanly",
    async run(ctx) {
      const [lowRes, highRes] = await Promise.all([
        fetchJson("/api/klines/mexc?symbol=BTC_USDT&interval=15&limit=10", { baseUrl: ctx.baseUrl, timeoutMs: 25_000 }),
        fetchJson("/api/klines/mexc?symbol=BTC_USDT&interval=15&limit=9999", { baseUrl: ctx.baseUrl, timeoutMs: 25_000 }),
      ]);
      assert.equal(lowRes.status, 200);
      assert.equal(highRes.status, 200);
      assertKlinesResponseShape(lowRes.json);
      assertKlinesResponseShape(highRes.json);
      assert.ok(highRes.json.bars.length <= 500, `Expected limit=9999 clamped <= 500 bars, got ${highRes.json.bars.length}`);
    },
  },
  {
    id: "T2-F2-03",
    tier: 2,
    feature: "F2",
    title: "Live /api/performers/mexc?period=invalid returns HTTP 400",
    async run(ctx) {
      const res = await fetchJson("/api/performers/mexc?period=invalid", { baseUrl: ctx.baseUrl });
      assert.equal(res.status, 400, `Expected 400 for invalid period, got ${res.status}`);
      assert.ok(res.json?.error, "Expected JSON error message");
    },
  },
  {
    id: "T2-F2-04",
    tier: 2,
    feature: "F2",
    title: "Live /api/journal/trade-chart missing params returns HTTP 400",
    async run(ctx) {
      const res = await fetchJson("/api/journal/trade-chart", { baseUrl: ctx.baseUrl });
      assert.equal(res.status, 400, `Expected 400 when query params missing, got ${res.status}`);
      assert.ok(res.json?.error, "Expected JSON error message");
    },
  },
  {
    id: "T2-F2-05",
    tier: 2,
    feature: "F2",
    title: "Performers period === '24h' renders zero duplicate 24h % column headers",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page, {
          performers: (period) => createPerformersFixture(period),
        });
        await session.page.goto(`${ctx.baseUrl}/screener/performers`, { waitUntil: "domcontentloaded" });
        await session.page.getByText("PEPE", { exact: false }).first().waitFor({ state: "visible", timeout: 10_000 });

        const header24hCount = await session.page.evaluate(() => {
          const ths = Array.from(document.querySelectorAll("thead th"));
          return ths.filter((th) => /24h\s*%/i.test(th.textContent || "")).length;
        });
        assert.equal(header24hCount, 1, `Expected exactly 1 '24h %' column header when period=24h, found ${header24hCount}`);
        session.assertClean("T2-F2-05");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F2-06",
    tier: 2,
    feature: "F2",
    title: "Spaghetti Top Vol Lines boundary (5 and 90) and exclude filter",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page, {
          spaghetti: (ex) => createSpaghettiFixture(ex),
        });
        await session.page.goto(`${ctx.baseUrl}/screener/mexc/spaghetti/price`, { waitUntil: "domcontentloaded" });
        const chart = session.page.locator('svg[role="img"][aria-label*="Price Spaghetti"]');
        await chart.waitFor({ state: "visible", timeout: 15_000 });

        const topInput = session.page.locator('input[type="number"]').first();
        await topInput.fill("5");
        await session.page.waitForTimeout(100);
        assert.equal(await chart.locator("polyline").count(), 5, "Top Vol Lines=5 should render 5 polylines");

        await topInput.fill("90");
        await session.page.waitForTimeout(100);
        assert.equal(await chart.locator("polyline").count(), 11, "Top Vol Lines=90 should render all 11 fixture series");

        await session.page.getByPlaceholder("Exclude: BTC,ETH,SOL").fill("BTC,ETH");
        await session.page.waitForTimeout(100);
        assert.equal(await chart.locator("polyline").count(), 9, "Excluding BTC,ETH should reduce polylines to 9");
        session.assertClean("T2-F2-06");
      } finally {
        await session.close();
      }
    },
  },

  // =========================================================================
  // F3: Search, Filters, Scanners & Keyboard Boundaries (6 tests)
  // =========================================================================
  {
    id: "T2-F3-01",
    tier: 2,
    feature: "F3",
    title: "Zero-match search renders empty-state card (not 0px collapse) and Reset all filters restores rows",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.getByPlaceholder("Search symbols...").fill("NOTFOUND123");
        await session.page.waitForFunction(() => document.querySelectorAll("[data-index]").length === 0);

        const resetBtn = session.page.getByRole("button", { name: /Reset.*filter/i }).first();
        await resetBtn.waitFor({ state: "visible", timeout: 5_000 });
        const box = await resetBtn.boundingBox();
        assert.ok(box && box.height > 10, "Empty-state card and Reset CTA must not collapse to 0px");

        await resetBtn.click();
        await session.page.waitForFunction(() => document.querySelectorAll("[data-index]").length > 1);
        session.assertClean("T2-F3-01");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F3-02",
    tier: 2,
    feature: "F3",
    title: "Quick Filter invalid text shows validation hint",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.getByTestId("quick-filter-input").fill("abc");
        await session.page.getByText(/Enter a number like 1k, 50k, 10m, 2\.5/i).waitFor({
          state: "visible",
          timeout: 5_000,
        });
        session.assertClean("T2-F3-02");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F3-03",
    tier: 2,
    feature: "F3",
    title: "Quick Filter between operator (100m to 600m) enforces inclusive bounds",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.getByTestId("quick-filter-op").selectOption("between");
        await session.page.getByTestId("quick-filter-input").fill("100m");
        await session.page.getByTestId("quick-filter-input-max").fill("600m");
        await session.page.getByTestId("quick-filter-add").click();

        await session.page.waitForTimeout(100);
        const rowsText = await session.page.locator("[data-index]").allInnerTexts();
        assert.ok(rowsText.length > 0, "Expected rows in 100m..600m volume range");
        assert.ok(!rowsText.some((t) => /\bBTC\b/.test(t)), "BTC ($2.45B vol) must be excluded by <=600m upper bound");
        assert.ok(rowsText.some((t) => /\bSUI\b/.test(t)), "SUI ($410M vol) must be included in 100m..600m");
        session.assertClean("T2-F3-03");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F3-04",
    tier: 2,
    feature: "F3",
    title: "Quick Filter handles negative, zero, 1b, and 1t shorthand parsing",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        const input = session.page.getByTestId("quick-filter-input");
        const preview = session.page.getByTestId("quick-filter-live-preview");

        for (const val of ["0", "-5", "1b", "1t"]) {
          await input.fill(val);
          const txt = await preview.innerText();
          assert.match(txt, /Live:/i, `Expected valid live preview for shorthand "${val}", got: ${txt}`);
          assert.doesNotMatch(txt, /Enter a number/i, `Shorthand "${val}" should parse cleanly`);
        }
        session.assertClean("T2-F3-04");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F3-05",
    tier: 2,
    feature: "F3",
    title: "Global '/' shortcut does not steal focus when typing inside another input",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        const hideInput = session.page.getByPlaceholder("BTC,ETH");
        await hideInput.click();
        await session.page.keyboard.type("BTC/");

        const activePlaceholder = await session.page.evaluate(
          () => document.activeElement?.getAttribute("placeholder") || "",
        );
        assert.equal(activePlaceholder, "BTC,ETH", "Typing '/' inside Hide input must not jump focus to Search");
        session.assertClean("T2-F3-05");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F3-06",
    tier: 2,
    feature: "F3",
    title: "Escape closes open inline chart cleanly",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.locator('[data-index="0"] > div').first().click();
        await session.page.locator('[data-inline-dropdown="true"]').waitFor({ state: "visible", timeout: 8_000 });

        await session.page.keyboard.press("Escape");
        await session.page.locator('[data-inline-dropdown="true"]').waitFor({ state: "hidden", timeout: 5_000 });
        session.assertClean("T2-F3-06");
      } finally {
        await session.close();
      }
    },
  },

  // =========================================================================
  // F4: Table Ergonomics, Formatting & Validation Boundaries (6 tests)
  // =========================================================================
  {
    id: "T2-F4-01",
    tier: 2,
    feature: "F4",
    title: "Initial loading state renders pulsing skeleton rows before data arrives",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        let releaseFetch;
        const gate = new Promise((resolve) => {
          releaseFetch = resolve;
        });
        await installApiMocks(session.page, {
          screener: async (ex) => {
            await gate;
            return createScreenerFixture(ex);
          },
        });

        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        const skeleton = session.page.locator(".animate-pulse").first();
        await skeleton.waitFor({ state: "visible", timeout: 8_000 });
        assert.ok((await session.page.locator(".animate-pulse").count()) >= 3, "Expected multiple pulsing skeleton rows");

        releaseFetch();
        await waitForScreenerReady(session.page);
        session.assertClean("T2-F4-01");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F4-02",
    tier: 2,
    feature: "F4",
    title: "Near-zero funding (0.0000001) renders muted neutral color styling",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        const ethRow = session.page.locator("[data-index]", { hasText: "ETH" }).first();
        const fundingInfo = await ethRow.evaluate((el) => {
          const leaves = Array.from(el.querySelectorAll("div, span"));
          const fundingCell = leaves.find(
            (c) => c.children.length === 0 && /0\.0000/.test(c.textContent || ""),
          );
          if (!fundingCell) return null;
          return {
            text: (fundingCell.textContent || "").trim(),
            className: fundingCell.className || "",
            color: getComputedStyle(fundingCell).color,
          };
        });
        assert.ok(fundingInfo, "Expected ETH near-zero funding leaf cell");
        assert.doesNotMatch(
          fundingInfo.className,
          /text-emerald|text-green|text-\[#00ff88\]|text-\[#3ee0a1\]|text-rose|text-red|text-\[#ff4466\]|text-\[#ff6b81\]|var\(--up|var\(--down/i,
          `Near-zero funding must be neutral/muted, got class: ${fundingInfo.className}`,
        );
        assertNeutralColor(fundingInfo.color, "ETH near-zero funding");
        session.assertClean("T2-F4-02");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F4-03",
    tier: 2,
    feature: "F4",
    title: "Prices >= 1,000 display comma grouping across multiple contracts",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        const bodyText = await session.page.locator("body").innerText();
        assert.match(bodyText, /60,609/, "BTC 60609.5 must render with comma grouping");
        assert.match(bodyText, /3,245/, "ETH 3245.75 must render with comma grouping");
        session.assertClean("T2-F4-03");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F4-04",
    tier: 2,
    feature: "F4",
    title: "Sector badges render human-readable formatted labels instead of raw uppercase slugs",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await ensureCategoryBarOpen(session.page);
        const aiAppBtn = session.page.locator("header button", { hasText: /AI App/i }).first();
        await aiAppBtn.waitFor({ state: "visible", timeout: 5_000 });
        const aiAppText = (await aiAppBtn.textContent()) || "";
        assert.ok(aiAppText.includes("AI App"), `Expected formatted "AI App" label in category bar, got: ${aiAppText}`);
        const headerText = await session.page.locator("header").evaluate((el) => el.textContent || "");
        assert.ok(!headerText.includes("AIAPPLICATIONLAYER"), "Raw slug AIAPPLICATIONLAYER must be human-formatted");
        session.assertClean("T2-F4-04");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F4-05",
    tier: 2,
    feature: "F4",
    title: "Table rows maintain uniform ~37px height across consecutive rows",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        const heights = await session.page.evaluate(() => {
          return [0, 1, 2, 3].map((i) => {
            const row = document.querySelector(`[data-index="${i}"] > div`);
            return row ? Math.round(row.getBoundingClientRect().height) : 0;
          });
        });
        assert.ok(heights[0] >= 35 && heights[0] <= 40, `Expected ~37px row height, got ${heights[0]}`);
        assert.ok(heights.every((h) => h === heights[0]), `All consecutive rows must have identical height: ${heights}`);
        session.assertClean("T2-F4-05");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F4-06",
    tier: 2,
    feature: "F4",
    title: "Alerts drawer rejects empty threshold submission cleanly",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.getByRole("button", { name: /^(?:🔔\s*)?Alerts(?:\s*\d+)?$/i }).click();
        await session.page.getByText(/Real-Time Market Alerts/i).waitFor({ state: "visible", timeout: 8_000 });

        const beforeRules = await session.page.evaluate(() =>
          JSON.parse(window.localStorage.getItem("mexc-screener-alert-rules-v1") || "[]").length,
        );
        const thresholdInput = session.page.getByPlaceholder("e.g. 1k, 50k, 2.5");
        await thresholdInput.fill("");
        const addRuleBtn = session.page.getByRole("button", { name: /\+ Add Live Alert Rule/i });
        assert.equal(await addRuleBtn.isDisabled(), true, "Submit button must be disabled for empty threshold");
        await thresholdInput.press("Enter");
        const afterRules = await session.page.evaluate(() =>
          JSON.parse(window.localStorage.getItem("mexc-screener-alert-rules-v1") || "[]").length,
        );
        assert.equal(afterRules, beforeRules, "Empty threshold must not create an invalid alert rule");
        session.assertClean("T2-F4-06");
      } finally {
        await session.close();
      }
    },
  },

  // =========================================================================
  // F5: PerpChart HUD & Dock Mode Boundaries (5 tests)
  // =========================================================================
  {
    id: "T2-F5-01",
    tier: 2,
    feature: "F5",
    title: "PerpChart HUD in narrow Sidebar (Compact) mode has zero bounding-box overlap",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser, { viewport: { width: 1440, height: 900 } });
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.locator('[data-index="0"] > div').first().click();
        await dockButton(session.page, "Sidebar").click();
        await session.page.getByRole("button", { name: /Compact/i }).click();
        await session.page.locator("canvas").first().waitFor({ state: "visible", timeout: 8_000 });

        const overlap = await measurePerpChartHudOverlap(session.page);
        assert.equal(overlap.missing, false, `Expected PerpChart HUD legend and controls in Compact Sidebar mode: ${JSON.stringify(overlap)}`);
        assert.ok(overlap.legendRowCount >= 1, "Expected at least 1 visible legend row");
        assert.equal(overlap.overlaps.length, 0, `PerpChart legend rows overlapped controls: ${JSON.stringify(overlap)}`);
        session.assertClean("T2-F5-01");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F5-02",
    tier: 2,
    feature: "F5",
    title: "PerpChart overlay deduplicates MA36 / MA60 controls",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.locator('[data-index="0"] > div').first().click();
        await session.page.locator("canvas").first().waitFor({ state: "visible", timeout: 8_000 });

        const maCounts = await session.page.evaluate(() => {
          const canvas = document.querySelector("canvas");
          const chartContainer = canvas?.parentElement;
          if (!chartContainer) return { ma36: 0, ma60: 0 };
          const btns = Array.from(chartContainer.querySelectorAll("button"));
          return {
            ma36: btns.filter((b) => /MA\s*36/i.test(b.textContent || "")).length,
            ma60: btns.filter((b) => /MA\s*60/i.test(b.textContent || "")).length,
          };
        });
        assert.ok(maCounts.ma36 <= 1, `Expected <= 1 MA36 toggle inside PerpChart overlay, found ${maCounts.ma36}`);
        assert.ok(maCounts.ma60 <= 1, `Expected <= 1 MA60 toggle inside PerpChart overlay, found ${maCounts.ma60}`);
        session.assertClean("T2-F5-02");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F5-03",
    tier: 2,
    feature: "F5",
    title: "PerpChart handles empty bars: [] klines payload gracefully without crashing",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page, {
          klines: (ex, symbol, interval) => ({
            exchange: ex,
            symbol,
            interval,
            intervalSeconds: 900,
            bars: [],
          }),
        });
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);
        await session.page.locator('[data-index="0"] > div').first().click();
        await session.page.locator("canvas").first().waitFor({ state: "visible", timeout: 8_000 });
        await session.page.waitForTimeout(200);
        session.assertClean("T2-F5-03");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F5-04",
    tier: 2,
    feature: "F5",
    title: "PerpChart Measure, Auto Fit, and zoom +/- boundary clicks remain stable",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);
        await session.page.locator('[data-index="0"] > div').first().click();
        await session.page.locator("canvas").first().waitFor({ state: "visible", timeout: 8_000 });

        const zoomIn = session.page
          .locator('button[title*="Zoom In" i], button[aria-label*="Zoom In" i]')
          .or(session.page.getByRole("button", { name: /^(?:Zoom\s*In|\+|＋)$/i }))
          .first();
        const zoomOut = session.page
          .locator('button[title*="Zoom Out" i], button[aria-label*="Zoom Out" i]')
          .or(session.page.getByRole("button", { name: /^(?:Zoom\s*Out|-|－)$/i }))
          .first();
        for (let i = 0; i < 6; i += 1) await zoomIn.click();
        for (let i = 0; i < 10; i += 1) await zoomOut.click();
        await session.page.getByRole("button", { name: /Auto Fit/i }).click();
        await session.page.getByRole("button", { name: /Measure/i }).click();
        session.assertClean("T2-F5-04");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F5-05",
    tier: 2,
    feature: "F5",
    title: "Dropdown inline chart opens and closes cleanly when clicking the same row twice",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        const row0 = session.page.locator('[data-index="0"] > div').first();
        await row0.click();
        await session.page.locator('[data-inline-dropdown="true"]').waitFor({ state: "visible", timeout: 8_000 });

        await row0.click();
        await session.page.locator('[data-inline-dropdown="true"]').waitFor({ state: "hidden", timeout: 5_000 });
        session.assertClean("T2-F5-05");
      } finally {
        await session.close();
      }
    },
  },

  // =========================================================================
  // F6: Watchlist & Cross-Route Boundaries (5 tests)
  // =========================================================================
  {
    id: "T2-F6-01",
    tier: 2,
    feature: "F6",
    title: "Watchlist empty state displays empty card and populate CTA",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/screener/watchlist`, { waitUntil: "domcontentloaded" });
        await session.page.getByText(/Your watchlist is currently empty/i).waitFor({ state: "visible", timeout: 10_000 });
        await session.page.getByRole("button", { name: /Populate MEXC Core Watchlist/i }).waitFor({ state: "visible" });
        session.assertClean("T2-F6-01");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F6-02",
    tier: 2,
    feature: "F6",
    title: "Corrupted JSON in mexc-screener-watchlist-v1 recovers gracefully",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser, {
        initialLocalStorage: {
          "mexc-screener-watchlist-v1": "{not-valid-json[[[",
        },
      });
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/screener/watchlist`, { waitUntil: "domcontentloaded" });
        await session.page.getByText(/Your watchlist is currently empty/i).waitFor({ state: "visible", timeout: 10_000 });
        session.assertClean("T2-F6-02");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F6-03",
    tier: 2,
    feature: "F6",
    title: "Adding duplicate symbol to Watchlist deduplicates cleanly",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/screener/watchlist`, { waitUntil: "domcontentloaded" });
        await session.page.locator("h1").waitFor({ state: "visible", timeout: 10_000 });

        const input = session.page.getByPlaceholder(/Add symbol/i);
        const addBtn = session.page.getByRole("button", { name: /\+ Add to Watchlist/i });
        await input.fill("BTC");
        await addBtn.click();
        await input.fill("BTC_USDT");
        await addBtn.click();

        await session.page.getByText("BTC", { exact: false }).first().waitFor({ state: "visible", timeout: 8_000 });
        assert.equal(await session.page.locator("tbody tr").count(), 1, "Duplicate symbol must remain deduplicated to 1 row");
        session.assertClean("T2-F6-03");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F6-04",
    tier: 2,
    feature: "F6",
    title: "Removing the last starred symbol returns Watchlist to empty state",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser, {
        initialLocalStorage: {
          "mexc-screener-watchlist-v1": JSON.stringify(["mexc:BTC_USDT"]),
        },
      });
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/screener/watchlist`, { waitUntil: "domcontentloaded" });
        await session.page.locator("tbody tr").first().waitFor({ state: "visible", timeout: 10_000 });

        await clickWatchlistRemove(session.page.locator("tbody tr").first());
        await session.page.getByText(/Your watchlist is currently empty/i).waitFor({ state: "visible", timeout: 8_000 });
        session.assertClean("T2-F6-04");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F6-05",
    tier: 2,
    feature: "F6",
    title: "Cross-exchange keys (mexc:BTC_USDT vs bybit:BTCUSDT) remain distinct",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser, {
        initialLocalStorage: {
          "mexc-screener-watchlist-v1": JSON.stringify(["mexc:BTC_USDT", "bybit:BTCUSDT"]),
        },
      });
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/screener/watchlist`, { waitUntil: "domcontentloaded" });
        await session.page.locator("tbody tr").nth(1).waitFor({ state: "visible", timeout: 10_000 });
        const rowsText = await session.page.locator("tbody").innerText();
        assert.ok(rowsText.includes("MEXC") && rowsText.includes("Bybit"), "Both MEXC and Bybit rows must be displayed");
        session.assertClean("T2-F6-05");
      } finally {
        await session.close();
      }
    },
  },

  // =========================================================================
  // F7: Execution Journal Boundaries (5 tests)
  // =========================================================================
  {
    id: "T2-F7-01",
    tier: 2,
    feature: "F7",
    title: "Journal 0.00 USDT PnL values render with neutral styling (not emerald/green)",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/screener/journal`, { waitUntil: "domcontentloaded" });
        await session.page.getByText(/Net PnL/i).waitFor({ state: "visible", timeout: 10_000 });

        const netPnlInfo = await session.page.evaluate(() => {
          const allDivs = Array.from(document.querySelectorAll("div"));
          const card = allDivs.find((el) => {
            const children = Array.from(el.children);
            return (
              children.some((c) => c.textContent?.trim() === "Net PnL") &&
              children.some((c) => /0\.00\s*USDT/i.test(c.textContent || ""))
            );
          });
          if (!card) return null;
          const valEl = Array.from(card.children).find((c) => /0\.00\s*USDT/i.test(c.textContent || ""));
          if (!valEl) return null;
          return {
            text: (valEl.textContent || "").trim(),
            className: valEl.className || "",
            color: getComputedStyle(valEl).color,
          };
        });
        assert.ok(netPnlInfo, "Expected Net PnL StatCard with 0.00 USDT value element");
        assert.doesNotMatch(
          netPnlInfo.className,
          /text-emerald|text-green|text-\[#00ff88\]|text-\[#3ee0a1\]|text-rose|text-red|text-\[#ff4466\]|text-\[#ff6b81\]|var\(--up|var\(--down/i,
          `0.00 USDT PnL must use neutral styling, got class: ${netPnlInfo.className}`,
        );
        assertNeutralColor(netPnlInfo.color, "Journal Net PnL 0.00 USDT");
        session.assertClean("T2-F7-01");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F7-02",
    tier: 2,
    feature: "F7",
    title: "Journal empty trades warning banner exposes Preview with Demo Trades and Import CSV History",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/screener/journal`, { waitUntil: "domcontentloaded" });
        await session.page.getByRole("button", { name: /Preview with Demo Trades/i }).waitFor({
          state: "visible",
          timeout: 10_000,
        });
        await session.page.getByRole("button", { name: /Import CSV History/i }).waitFor({ state: "visible" });
        session.assertClean("T2-F7-02");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F7-03",
    tier: 2,
    feature: "F7",
    title: "Journal CSV import with malformed/empty lines handles gracefully",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/screener/journal`, { waitUntil: "domcontentloaded" });
        await session.page.getByText(/MEXC Execution Journal/i).waitFor({ state: "visible", timeout: 10_000 });

        const fileInput = session.page.locator('input[type="file"][accept=".csv"]');
        await fileInput.setInputFiles({
          name: "bad.csv",
          mimeType: "text/csv",
          buffer: Buffer.from("invalid_header_only\n"),
        });
        await session.page.waitForTimeout(150);
        await session.page.getByText(/MEXC Execution Journal/i).waitFor({ state: "visible" });
        session.assertClean("T2-F7-03");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F7-04",
    tier: 2,
    feature: "F7",
    title: "Journal symbol search matching zero trades renders empty filtered list cleanly",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/screener/journal`, { waitUntil: "domcontentloaded" });
        await session.page.getByRole("button", { name: /Load Demo Session/i }).click();
        await session.page.getByText(/Recent Trades/i).waitFor({ state: "visible", timeout: 8_000 });

        await session.page.getByPlaceholder("Symbol search...").fill("ZZZZ_NONE");
        await session.page.getByText(/Recent Trades \(0\)/i).waitFor({ state: "visible", timeout: 5_000 });
        session.assertClean("T2-F7-04");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F7-05",
    tier: 2,
    feature: "F7",
    title: "Journal range toggle persists across 24h vs All in localStorage",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/screener/journal`, { waitUntil: "domcontentloaded" });
        await session.page.getByText(/MEXC Execution Journal/i).waitFor({ state: "visible", timeout: 10_000 });

        await session.page.getByRole("button", { name: /^24h$/i }).click();
        await session.page.waitForFunction(() => window.localStorage.getItem("journalRange") === "24h");
        await session.page.reload({ waitUntil: "domcontentloaded" });
        const persisted = await session.page.evaluate(() => window.localStorage.getItem("journalRange"));
        assert.equal(persisted, "24h", "journalRange=24h should persist across reload");
        session.assertClean("T2-F7-05");
      } finally {
        await session.close();
      }
    },
  },

  // =========================================================================
  // F8: Compact Header, Responsive & Accessibility Boundaries (5 tests)
  // =========================================================================
  {
    id: "T2-F8-01",
    tier: 2,
    feature: "F8",
    title: "Mobile 390x844 has zero horizontal page overflow across /, performers, watchlist, journal",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser, { viewport: { width: 390, height: 844 } });
      try {
        await installApiMocks(session.page);
        for (const route of ["/", "/screener/performers", "/screener/watchlist", "/screener/journal"]) {
          await session.page.goto(`${ctx.baseUrl}${route}`, { waitUntil: "domcontentloaded" });
          await session.page.locator("h1").waitFor({ state: "visible", timeout: 12_000 });
          await session.page.waitForTimeout(150);
          const overflow = await session.page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }));
          assert.ok(
            overflow.scrollWidth <= overflow.innerWidth,
            `Horizontal overflow on ${route} at 390px: ${overflow.scrollWidth} > ${overflow.innerWidth}`,
          );
        }
        session.assertClean("T2-F8-01");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F8-02",
    tier: 2,
    feature: "F8",
    title: "Viewport 500x772 leaves substantial visible viewport below header",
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
            bottom: rect ? rect.bottom : 9999,
            height: rect ? rect.height : 9999,
            position: pos,
            innerHeight: window.innerHeight,
          };
        });
        if (metrics.position === "sticky" || metrics.position === "fixed") {
          assert.ok(
            metrics.innerHeight - metrics.height >= 350,
            `Sticky header leaves only ${metrics.innerHeight - metrics.height}px on 500x772`,
          );
        } else {
          assert.ok(metrics.height < metrics.innerHeight, "Header must be shorter than 772px viewport");
        }
        session.assertClean("T2-F8-02");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F8-03",
    tier: 2,
    feature: "F8",
    title: "Desktop 1440x900 sticky header does not clip OrionFilterModal, Columns, or Alerts drawers",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser, { viewport: { width: 1440, height: 900 } });
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.getByRole("button", { name: /^Filters(\s*\(\d+\))?$/i }).click();
        const filterBox = await session.page.getByTestId("orion-filter-modal").boundingBox();
        assert.ok(filterBox && filterBox.y >= 0 && filterBox.height > 200, "Filter modal must not be clipped");
        await session.page.getByTestId("orion-filter-modal").getByRole("button", { name: /^(?:(?:✕\s*)?Close|Close Filter Builder)$/i }).click();

        await session.page.getByRole("button", { name: /^Columns\s*\(\d+\)$/i }).click();
        await session.page.getByRole("button", { name: /Close Column Visibility/i }).click();

        await session.page.getByRole("button", { name: /^(?:🔔\s*)?Alerts(?:\s*\d+)?$/i }).click();
        await session.page.getByText(/Real-Time Market Alerts/i).waitFor({ state: "visible" });
        await session.page.mouse.click(20, 20);
        session.assertClean("T2-F8-03");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F8-04",
    tier: 2,
    feature: "F8",
    title: "Keyboard ArrowDown/j & ArrowUp/k navigation steps rows safely at first/last boundaries",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.locator('[data-index="0"] > div').first().click();
        await session.page.locator('[data-inline-dropdown="true"]').waitFor({ state: "visible", timeout: 8_000 });

        await session.page.keyboard.press("ArrowUp");
        await session.page.keyboard.press("k");
        for (let i = 0; i < 15; i += 1) {
          await session.page.keyboard.press("j");
        }
        await session.page.keyboard.press("ArrowDown");
        session.assertClean("T2-F8-04");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T2-F8-05",
    tier: 2,
    feature: "F8",
    title: "Form controls across primary routes have accessible id, name, or aria-label",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        const routes = [
          "/",
          "/screener/performers",
          "/screener/watchlist",
          "/screener/mexc/spaghetti/price",
          "/screener/journal",
        ];
        const collectUnlabeled = async () =>
          session.page.evaluate(() => {
            const controls = Array.from(document.querySelectorAll("input, select, textarea"));
            return controls
              .filter((el) => {
                if (el.getAttribute("type") === "file" && el.classList.contains("hidden")) return false;
                const hasId = Boolean(el.id);
                const hasName = Boolean(el.getAttribute("name"));
                const hasAria = Boolean(el.getAttribute("aria-label") || el.getAttribute("aria-labelledby"));
                return !hasId && !hasName && !hasAria;
              })
              .map((el) => el.outerHTML.slice(0, 120));
          });

        for (const route of routes) {
          await session.page.goto(`${ctx.baseUrl}${route}`, { waitUntil: "domcontentloaded" });
          await session.page.locator("h1").waitFor({ state: "visible", timeout: 12_000 });
          await session.page.waitForTimeout(150);

          const unlabeled = await collectUnlabeled();
          assert.deepEqual(unlabeled, [], `Unlabeled form controls on ${route}: ${unlabeled.join("; ")}`);

          if (route === "/") {
            await session.page.getByRole("button", { name: /^Filters(\s*\(\d+\))?$/i }).click();
            const filterModal = session.page.getByTestId("orion-filter-modal");
            await filterModal.waitFor({ state: "visible", timeout: 8_000 });
            const modalUnlabeled = await collectUnlabeled();
            assert.deepEqual(
              modalUnlabeled,
              [],
              `Unlabeled form controls in OrionFilterModal: ${modalUnlabeled.join("; ")}`,
            );
            await filterModal.getByRole("button", { name: /^(?:(?:✕\s*)?Close|Close Filter Builder)$/i }).click();
            await filterModal.waitFor({ state: "hidden", timeout: 5_000 });

            await session.page.getByRole("button", { name: /^(?:🔔\s*)?Alerts(?:\s*\d+)?$/i }).click();
            await session.page.getByText(/Real-Time Market Alerts/i).waitFor({ state: "visible", timeout: 8_000 });
            const alertsUnlabeled = await collectUnlabeled();
            assert.deepEqual(
              alertsUnlabeled,
              [],
              `Unlabeled form controls in OrionAlertsDrawer: ${alertsUnlabeled.join("; ")}`,
            );
            await session.page.mouse.click(20, 20);
            await session.page.getByText(/Real-Time Market Alerts/i).waitFor({ state: "hidden", timeout: 5_000 });
          }
        }
        session.assertClean("T2-F8-05");
        session.assertNoA11yFormWarnings("T2-F8-05");
      } finally {
        await session.close();
      }
    },
  },
];
