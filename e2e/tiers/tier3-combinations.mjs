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

export const tier3Tests = [
  {
    id: "T3-01",
    tier: 3,
    feature: "F1+F3+F6",
    title: "Search + High Volume scanner + Sort Asc/Desc + Star persistence to /screener/watchlist",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.getByRole("button", { name: /High Volume/i }).click();
        await session.page.getByPlaceholder("Search symbols...").fill("SOL");
        await session.page.waitForFunction(() => document.querySelectorAll("[data-index]").length === 1);

        const sortDirBtn = session.page.getByRole("button", { name: /^(?:[▲▼]\s*)?(Asc|Desc)$/i }).first();
        await sortDirBtn.click();

        await session.page.locator('button[aria-label*="Add SOL to watchlist" i]').first().click();
        await session.page.getByRole("link", { name: /Watchlist/i }).click();
        await session.page.waitForURL(/\/screener\/watchlist/, { timeout: 10_000 });
        await session.page.getByText("SOL", { exact: false }).first().waitFor({ state: "visible", timeout: 10_000 });
        session.assertClean("T3-01");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T3-02",
    tier: 3,
    feature: "F3+F6",
    title: "Quick Filter (between) + OrionFilterModal preset save + reload persistence",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.getByTestId("quick-filter-op").selectOption("between");
        await session.page.getByTestId("quick-filter-input").fill("100m");
        await session.page.getByTestId("quick-filter-input-max").fill("2b");
        await session.page.getByTestId("quick-filter-add").click();
        await session.page.getByTestId("active-manual-filter-chips").waitFor({ state: "visible" });

        await session.page.getByRole("button", { name: /^Filters(\s*\(\d+\))?$/i }).click();
        const modal = session.page.getByTestId("orion-filter-modal");
        await modal.waitFor({ state: "visible" });
        await modal.getByPlaceholder("Save preset as...").fill("MidCap Swing");
        await modal.getByRole("button", { name: /Save Preset/i }).click();
        await modal.getByRole("button", { name: /^(?:(?:✕\s*)?Close|Close Filter Builder)$/i }).click();

        await session.page.reload({ waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);
        await session.page.getByRole("button", { name: /^Filters(\s*\(\d+\))?$/i }).click();
        await modal.getByText("MidCap Swing").waitFor({ state: "visible", timeout: 8_000 });
        session.assertClean("T3-02");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T3-03",
    tier: 3,
    feature: "F5+F8",
    title: "Chart Dock Sidebar (Compact) + PerpChart indicators (MA 36 + BB + RSI) HUD non-overlap",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser, { viewport: { width: 1440, height: 900 } });
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.locator('[data-index="0"] > div').first().click();
        await dockButton(session.page, "Sidebar").click();
        await session.page.getByRole("button", { name: /Compact/i }).click();

        for (const ind of ["MA 36", "BB", "RSI"]) {
          await session.page.getByRole("button", { name: ind, exact: true }).click();
        }
        await session.page.locator("canvas").first().waitFor({ state: "visible", timeout: 8_000 });

        const overlap = await measurePerpChartHudOverlap(session.page);
        assert.equal(overlap.missing, false, `Expected PerpChart HUD elements: ${JSON.stringify(overlap)}`);
        assert.ok(overlap.legendRowCount >= 1, "Expected at least 1 visible legend row");
        assert.equal(
          overlap.overlaps.length,
          0,
          `PerpChart legend rows and controls must not overlap with active indicators in Compact Sidebar: ${JSON.stringify(overlap)}`,
        );
        session.assertClean("T3-03");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T3-04",
    tier: 3,
    feature: "F3+F4+F6",
    title: "Reset all filters from empty search state + Columns drawer Scalper preset + WS LIVE tooltip",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.getByPlaceholder("Search symbols...").fill("NO_SUCH_COIN_XYZ");
        await session.page.getByRole("button", { name: /Reset.*filter/i }).first().click();
        await waitForScreenerReady(session.page);

        await session.page.getByRole("button", { name: /^Columns\s*\(\d+\)$/i }).click();
        await session.page.getByRole("button", { name: /^(?:⚡\s*)?Scalper$/i }).click();
        await session.page.getByRole("button", { name: /Close Column Visibility/i }).click();

        const wsBtn = session.page.getByRole("button", { name: /WS LIVE|CONNECTING|PAUSED/i });
        const tooltip = await readDiagnosticWsTooltip(session.page, wsBtn);
        assert.ok(
          tooltip.length > 15 && /feed|stream|ws|websocket|reconnect|latency|coalesc|live|mexc/i.test(tooltip),
          `WS status button must keep meaningful diagnostic tooltip after column preset change, got: ${JSON.stringify(tooltip)}`,
        );
        session.assertClean("T3-04");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T3-05",
    tier: 3,
    feature: "F3+F6",
    title: "Hide US Stocks + Category Only filter + Pin Starred",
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

        await session.page.getByRole("button", { name: /Hide US Stocks|US Stocks: OFF/i }).click();
        await session.page.getByRole("button", { name: /Pin Starred/i }).click();
        await ensureCategoryBarOpen(session.page);
        await session.page.getByRole("button", { name: /^(?:🎯\s*)?Only$/i }).first().click();
        await session.page.getByRole("button", { name: /MEME/i }).first().click();

        await session.page.waitForTimeout(150);
        const rows = await session.page.locator("[data-index]").allInnerTexts();
        assert.ok(rows.length >= 1, "Expected MEME rows after Category Only filter");
        assert.ok(rows[0].includes("PEPE"), `Expected pinned PEPE first, got: ${rows[0]}`);
        assert.ok(!rows.some((t) => t.includes("NVDA")), "NVDA must remain hidden");
        session.assertClean("T3-05");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T3-06",
    tier: 3,
    feature: "F1+F4+F5",
    title: "Error banner Retry recovery followed by inline Dropdown chart inspection",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser, {
        allowConsolePatterns: [/status of 500/i, /Failed to load resource/i],
      });
      try {
        let fail = true;
        await installApiMocks(session.page, {
          screener: (ex) => (fail ? { status: 500, body: { error: "Temporary 500" } } : { status: 200, body: createScreenerFixture(ex) }),
        });
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        const retryBtn = session.page.getByRole("button", { name: /Retry/i });
        await retryBtn.waitFor({ state: "visible", timeout: 10_000 });

        fail = false;
        await retryBtn.click();
        await waitForScreenerReady(session.page);

        await session.page.locator('[data-index="0"] > div').first().click();
        await session.page.locator('[data-inline-dropdown="true"]').waitFor({ state: "visible", timeout: 8_000 });
        assert.ok((await session.page.locator("canvas").count()) >= 2, "Inline chart must render after Retry recovery");
        session.assertClean("T3-06");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T3-07",
    tier: 3,
    feature: "F1+F5",
    title: "Exchange switch (MEXC -> Bybit) + Orderflow Matrix toggle + Prev/Next ticker stepper",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/`, { waitUntil: "domcontentloaded" });
        await waitForScreenerReady(session.page);

        await session.page.getByRole("link", { name: /^Bybit$/i }).click();
        await session.page.waitForURL(/\/screener\/bybit/, { timeout: 10_000 });
        await waitForScreenerReady(session.page);

        await session.page.locator('[data-index="0"] > div').first().click();
        const matrixToggle = session.page.getByText(/Multi-Timeframe Orderflow Matrix/i);
        const vdeltaRow = session.page.getByText(/VDelta \$/i);
        await vdeltaRow.waitFor({ state: "visible", timeout: 5_000 });
        await matrixToggle.click();
        await vdeltaRow.waitFor({ state: "hidden", timeout: 5_000 });
        await matrixToggle.click();
        await vdeltaRow.waitFor({ state: "visible", timeout: 5_000 });

        await session.page.locator('button[title*="Next ticker"]').click();
        await session.page.waitForTimeout(100);
        await session.page.locator('button[title*="Previous ticker"]').click();
        session.assertClean("T3-07");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T3-08",
    tier: 3,
    feature: "F2+F5",
    title: "Performers 7d period + Min Vol filter + PerpChart vs TV Widget toggle",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page, {
          performers: (period) => createPerformersFixture(period),
        });
        await session.page.goto(`${ctx.baseUrl}/screener/performers`, { waitUntil: "domcontentloaded" });
        await session.page.getByText("PEPE", { exact: false }).first().waitFor({ state: "visible", timeout: 10_000 });

        await session.page.getByRole("button", { name: /^7d$/i }).click();
        await session.page.locator("select").first().selectOption("10000000");
        await session.page.waitForTimeout(100);
        const bodyText = await session.page.locator("tbody").innerText();
        assert.ok(!bodyText.includes("MICRO"), "MICRO ($320K vol) must be filtered out by Min Vol > $10M");

        await session.page.locator("tbody tr").first().click();
        await session.page.getByRole("button", { name: /% Crosshair|PerpChart/i }).first().click();
        assert.ok((await session.page.locator("canvas").count()) >= 2, "PerpChart should render dual canvases");
        await session.page.getByRole("button", { name: /TV Widget/i }).first().click();
        await session.page.locator('iframe[title*="TradingView"]').waitFor({ state: "visible", timeout: 8_000 });
        session.assertClean("T3-08");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T3-09",
    tier: 3,
    feature: "F2",
    title: "Spaghetti Price -> Volume mode switch + Exclude filter + Contract Pin -> Inspect card",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page, {
          spaghetti: (ex) => createSpaghettiFixture(ex),
        });
        await session.page.goto(`${ctx.baseUrl}/screener/mexc/spaghetti/price`, { waitUntil: "domcontentloaded" });
        await session.page.locator('svg[role="img"][aria-label*="Price Spaghetti"]').waitFor({ state: "visible", timeout: 15_000 });

        await session.page.getByRole("link", { name: /Volume Mode/i }).click();
        await session.page.waitForURL(/\/screener\/mexc\/spaghetti\/volume/, { timeout: 10_000 });
        await session.page.locator('svg[role="img"][aria-label*="Volume Spaghetti"]').waitFor({ state: "visible", timeout: 15_000 });

        await session.page.getByPlaceholder("Exclude: BTC,ETH,SOL").fill("PEPE");
        await session.page.waitForTimeout(100);
        const firstLeader = session.page.locator("button", { hasText: /BTC|ETH|SOL|SUI/ }).first();
        await firstLeader.click();
        await session.page.getByText(/Inspected Contract/i).waitFor({ state: "visible", timeout: 5_000 });
        session.assertClean("T3-09");
      } finally {
        await session.close();
      }
    },
  },
  {
    id: "T3-10",
    tier: 3,
    feature: "F7",
    title: "Journal Demo Session + Side (long) + Outcome (losses) + Leak Category click + Drilldown chart",
    async run(ctx) {
      const session = await createIsolatedPage(ctx.browser);
      try {
        await installApiMocks(session.page);
        await session.page.goto(`${ctx.baseUrl}/screener/journal`, { waitUntil: "domcontentloaded" });
        await session.page.getByRole("button", { name: /Load Demo Session/i }).click();
        await session.page.getByText(/Demo Session Active/i).waitFor({ state: "visible", timeout: 8_000 });

        await session.page.getByRole("button", { name: /^long$/i }).click();
        await session.page.getByRole("button", { name: /^losses$/i }).click();
        await session.page.getByRole("button", { name: /Post-loss chase/i }).first().click();

        const tradesSection = session.page.locator("section", { hasText: /Recent Trades/i });
        await tradesSection.getByText(/Recent Trades \(2\)/i).waitFor({ state: "visible", timeout: 5_000 });
        await tradesSection.locator("tbody tr").first().click();

        const drillSvg = session.page.locator('svg[role="img"][aria-label="Selected trade chart"]');
        await drillSvg.waitFor({ state: "visible", timeout: 8_000 });
        session.assertClean("T3-10");
      } finally {
        await session.close();
      }
    },
  },
];
