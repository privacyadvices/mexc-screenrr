import assert from "node:assert/strict";
import { TIMEFRAMES } from "./fixtures.mjs";

export function resolveBaseUrl(rawUrl) {
  const value = (rawUrl || process.env.BASE_URL || "http://localhost:3199").trim();
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`Invalid BASE_URL: "${value}"`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported BASE_URL protocol: "${parsed.protocol}"`);
  }
  return parsed.toString().replace(/\/+$/, "");
}

export async function fetchHttp(pathOrUrl, options = {}) {
  const baseUrl = resolveBaseUrl(options.baseUrl);
  const url = pathOrUrl.startsWith("http://") || pathOrUrl.startsWith("https://")
    ? pathOrUrl
    : `${baseUrl}${pathOrUrl.startsWith("/") ? pathOrUrl : `/${pathOrUrl}`}`;

  const timeoutMs = options.timeoutMs ?? 20_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: options.method ?? "GET",
      headers: {
        Accept: options.accept ?? "*/*",
        ...(options.headers ?? {}),
      },
      signal: controller.signal,
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return {
      url,
      status: res.status,
      ok: res.ok,
      headers: res.headers,
      text,
      json,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchHtml(path, options = {}) {
  return fetchHttp(path, {
    ...options,
    accept: "text/html,application/xhtml+xml",
  });
}

export async function fetchJson(path, options = {}) {
  return fetchHttp(path, {
    ...options,
    accept: "application/json",
  });
}

export function assertScreenerResponseShape(payload, options = {}) {
  assert.ok(payload && typeof payload === "object", "Screener payload must be an object");
  assert.equal(typeof payload.asOf, "number", "Screener payload must include numeric asOf");
  assert.ok(Array.isArray(payload.rows), "Screener payload must include rows array");

  if (options.requireRows) {
    assert.ok(payload.rows.length > 0, "Expected non-empty rows array");
  }

  for (const row of payload.rows.slice(0, 5)) {
    assert.equal(typeof row.symbol, "string", "Row symbol must be string");
    assert.equal(typeof row.price, "number", `Row ${row.symbol} price must be number`);
    assert.equal(typeof row.funding, "number", `Row ${row.symbol} funding must be number`);
    for (const mapKey of ["changePct", "volume", "oiChangePct", "volatility", "cvd"]) {
      assert.ok(row[mapKey] && typeof row[mapKey] === "object", `Row ${row.symbol} missing ${mapKey}`);
      for (const tf of TIMEFRAMES) {
        assert.ok(tf in row[mapKey], `Row ${row.symbol}.${mapKey} missing timeframe ${tf}`);
      }
    }
  }
}

export function assertKlinesResponseShape(payload, options = {}) {
  assert.ok(payload && typeof payload === "object", "Klines payload must be an object");
  assert.equal(typeof payload.symbol, "string", "Klines payload must include symbol");
  assert.ok(Array.isArray(payload.bars), "Klines payload must include bars array");
  if (options.requireBars) {
    assert.ok(payload.bars.length > 0, "Expected non-empty klines bars");
  }
  for (let i = 0; i < payload.bars.length; i += 1) {
    const bar = payload.bars[i];
    assert.equal(typeof bar.time, "number", "Bar time must be numeric");
    assert.equal(typeof bar.open, "number", "Bar open must be numeric");
    assert.equal(typeof bar.high, "number", "Bar high must be numeric");
    assert.equal(typeof bar.low, "number", "Bar low must be numeric");
    assert.equal(typeof bar.close, "number", "Bar close must be numeric");
    assert.equal(typeof bar.volume, "number", "Bar volume must be numeric");
    if (i > 0) {
      assert.ok(bar.time >= payload.bars[i - 1].time, "Klines bars must be sorted ascending");
    }
  }
}

export function assertPerformersResponseShape(payload, expectedPeriod) {
  assert.ok(payload && typeof payload === "object", "Performers payload must be an object");
  assert.equal(typeof payload.asOf, "number", "Performers asOf must be numeric");
  if (expectedPeriod) {
    assert.equal(payload.period, expectedPeriod, `Expected period ${expectedPeriod}`);
  }
  assert.ok(Array.isArray(payload.gainers), "Performers gainers must be array");
  assert.ok(Array.isArray(payload.losers), "Performers losers must be array");
  assert.ok(payload.gainers.length <= 150, "Performers gainers must be capped at 150");
  assert.ok(payload.losers.length <= 150, "Performers losers must be capped at 150");
}

export function assertSpaghettiResponseShape(payload) {
  assert.ok(payload && typeof payload === "object", "Spaghetti payload must be an object");
  assert.equal(typeof payload.asOf, "number", "Spaghetti asOf must be numeric");
  assert.ok(Array.isArray(payload.rows), "Spaghetti rows must be array");
  for (const row of payload.rows.slice(0, 5)) {
    assert.equal(typeof row.symbol, "string", "Spaghetti row symbol must be string");
    assert.equal(typeof row.amount24, "number", "Spaghetti row amount24 must be numeric");
    assert.ok(Array.isArray(row.close), "Spaghetti row close must be array");
    assert.ok(Array.isArray(row.vol), "Spaghetti row vol must be array");
  }
}

export function assertJournalResponseShape(payload) {
  assert.ok(payload && typeof payload === "object", "Journal payload must be an object");
  assert.ok(payload.overview && typeof payload.overview === "object", "Journal overview required");
  assert.equal(typeof payload.overview.tradeCount, "number", "Journal overview.tradeCount must be numeric");
  assert.ok(Array.isArray(payload.overview.leakBuckets), "Journal overview.leakBuckets must be array");
  assert.ok(Array.isArray(payload.overview.warnings), "Journal overview.warnings must be array");
  assert.ok(Array.isArray(payload.trades), "Journal trades must be array");
}

export function assertJournalAiResponseShape(payload) {
  assert.ok(payload && typeof payload === "object", "Journal AI payload must be an object");
  assert.equal(typeof payload.title, "string", "Journal AI title must be string");
  assert.ok(["low", "medium", "high"].includes(payload.confidence), "Journal AI confidence invalid");
  assert.ok(payload.whatWeFound && typeof payload.whatWeFound.statement === "string", "Journal AI whatWeFound required");
  assert.ok(payload.psychology && typeof payload.psychology.biasName === "string", "Journal AI psychology required");
  assert.ok(payload.whatToDo && payload.whatToDo.primaryAction, "Journal AI primaryAction required");
  assert.ok(payload.basis && typeof payload.basis.tradesAnalyzed === "number", "Journal AI basis required");
}
