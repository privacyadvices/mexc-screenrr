import assert from "node:assert/strict";
import process from "node:process";
import {
  cleanupTrackedContexts,
  configureRunContextTracker,
  launchHeadlessBrowser,
} from "./lib/browser.mjs";
import { resolveBaseUrl } from "./lib/http.mjs";
import { tier1Tests } from "./tiers/tier1-features.mjs";
import { tier2Tests } from "./tiers/tier2-boundaries.mjs";
import { tier3Tests } from "./tiers/tier3-combinations.mjs";
import { tier4Tests } from "./tiers/tier4-scenarios.mjs";

const ALL_TESTS = [...tier1Tests, ...tier2Tests, ...tier3Tests, ...tier4Tests];

const TIER_THRESHOLDS = {
  1: 40,
  2: 40,
  3: 8,
  4: 5,
};

const TIER_NAMES = {
  1: "Tier 1 — Core Features",
  2: "Tier 2 — Boundaries & Edge Cases",
  3: "Tier 3 — Cross-Feature Combinations",
  4: "Tier 4 — Real-World Scenarios",
};

function parseArgs(argv) {
  const opts = {
    tier: "all",
    filter: "",
    list: false,
    dryRun: false,
    checkBrowser: false,
    json: false,
    timeoutMs: 30_000,
    help: false,
  };

  for (const arg of argv) {
    if (arg === "--list") opts.list = true;
    else if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--check-browser") opts.checkBrowser = true;
    else if (arg === "--json") opts.json = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg.startsWith("--tier=")) opts.tier = arg.slice("--tier=".length).trim().toLowerCase();
    else if (arg.startsWith("--filter=")) opts.filter = arg.slice("--filter=".length).trim();
    else if (arg.startsWith("--timeout=")) {
      const n = Number(arg.slice("--timeout=".length).trim());
      if (!Number.isFinite(n) || n <= 0) {
        throw new Error(`Invalid --timeout value: "${arg}"`);
      }
      opts.timeoutMs = n;
    } else {
      throw new Error(`Unknown CLI flag: "${arg}"`);
    }
  }

  if (!["1", "2", "3", "4", "all"].includes(opts.tier)) {
    throw new Error(`Invalid --tier value "${opts.tier}". Expected 1|2|3|4|all.`);
  }

  return opts;
}

function validateRegistry(tests) {
  const seenIds = new Set();
  const countsByTier = { 1: 0, 2: 0, 3: 0, 4: 0 };

  for (const t of tests) {
    assert.ok(t && typeof t === "object", "Test entry must be an object");
    assert.ok(typeof t.id === "string" && t.id.length > 0, "Test id must be a non-empty string");
    assert.ok(!seenIds.has(t.id), `Duplicate test id detected: ${t.id}`);
    seenIds.add(t.id);

    assert.ok([1, 2, 3, 4].includes(t.tier), `Invalid tier ${t.tier} on ${t.id}`);
    assert.ok(typeof t.feature === "string" && t.feature.length > 0, `Missing feature on ${t.id}`);
    assert.ok(typeof t.title === "string" && t.title.length > 0, `Missing title on ${t.id}`);
    assert.equal(typeof t.run, "function", `Test ${t.id} missing async run() function`);
    countsByTier[t.tier] += 1;
  }

  for (const [tierKey, minCount] of Object.entries(TIER_THRESHOLDS)) {
    const tNum = Number(tierKey);
    assert.ok(
      countsByTier[tNum] >= minCount,
      `Tier ${tNum} count ${countsByTier[tNum]} is below minimum threshold ${minCount}`,
    );
  }

  return countsByTier;
}

function selectTests(tests, opts) {
  const needle = opts.filter.toLowerCase();
  return tests.filter((t) => {
    if (opts.tier !== "all" && String(t.tier) !== opts.tier) return false;
    if (needle) {
      const hay = `${t.id} ${t.feature} ${t.title}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
}

function printList(selected, countsByTier, baseUrl) {
  console.log(`MEXC Screener Opaque-Box E2E Suite (${ALL_TESTS.length} registered, ${selected.length} selected)`);
  console.log(`BASE_URL: ${baseUrl}`);
  console.log(
    `Counts by tier: Tier 1=${countsByTier[1]}, Tier 2=${countsByTier[2]}, Tier 3=${countsByTier[3]}, Tier 4=${countsByTier[4]}\n`,
  );

  for (const tierNum of [1, 2, 3, 4]) {
    const group = selected.filter((t) => t.tier === tierNum);
    if (group.length === 0) continue;
    console.log(`${TIER_NAMES[tierNum]} (${group.length})`);
    for (const t of group) {
      console.log(`  [${t.id}] (${t.feature}) ${t.title}`);
    }
    console.log("");
  }
}

async function runWithTimeout(fn, timeoutMs, testId, onCleanup) {
  let timer = null;
  const testPromise = Promise.resolve().then(fn);
  testPromise.catch(() => {});
  try {
    return await Promise.race([
      testPromise,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Test ${testId} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    if (typeof onCleanup === "function") {
      await onCleanup();
    }
  }
}

function formatSummaryTable(results) {
  const lines = [];
  lines.push("--------------------------------------------------------------------------------");
  lines.push("Tier Summary:");
  for (const tierNum of [1, 2, 3, 4]) {
    const tierRes = results.filter((r) => r.tier === tierNum);
    if (tierRes.length === 0) continue;
    const passed = tierRes.filter((r) => r.status === "pass").length;
    const failed = tierRes.filter((r) => r.status === "fail").length;
    const durationMs = tierRes.reduce((acc, r) => acc + r.durationMs, 0);
    lines.push(
      `  ${TIER_NAMES[tierNum].padEnd(36)} | Total: ${String(tierRes.length).padStart(2)} | Pass: ${String(passed).padStart(2)} | Fail: ${String(failed).padStart(2)} | ${durationMs}ms`,
    );
  }
  const totalPassed = results.filter((r) => r.status === "pass").length;
  const totalFailed = results.filter((r) => r.status === "fail").length;
  lines.push("--------------------------------------------------------------------------------");
  lines.push(`OVERALL: ${totalPassed}/${results.length} passed, ${totalFailed} failed`);
  return lines.join("\n");
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      "Usage: BASE_URL=http://localhost:3199 node e2e/run.mjs [--tier=1|2|3|4|all] [--filter=<substr>] [--list] [--dry-run] [--check-browser] [--json] [--timeout=<ms>]",
    );
    process.exit(0);
  }

  const baseUrl = resolveBaseUrl();
  const countsByTier = validateRegistry(ALL_TESTS);
  const selected = selectTests(ALL_TESTS, opts);

  if (opts.list) {
    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            baseUrl,
            totalRegistered: ALL_TESTS.length,
            countsByTier,
            selected: selected.map((t) => ({
              id: t.id,
              tier: t.tier,
              feature: t.feature,
              title: t.title,
            })),
          },
          null,
          2,
        ),
      );
    } else {
      printList(selected, countsByTier, baseUrl);
    }
    process.exit(0);
  }

  if (opts.dryRun) {
    const summary = {
      ok: true,
      mode: "dry-run",
      baseUrl,
      timeoutMs: opts.timeoutMs,
      totalRegistered: ALL_TESTS.length,
      countsByTier,
      thresholds: TIER_THRESHOLDS,
      selectedCount: selected.length,
    };
    if (opts.json) {
      console.log(JSON.stringify(summary, null, 2));
    } else {
      console.log(
        `DRY-RUN OK: ${ALL_TESTS.length} tests validated (Tier 1=${countsByTier[1]}, Tier 2=${countsByTier[2]}, Tier 3=${countsByTier[3]}, Tier 4=${countsByTier[4]}), ${selected.length} selected, BASE_URL=${baseUrl}, timeout=${opts.timeoutMs}ms`,
      );
    }
    process.exit(0);
  }

  if (opts.checkBrowser) {
    const launched = await launchHeadlessBrowser();
    try {
      const page = await launched.browser.newPage();
      await page.setContent("<!doctype html><html><body><h1>Browser Check OK</h1></body></html>");
      const text = await page.locator("h1").innerText();
      assert.equal(text, "Browser Check OK");
      await page.close();
      if (opts.json) {
        console.log(
          JSON.stringify(
            {
              ok: true,
              mode: "check-browser",
              modulePath: launched.modulePath,
              executablePath: launched.executablePath,
              version: launched.version,
            },
            null,
            2,
          ),
        );
      } else {
        console.log(
          `BROWSER CHECK OK: Chromium ${launched.version} via ${launched.modulePath} (${launched.executablePath})`,
        );
      }
    } finally {
      await launched.browser.close();
    }
    process.exit(0);
  }

  if (selected.length === 0) {
    console.error(`No tests matched selection (tier=${opts.tier}, filter="${opts.filter}").`);
    process.exit(1);
  }

  const launched = await launchHeadlessBrowser();
  configureRunContextTracker(opts.timeoutMs);
  const results = [];

  try {
    if (!opts.json) {
      console.log(
        `Running ${selected.length} E2E tests against ${baseUrl} (Chromium ${launched.version}, timeout=${opts.timeoutMs}ms)...\n`,
      );
    }

    for (const test of selected) {
      const started = Date.now();
      const testCleanups = new Set();
      const registerCleanup = (fn) => {
        if (typeof fn === "function") testCleanups.add(fn);
      };
      try {
        await runWithTimeout(
          () => test.run({ baseUrl, browser: launched.browser, timeoutMs: opts.timeoutMs, registerCleanup }),
          opts.timeoutMs,
          test.id,
          async () => {
            const fns = Array.from(testCleanups);
            testCleanups.clear();
            await Promise.allSettled(fns.map((fn) => fn()));
            await cleanupTrackedContexts();
          },
        );
        const durationMs = Date.now() - started;
        results.push({
          id: test.id,
          tier: test.tier,
          feature: test.feature,
          title: test.title,
          status: "pass",
          durationMs,
        });
        if (!opts.json) {
          console.log(`PASS [${test.id}] (${durationMs}ms) ${test.title}`);
        }
      } catch (err) {
        const durationMs = Date.now() - started;
        const message = err instanceof Error ? err.stack || err.message : String(err);
        results.push({
          id: test.id,
          tier: test.tier,
          feature: test.feature,
          title: test.title,
          status: "fail",
          durationMs,
          error: message,
        });
        if (!opts.json) {
          console.error(`FAIL [${test.id}] (${durationMs}ms) ${test.title}\n  ${message}\n`);
        }
      }
    }
  } finally {
    await launched.browser.close();
  }

  const failedCount = results.filter((r) => r.status === "fail").length;

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          ok: failedCount === 0,
          baseUrl,
          total: results.length,
          passed: results.length - failedCount,
          failed: failedCount,
          results,
        },
        null,
        2,
      ),
    );
  } else {
    console.log("");
    console.log(formatSummaryTable(results));
  }

  process.exit(failedCount === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack || err.message : String(err));
  process.exit(1);
});
