import assert from "node:assert/strict";
import {
  createIsolatedPage,
  installApiMocks,
} from "../lib/browser.mjs";
import {
  createPerformersFixture,
  createSpaghettiFixture,
} from "../lib/fixtures.mjs";

async function waitForScreenerReady(page) {
  await page.locator("h1").waitFor({ state: "visible", timeout: 15_000 });
  await page.locator('[data-index="0"]').waitFor({ state: "visible", timeout: 15_000 });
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

export const tier4Tests = [
  {
    id: "T4-01",
    tier: 4,
    feature: "F1+F3+F5+F6",
    title: "Momentum Trader Workflow: MEXC -> '/' shortcut -> High Volume -> PerpChart + Orderflow -> Star -> Watchlist",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.keyboard.press("/");
        await session.page.keyboard.type("SOL");
        await session.page.getByRole("button", { name: /High Volume/i }).click();
        await session.page.waitForFunction(() => document.querySelectorAll("[data-index]").length === 1);

        await session.page.locator('[data-index="0"] > div').first().click();
        await session.page.locator("canvas").first().waitFor({ state: "visible", timeout: 8_000 });
        const matrixToggle = session.page.getByText(/Multi-Timeframe Orderflow Matrix/i);
        const vdeltaRow = session.page.getByText(/VDelta \$/i);
        await vdeltaRow.waitFor({ state: "visible", timeout: 5_000 });
        await matrixToggle.click();
        await vdeltaRow.waitFor({ state: "hidden", timeout: 5_000 });
        await matrixToggle.click();
        await vdeltaRow.waitFor({ state: "visible", timeout: 5_000 });

        await session.page.locator('button[aria-label*="Add SOL to watchlist" i]').first().click();
        await session.page.getByRole("link", { name: /Watchlist/i }).click();
        await session.page.waitForURL(/\/screener\/watchlist/, { timeout: 10_000 });
        await session.page.getByText("SOL", { exact: false }).first().waitFor({ state: "visible", timeout: 10_000 });
        await session.page.locator("tbody tr").first().click();
        await session.page.getByRole("button", { name: /% Crosshair|PerpChart/i }).first().click();
        assert.ok((await session.page.locator("canvas").count()) >= 2, "Watchlist PerpChart should render canvases");
        session.assertClean("T4-01");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T4-02",
    tier: 4,
    feature: "F1+F2+F5",
    title: "Multi-Exchange Cross-Market Rotation across MEXC, Bybit, Gate.io, Hyperliquid -> Spaghetti Price",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page, {
          spaghetti: (ex) => createSpaghettiFixture(ex),
        });
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        for (const [label, pathRe, headingRe] of [
          [/^Bybit$/i, /\/screener\/bybit/, /Bybit Screener/i],
          [/^Gate\.io$/i, /\/screener\/gate/, /Gate\.io Screener/i],
          [/^Hyperliquid$/i, /\/screener\/hyperliquid/, /Hyperliquid Screener/i],
        ]) {
          await session.page.getByRole("link", { name: label }).click();
          await session.page.waitForURL(pathRe, { timeout: 10_000 });
          await waitForScreenerReady(session.page);
          assert.match(await session.page.locator("h1").innerText(), headingRe);
        }

        await session.page.getByRole("link", { name: /Price Spag/i }).click();
        await session.page.waitForURL(/\/screener\/hyperliquid\/spaghetti\/price/, { timeout: 10_000 });
        await session.page.locator('svg[role="img"][aria-label*="Price Spaghetti"]').waitFor({ state: "visible", timeout: 15_000 });

        await session.page.locator("button", { hasText: /PEPE|SUI|SOL/ }).first().click();
        await session.page.getByText(/Inspected Contract/i).waitFor({ state: "visible", timeout: 5_000 });
        session.assertClean("T4-02");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T4-03",
    tier: 4,
    feature: "F2+F5",
    title: "Performers Multi-Horizon Screening: 24h non-duplicate -> 7d -> 30d -> Min Vol -> Losers -> Chart",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page, {
          performers: (period) => createPerformersFixture(period),
        });
        await session.page.goto(`${ctx.baseUrl}/screener/performers`, { waitUntil: "domcontentloaded" });
        await session.page.getByText("PEPE", { exact: false }).first().waitFor({ state: "visible", timeout: 10_000 });

        const dup24h = await session.page.evaluate(
          () => Array.from(document.querySelectorAll("thead th")).filter((th) => /24h\s*%/i.test(th.textContent || "")).length,
        );
        assert.equal(dup24h, 1, "Performers 24h view must not duplicate 24h % column");

        await session.page.getByRole("button", { name: /^7d$/i }).click();
        await session.page.getByText(/Horizon\s+7d/i).waitFor({ state: "visible" });
        await session.page.getByRole("button", { name: /^30d$/i }).click();
        await session.page.getByText(/Horizon\s+30d/i).waitFor({ state: "visible" });

        await session.page.locator("select").first().selectOption("2000000");
        await session.page.getByRole("button", { name: /Top Losers/i }).click();
        await session.page.getByText("DOGE", { exact: false }).first().waitFor({ state: "visible" });

        await session.page.locator("tbody tr").first().click();
        await session.page.getByRole("button", { name: /% Crosshair|PerpChart/i }).first().click();
        assert.ok((await session.page.locator("canvas").count()) >= 2, "Performers PerpChart should render canvases");
        session.assertClean("T4-03");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T4-04",
    tier: 4,
    feature: "F7",
    title: "Execution Journal Leak Diagnosis: Demo Session -> AI Coach -> Neutral 0.00 -> Kill-Switch -> Drilldown -> CSV",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/screener/journal`, { waitUntil: "domcontentloaded" });
        await session.page.getByText(/Net PnL/i).waitFor({ state: "visible", timeout: 10_000 });

        const netPnlInfo = await session.page.evaluate(() => {
          const allDivs = Array.from(document.querySelectorAll("div"));
          const netCard = allDivs.find((el) => {
            const children = Array.from(el.children);
            return (
              children.some((c) => c.textContent?.trim() === "Net PnL") &&
              children.some((c) => /0\.00\s*USDT/i.test(c.textContent || ""))
            );
          });
          if (!netCard) return null;
          const valEl = Array.from(netCard.children).find((c) => /0\.00\s*USDT/i.test(c.textContent || ""));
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
          `0.00 USDT must be neutrally styled, got class: ${netPnlInfo.className}`,
        );
        assertNeutralColor(netPnlInfo.color, "Journal Net PnL 0.00 USDT");

        await session.page.getByRole("button", { name: /Preview with Demo Trades/i }).click();
        await session.page.getByText(/Demo Session Active/i).waitFor({ state: "visible", timeout: 8_000 });

        const aiText = await session.page.locator("section", { hasText: "AI Coach" }).innerText();
        assert.doesNotMatch(aiText, /No Trade Data|AI insights unavailable|Based on 0 trades/i);

        await session.page.getByText(/Kill-Switch Simulation/i).waitFor({ state: "visible" });
        const svg = session.page.locator('svg[role="img"][aria-label="Selected trade chart"]');
        await svg.waitFor({ state: "visible", timeout: 8_000 });
        await session.page.getByRole("button", { name: /^Export CSV$/i }).click();
        session.assertClean("T4-04");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T4-05",
    tier: 4,
    feature: "F3+F4+F6",
    title: "Power-User Workspace Customization: Columns Momentum + Filters Preset + Alerts Rule + Reload + Reset",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.getByRole("button", { name: /^Columns\s*\(\d+\)$/i }).click();
        await session.page.getByRole("button", { name: /^(?:🚀\s*)?Momentum$/i }).click();
        await session.page.getByRole("button", { name: /Close Column Visibility/i }).click();

        await session.page.getByRole("button", { name: /^Filters(\s*\(\d+\))?$/i }).click();
        const modal = session.page.getByTestId("orion-filter-modal");
        await modal.waitFor({ state: "visible", timeout: 8_000 });
        await session.page.getByTestId("modal-filter-input").fill("300m");
        await session.page.getByTestId("modal-filter-add").click();
        await modal.getByPlaceholder("Save preset as...").fill("Desk Momentum");
        await modal.getByRole("button", { name: /Save Preset/i }).click();
        await modal.getByRole("button", { name: /^(?:(?:✕\s*)?Close|Close Filter Builder)$/i }).click();
        await modal.waitFor({ state: "hidden", timeout: 5_000 });

        await session.page.getByRole("button", { name: /^(?:🔔\s*)?Alerts(?:\s*\d+)?$/i }).click();
        await session.page.getByPlaceholder(/Alert name/i).fill("High RVOL Spike");
        await session.page.getByPlaceholder("e.g. 1k, 50k, 2.5").fill("3");
        await session.page.getByRole("button", { name: /\+ Add Live Alert Rule/i }).click();
        await session.page.mouse.click(20, 20);

        await session.page.reload({ waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        const alertsRaw = await session.page.evaluate(() =>
          window.localStorage.getItem("mexc-screener-alert-rules-v1") || "",
        );
        const presetsRaw = await session.page.evaluate(() =>
          window.localStorage.getItem("mexc-screener-saved-filter-presets-v1") || "",
        );
        assert.ok(alertsRaw.includes("High RVOL Spike"), "Alert rule must persist across reload");
        assert.ok(presetsRaw.includes("Desk Momentum"), "Filter preset must persist across reload");

        await session.page.getByRole("button", { name: /^Filters(\s*\(\d+\))?$/i }).click();
        await modal.waitFor({ state: "visible", timeout: 8_000 });
        await modal.getByRole("button", { name: /^Desk Momentum$/i }).click();
        await modal.getByRole("button", { name: /^(?:(?:✕\s*)?Close|Close Filter Builder)$/i }).click();
        await modal.waitFor({ state: "hidden", timeout: 5_000 });

        await session.page.getByTestId("active-manual-filter-chips").waitFor({ state: "visible", timeout: 5_000 });
        const filteredRowCount = await session.page.locator("[data-index]").count();
        assert.ok(filteredRowCount > 0 && filteredRowCount < 11, `Saved preset must narrow rows, got ${filteredRowCount}`);

        const resetBtn = session.page.getByRole("button", { name: /^(?:↺\s*)?Reset\s*\(\d+\)$/i });
        await resetBtn.waitFor({ state: "visible", timeout: 5_000 });
        await resetBtn.click();
        await resetBtn.waitFor({ state: "hidden", timeout: 5_000 });
        assert.equal(
          await session.page.getByTestId("active-manual-filter-chips").count(),
          0,
          "Reset must clear active manual filter chips",
        );
        await session.page.waitForFunction(() => document.querySelectorAll("[data-index]").length === 11);
        session.assertClean("T4-05");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T4-06",
    tier: 4,
    feature: "F1+F2+F6+F7+F8",
    title: "Live Unmocked Multi-Route Browser Walkthrough (Desktop 1440x900 & Mobile 390x844)",
    async run(ctx) {
      const routes = [
        "/",
        "/screener/bybit",
        "/screener/performers",
        "/screener/mexc/spaghetti/price",
        "/screener/watchlist",
        "/screener/journal",
      ];

      for (const viewport of [
        { width: 1440, height: 900 },
        { width: 390, height: 844 },
      ]) {
        const session = await createIsolatedPage(ctx.browser, {
          viewport,
          ignoreExternalErrors: true,
        });
        try {
          for (const route of routes) {
            const resp = await session.page.goto(`${ctx.baseUrl}${route}`, {
              waitUntil: "domcontentloaded",
              timeout: 25_000,
            });
            assert.ok(resp && resp.status() === 200, `Expected live HTTP 200 on ${route}, got ${resp?.status()}`);
            await session.page.locator("h1").waitFor({ state: "visible", timeout: 15_000 });
            await session.page.waitForTimeout(300);

            const layout = await session.page.evaluate(() => {
              const header = document.querySelector("header");
              const rect = header ? header.getBoundingClientRect() : null;
              return {
                headerHeight: rect ? rect.height : 0,
                scrollWidth: document.documentElement.scrollWidth,
                innerWidth: window.innerWidth,
                innerHeight: window.innerHeight,
              };
            });
            assert.ok(
              layout.scrollWidth <= layout.innerWidth,
              `Live overflow on ${route} (${viewport.width}x${viewport.height}): ${layout.scrollWidth} > ${layout.innerWidth}`,
            );
            assert.ok(
              layout.headerHeight < layout.innerHeight,
              `Header locks viewport on ${route} (${viewport.width}x${viewport.height}): ${layout.headerHeight}px`,
            );
          }
          session.assertClean(`T4-06 (${viewport.width}x${viewport.height})`);
          session.assertNoA11yFormWarnings(`T4-06 (${viewport.width}x${viewport.height})`);
        } finally {
          await session.close();
        }
      }
    },
  },
];
