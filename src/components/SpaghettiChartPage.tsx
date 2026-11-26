"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { TIMEFRAMES, TIMEFRAME_TO_MINUTES, formatNumber, type Timeframe } from "@/lib/screener";
import {
  EXCHANGE_LABEL,
  exchangePath,
  exchangeSpaghettiPath,
  toDisplaySymbol,
  toExchangeTradeUrl,
  toTradingViewChartUrl,
  type ExchangeId,
} from "@/lib/exchange";
import { ExchangeBadgeIcon } from "@/components/OrionModals";
import {
  ChartIcon,
  CloseIcon,
  ExternalLinkIcon,
  PinIcon,
  RefreshIcon,
  SearchIcon,
  StarIcon,
} from "@/components/TerminalIcons";

type Mode = "price" | "volume";

type SpaghettiRow = {
  symbol: string;
  amount24: number;
  close: number[];
  vol: number[];
};

type SpaghettiResponse = {
  asOf: number;
  rows: SpaghettiRow[];
  warning?: string;
};

type DerivedSeries = {
  symbol: string;
  amount24: number;
  points: number[];
  lastClose: number | null;
};

const CHART_W = 1200;
const CHART_H = 440;
const PAD_X = 56;
const PAD_Y = 28;

function hashSymbol(symbol: string): number {
  let h = 0;
  for (let i = 0; i < symbol.length; i += 1) {
    h = (h * 31 + symbol.charCodeAt(i)) >>> 0;
  }
  return h;
}

function colorForSymbol(symbol: string): string {
  const h = hashSymbol(symbol) % 360;
  return `hsl(${h} 78% 68%)`;
}

function normalizePrice(values: number[]): number[] {
  if (!values.length || values[0] === 0) return [];
  const base = values[0];
  return values.map((v) => ((v - base) / base) * 100);
}

function normalizeVolume(values: number[]): number[] {
  if (!values.length) return [];
  const mean = values.reduce((acc, v) => acc + v, 0) / values.length;
  if (!mean) return [];
  return values.map((v) => ((v - mean) / mean) * 100);
}

function yForValue(v: number, min: number, max: number): number {
  const range = max - min || 1;
  const yRange = CHART_H - PAD_Y * 2;
  return PAD_Y + (1 - (v - min) / range) * yRange;
}

function chartPoints(values: number[], min: number, max: number): string {
  if (!values.length) return "";
  const xRange = CHART_W - PAD_X * 2;
  return values
    .map((v, i) => {
      const x = PAD_X + (i / Math.max(1, values.length - 1)) * xRange;
      const y = yForValue(v, min, max);
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
}

function signedColor(val: number): string {
  if (!Number.isFinite(val) || val === 0) return "text-[#737373]";
  return val > 0 ? "text-[#3ee0a1]" : "text-[#ff6b81]";
}

export default function SpaghettiChartPage({ mode, exchange = "mexc" }: { mode: Mode; exchange?: ExchangeId }) {
  const [data, setData] = useState<SpaghettiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [timeframe, setTimeframe] = useState<Timeframe>("4h");
  const [query, setQuery] = useState("");
  const [hideKeywords, setHideKeywords] = useState("");
  const [topN, setTopN] = useState(40);
  const [hoveredSymbol, setHoveredSymbol] = useState<string | null>(null);
  const [lockedSymbol, setLockedSymbol] = useState<string | null>(null);

  const loadSpaghetti = useCallback(
    async (showSpinner = false) => {
      if (showSpinner) setLoading(true);
      try {
        const endpoint = `/api/spaghetti/${exchange}`;
        const res = await fetch(endpoint);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const payload = (await res.json()) as SpaghettiResponse;
        setData(payload);
        setWarning(payload.warning ?? null);
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load spaghetti data");
        setWarning(null);
      } finally {
        setLoading(false);
      }
    },
    [exchange],
  );

  useEffect(() => {
    let alive = true;
    const run = async () => {
      try {
        const endpoint = `/api/spaghetti/${exchange}`;
        const res = await fetch(endpoint);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const payload = (await res.json()) as SpaghettiResponse;
        if (!alive) return;
        setData(payload);
        setWarning(payload.warning ?? null);
        setError(null);
      } catch (e) {
        if (!alive) return;
        setError(e instanceof Error ? e.message : "Failed to load spaghetti data");
        setWarning(null);
      } finally {
        if (alive) setLoading(false);
      }
    };

    void run();
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void run();
    }, 90_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [exchange]);

  const bars = Math.max(2, Math.floor(TIMEFRAME_TO_MINUTES[timeframe] / 5));

  const series = useMemo(() => {
    if (!data) return [] as DerivedSeries[];

    const hide = hideKeywords
      .split(",")
      .map((x) => x.trim().toUpperCase())
      .filter(Boolean);

    const q = query.trim().toLowerCase();
    const filtered = data.rows
      .filter((row) => {
        if (q && !row.symbol.toLowerCase().includes(q) && !toDisplaySymbol(exchange, row.symbol).toLowerCase().includes(q)) {
          return false;
        }
        if (hide.some((k) => row.symbol.toUpperCase().includes(k))) return false;
        return true;
      })
      .sort((a, b) => b.amount24 - a.amount24)
      .slice(0, Math.max(5, topN));

    const out: DerivedSeries[] = [];
    for (const row of filtered) {
      const source = mode === "price" ? row.close : row.vol;
      if (!source || source.length < 2) continue;
      const window = source.slice(-bars);
      const points = mode === "price" ? normalizePrice(window) : normalizeVolume(window);
      if (points.length < 2 || points.some((v) => !Number.isFinite(v))) continue;
      out.push({
        symbol: row.symbol,
        amount24: row.amount24,
        points,
        lastClose: row.close.at(-1) ?? null,
      });
    }

    return out;
  }, [bars, data, exchange, hideKeywords, mode, query, topN]);

  const yBounds = useMemo(() => {
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (const s of series) {
      for (const v of s.points) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: -5, max: 5 };
    min = Math.min(min, 0);
    max = Math.max(max, 0);
    if (min === max) return { min: min - 1, max: max + 1 };
    return { min, max };
  }, [series]);

  const winners = useMemo(
    () => [...series].sort((a, b) => (b.points.at(-1) ?? 0) - (a.points.at(-1) ?? 0)).slice(0, 12),
    [series],
  );

  const laggards = useMemo(
    () => [...series].sort((a, b) => (a.points.at(-1) ?? 0) - (b.points.at(-1) ?? 0)).slice(0, 12),
    [series],
  );

  const activeSymbol = hoveredSymbol ?? lockedSymbol;
  const activeSeries = useMemo(
    () => series.find((s) => s.symbol === activeSymbol) ?? null,
    [series, activeSymbol],
  );

  const resetFilters = () => {
    setQuery("");
    setHideKeywords("");
    setTopN(40);
    setLockedSymbol(null);
  };

  const zeroY = yForValue(0, yBounds.min, yBounds.max);
  const midHigh = yBounds.max * 0.5;
  const midLow = yBounds.min * 0.5;

  const modeTitle = `${EXCHANGE_LABEL[exchange]} ${mode === "price" ? "Price Spaghetti" : "Volume Spaghetti"}`;
  const axisLabel = mode === "price" ? "Normalized Return vs Period Open (%)" : "USDT Volume Deviation vs Window Mean (%)";

  return (
    <div className="min-h-dvh w-full max-w-[100vw] overflow-x-clip bg-[#0a0a0a] text-[#e5e5e5]">
      <div className="mx-auto max-w-[1800px] px-2.5 py-2.5 sm:px-4">
        <header className="relative z-40 rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] px-3 py-2.5 md:sticky md:top-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[#242424] bg-[#141414]">
                <ExchangeBadgeIcon exchange={exchange} size="sm" />
              </div>
              <div className="min-w-0">
                <h1 className="truncate text-[14px] font-bold tracking-tight text-[#e5e5e5]">{modeTitle}</h1>
                <p className="text-[11px] text-[#737373] tabular-nums">
                  {series.length} contracts • {timeframe} window ({bars} × 5m bars) • as of{" "}
                  {data ? new Date(data.asOf).toLocaleTimeString() : "--:--:--"}
                </p>
              </div>
            </div>

            <nav className="scrollbar-none flex max-w-full flex-wrap items-center gap-1 text-[11px]">
              <div className="flex items-center gap-0.5 rounded-md border border-[#1a1a1a] bg-[#0a0a0a] p-0.5">
                <Link
                  href={exchangePath(exchange)}
                  className="inline-flex h-[24px] shrink-0 items-center rounded px-2 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
                >
                  {EXCHANGE_LABEL[exchange]} Screener
                </Link>
                <Link
                  href={exchangeSpaghettiPath(exchange, "price")}
                  className={`inline-flex h-[24px] shrink-0 items-center rounded border px-2 font-semibold transition-colors ${
                    mode === "price"
                      ? "border-[#383838] bg-[#171717] text-[#e5e5e5]"
                      : "border-transparent text-[#737373] hover:bg-[#141414] hover:text-[#e5e5e5]"
                  }`}
                >
                  Price Mode
                </Link>
                <Link
                  href={exchangeSpaghettiPath(exchange, "volume")}
                  className={`inline-flex h-[24px] shrink-0 items-center rounded border px-2 font-semibold transition-colors ${
                    mode === "volume"
                      ? "border-[#383838] bg-[#171717] text-[#e5e5e5]"
                      : "border-transparent text-[#737373] hover:bg-[#141414] hover:text-[#e5e5e5]"
                  }`}
                >
                  Volume Mode
                </Link>
              </div>

              <div className="flex items-center gap-0.5 rounded-md border border-[#1a1a1a] bg-[#0a0a0a] p-0.5">
                {(["mexc", "bybit", "gate", "binance", "hyperliquid"] as ExchangeId[]).map((ex) => (
                  <Link
                    key={ex}
                    href={exchangeSpaghettiPath(ex, mode)}
                    className={`inline-flex h-[24px] shrink-0 items-center gap-1 rounded border px-2 font-semibold transition-colors ${
                      exchange === ex
                        ? "border-[#383838] bg-[#171717] text-[#e5e5e5]"
                        : "border-transparent text-[#737373] hover:bg-[#141414] hover:text-[#e5e5e5]"
                    }`}
                  >
                    <ExchangeBadgeIcon exchange={ex} />
                    <span>{EXCHANGE_LABEL[ex]}</span>
                  </Link>
                ))}
              </div>

              <div className="flex items-center gap-0.5 rounded-md border border-[#1a1a1a] bg-[#0a0a0a] p-0.5">
                <Link
                  href="/screener/performers"
                  className="inline-flex h-[24px] shrink-0 items-center rounded px-2 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
                >
                  Performers
                </Link>
                <Link
                  href="/screener/watchlist"
                  className="inline-flex h-[24px] shrink-0 items-center gap-1 rounded px-2 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
                >
                  <StarIcon filled className="h-3 w-3 text-[#f59e0b]" />
                  <span>Watchlist</span>
                </Link>
                <Link
                  href="/screener/journal"
                  className="inline-flex h-[24px] shrink-0 items-center rounded px-2 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
                >
                  Journal
                </Link>
              </div>
            </nav>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-[#1a1a1a] pt-2 text-xs">
            <div className="flex items-center gap-0.5 rounded-md border border-[#242424] bg-[#0a0a0a] p-0.5">
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  aria-pressed={timeframe === tf}
                  onClick={() => setTimeframe(tf)}
                  className={`rounded px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                    timeframe === tf
                      ? "border border-[#383838] bg-[#171717] text-[#e5e5e5]"
                      : "border border-transparent text-[#737373] hover:bg-[#141414] hover:text-[#e5e5e5]"
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>

            <div className="relative flex items-center">
              <SearchIcon className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-[#737373]" />
              <input
                id="spaghetti-search"
                name="symbolSearch"
                aria-label="Filter symbol"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter symbol..."
                className="h-7 w-36 rounded-md border border-[#242424] bg-[#141414] pl-7 pr-2.5 text-[11px] text-[#e5e5e5] outline-none transition-colors placeholder:text-[#737373] focus:border-[#383838]"
              />
            </div>

            <input
              id="spaghetti-exclude"
              name="excludeKeywords"
              aria-label="Exclude symbols"
              value={hideKeywords}
              onChange={(e) => setHideKeywords(e.target.value)}
              placeholder="Exclude: BTC,ETH,SOL"
              className="h-7 w-44 rounded-md border border-[#242424] bg-[#141414] px-2.5 text-[11px] text-[#e5e5e5] outline-none transition-colors placeholder:text-[#737373] focus:border-[#383838]"
            />

            <div className="flex items-center gap-1.5">
              <label htmlFor="spaghetti-top-n" className="text-[11px] font-medium text-[#737373]">
                Top Vol Lines
              </label>
              <input
                id="spaghetti-top-n"
                name="topN"
                aria-label="Top volume lines"
                type="number"
                min={5}
                max={90}
                value={topN}
                onChange={(e) => setTopN(Math.max(5, Math.min(90, Number(e.target.value) || 40)))}
                className="h-7 w-16 rounded-md border border-[#242424] bg-[#141414] px-2 text-[11px] text-[#e5e5e5] tabular-nums outline-none transition-colors focus:border-[#383838]"
              />
            </div>

            {lockedSymbol && (
              <button
                type="button"
                aria-pressed="true"
                aria-label={`Unpin ${toDisplaySymbol(exchange, lockedSymbol)}`}
                onClick={() => setLockedSymbol(null)}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-2.5 py-1 text-[11px] font-semibold text-[#f59e0b] transition-colors hover:bg-[#f59e0b]/20"
              >
                <PinIcon filled className="h-3 w-3" />
                <span>Pinned: {toDisplaySymbol(exchange, lockedSymbol)}</span>
                <CloseIcon className="h-3 w-3" />
              </button>
            )}
          </div>
        </header>

        {loading && !data ? (
          <div className="mt-3 space-y-3">
            <div className="rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] p-3">
              <div className="mb-2 flex items-center justify-between">
                <div className="h-3.5 w-64 animate-pulse rounded bg-[#141414]" />
                <div className="h-3.5 w-28 animate-pulse rounded bg-[#141414]" />
              </div>
              <div className="h-[440px] w-full animate-pulse rounded border border-[#1a1a1a] bg-[#0a0a0a]" />
            </div>
            <div className="grid gap-3 lg:grid-cols-3">
              {Array.from({ length: 3 }).map((_, idx) => (
                <div key={idx} className="space-y-1.5 rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] p-3">
                  <div className="h-3.5 w-36 animate-pulse rounded bg-[#141414]" />
                  {Array.from({ length: 6 }).map((__, rIdx) => (
                    <div key={rIdx} className="h-7 w-full animate-pulse rounded bg-[#141414]" />
                  ))}
                </div>
              ))}
            </div>
          </div>
        ) : error ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#ff6b81]/30 bg-[#ff6b81]/10 px-4 py-3 text-sm text-[#ff6b81]">
            <span>Failed to load: {error}</span>
            <button
              type="button"
              onClick={() => void loadSpaghetti(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#ff6b81]/40 bg-[#0a0a0a] px-3 py-1 text-xs font-semibold text-[#e5e5e5] transition-colors hover:border-[#ff6b81] hover:bg-[#141414]"
            >
              <RefreshIcon className="h-3.5 w-3.5" />
              <span>Retry</span>
            </button>
          </div>
        ) : (
          <>
            {warning && (
              <div className="mt-3 rounded-lg border border-[#f59e0b]/30 bg-[#f59e0b]/10 px-3 py-2 text-xs text-[#f59e0b]">
                {warning}
              </div>
            )}

            <div className="mt-3 overflow-hidden rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-[#a3a3a3]">{axisLabel} • Click any line or ticker row to pin</span>
                {activeSeries && (
                  <div className="flex items-center gap-3 text-xs tabular-nums">
                    <span className="font-bold" style={{ color: colorForSymbol(activeSeries.symbol) }}>
                      {toDisplaySymbol(exchange, activeSeries.symbol)}
                    </span>
                    <span className={`font-semibold ${signedColor(activeSeries.points.at(-1) ?? 0)}`}>
                      {(activeSeries.points.at(-1) ?? 0) > 0 ? "+" : ""}
                      {(activeSeries.points.at(-1) ?? 0).toFixed(2)}%
                    </span>
                    <span className="text-[#737373]">24h Vol: ${formatNumber(activeSeries.amount24)}</span>
                  </div>
                )}
              </div>

              <div className="terminal-scrollbar relative w-full overflow-x-auto rounded border border-[#1a1a1a] bg-[#0a0a0a]">
                <svg
                  viewBox={`0 0 ${CHART_W} ${CHART_H}`}
                  className="min-w-[900px] w-full"
                  role="img"
                  aria-label={`${modeTitle} chart`}
                >
                  <rect x="0" y="0" width={CHART_W} height={CHART_H} fill="#0a0a0a" />

                  {/* Y-axis grid lines & labels */}
                  {[yBounds.max, midHigh, 0, midLow, yBounds.min].map((val, idx) => {
                    const y = yForValue(val, yBounds.min, yBounds.max);
                    const isZero = Math.abs(val) < 1e-6;
                    return (
                      <g key={idx}>
                        <line
                          x1={PAD_X}
                          y1={y}
                          x2={CHART_W - PAD_X}
                          y2={y}
                          stroke={isZero ? "#383838" : "#1a1a1a"}
                          strokeWidth={isZero ? "1.2" : "1"}
                          strokeDasharray={isZero ? "5 4" : undefined}
                        />
                        <text
                          x={PAD_X - 6}
                          y={y + 4}
                          textAnchor="end"
                          fill={isZero ? "#a3a3a3" : "#737373"}
                          fontSize="10"
                          fontFamily="var(--font-mono), monospace"
                        >
                          {val > 0 ? `+${val.toFixed(1)}%` : `${val.toFixed(1)}%`}
                        </text>
                      </g>
                    );
                  })}

                  <line x1={PAD_X} y1={PAD_Y} x2={PAD_X} y2={CHART_H - PAD_Y} stroke="#242424" strokeWidth="1" />
                  <line
                    x1={PAD_X}
                    y1={CHART_H - PAD_Y}
                    x2={CHART_W - PAD_X}
                    y2={CHART_H - PAD_Y}
                    stroke="#242424"
                    strokeWidth="1"
                  />

                  {series.map((s) => {
                    const points = chartPoints(s.points, yBounds.min, yBounds.max);
                    const selected = activeSymbol === s.symbol;
                    return (
                      <polyline
                        key={s.symbol}
                        points={points}
                        fill="none"
                        stroke={colorForSymbol(s.symbol)}
                        strokeWidth={selected ? 2.6 : 1.15}
                        opacity={activeSymbol ? (selected ? 1 : 0.14) : 0.65}
                        className="cursor-pointer transition-opacity"
                        onMouseEnter={() => setHoveredSymbol(s.symbol)}
                        onMouseLeave={() => setHoveredSymbol(null)}
                        onClick={() => setLockedSymbol((prev) => (prev === s.symbol ? null : s.symbol))}
                      />
                    );
                  })}

                  {/* Zero baseline label on right */}
                  <text
                    x={CHART_W - PAD_X + 6}
                    y={zeroY + 4}
                    fill="#a3a3a3"
                    fontSize="10"
                    fontFamily="var(--font-mono), monospace"
                  >
                    0.0%
                  </text>
                </svg>

                {series.length === 0 && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0a0a0a]/85 px-4 text-center">
                    <div className="mb-2 flex h-9 w-9 items-center justify-center rounded-full border border-[#242424] bg-[#141414] text-[#737373]">
                      <ChartIcon className="h-4 w-4" />
                    </div>
                    <p className="text-sm font-semibold text-[#e5e5e5]">No matching trajectories</p>
                    <p className="mt-1 text-xs text-[#737373]">
                      No contracts match your current symbol or exclusion filter.
                    </p>
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-[#383838] bg-[#141414] px-3 py-1.5 text-xs font-semibold text-[#e5e5e5] transition-colors hover:bg-[#171717]"
                    >
                      <RefreshIcon className="h-3.5 w-3.5" />
                      <span>Reset filters</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="mt-3 grid gap-3 lg:grid-cols-3">
              <div className="rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] p-3">
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#3ee0a1]">
                  Relative Leaders ({timeframe})
                </div>
                <div className="space-y-1 text-xs">
                  {winners.map((s) => {
                    const endVal = s.points.at(-1) ?? 0;
                    const isPinned = lockedSymbol === s.symbol;
                    return (
                      <button
                        key={s.symbol}
                        type="button"
                        aria-pressed={isPinned}
                        onMouseEnter={() => setHoveredSymbol(s.symbol)}
                        onMouseLeave={() => setHoveredSymbol(null)}
                        onClick={() => setLockedSymbol((prev) => (prev === s.symbol ? null : s.symbol))}
                        className={`flex w-full items-center justify-between rounded border px-2.5 py-1.5 text-left tabular-nums transition-colors ${
                          isPinned
                            ? "border-[#f59e0b]/40 bg-[#171717]"
                            : "border-[#1a1a1a] bg-[#141414] hover:border-[#383838] hover:bg-[#171717]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: colorForSymbol(s.symbol) }}>
                          {isPinned && <PinIcon filled className="h-3 w-3 text-[#f59e0b]" />}
                          <span>{toDisplaySymbol(exchange, s.symbol)}</span>
                        </span>
                        <span className={`font-semibold ${signedColor(endVal)}`}>
                          {endVal > 0 ? "+" : ""}
                          {endVal.toFixed(2)}%
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] p-3">
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#ff6b81]">
                  Relative Laggards ({timeframe})
                </div>
                <div className="space-y-1 text-xs">
                  {laggards.map((s) => {
                    const endVal = s.points.at(-1) ?? 0;
                    const isPinned = lockedSymbol === s.symbol;
                    return (
                      <button
                        key={s.symbol}
                        type="button"
                        aria-pressed={isPinned}
                        onMouseEnter={() => setHoveredSymbol(s.symbol)}
                        onMouseLeave={() => setHoveredSymbol(null)}
                        onClick={() => setLockedSymbol((prev) => (prev === s.symbol ? null : s.symbol))}
                        className={`flex w-full items-center justify-between rounded border px-2.5 py-1.5 text-left tabular-nums transition-colors ${
                          isPinned
                            ? "border-[#f59e0b]/40 bg-[#171717]"
                            : "border-[#1a1a1a] bg-[#141414] hover:border-[#383838] hover:bg-[#171717]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: colorForSymbol(s.symbol) }}>
                          {isPinned && <PinIcon filled className="h-3 w-3 text-[#f59e0b]" />}
                          <span>{toDisplaySymbol(exchange, s.symbol)}</span>
                        </span>
                        <span className={`font-semibold ${signedColor(endVal)}`}>
                          {endVal > 0 ? "+" : ""}
                          {endVal.toFixed(2)}%
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] p-3">
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#a3a3a3]">
                  Inspected Contract
                </div>
                {activeSeries ? (
                  <div className="space-y-2.5 rounded border border-[#242424] bg-[#141414] p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-base font-bold" style={{ color: colorForSymbol(activeSeries.symbol) }}>
                        {toDisplaySymbol(exchange, activeSeries.symbol)}
                      </span>
                      <span className={`text-sm font-semibold tabular-nums ${signedColor(activeSeries.points.at(-1) ?? 0)}`}>
                        {(activeSeries.points.at(-1) ?? 0) > 0 ? "+" : ""}
                        {(activeSeries.points.at(-1) ?? 0).toFixed(2)}%
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-[11px] tabular-nums">
                      <div className="rounded border border-[#1a1a1a] bg-[#0a0a0a] p-2">
                        <div className="text-[#737373]">24h Turnover</div>
                        <div className="font-semibold text-[#e5e5e5]">${formatNumber(activeSeries.amount24)}</div>
                      </div>
                      <div className="rounded border border-[#1a1a1a] bg-[#0a0a0a] p-2">
                        <div className="text-[#737373]">Window Peak / Low</div>
                        <div className="font-semibold text-[#e5e5e5]">
                          {Math.max(...activeSeries.points).toFixed(1)}% / {Math.min(...activeSeries.points).toFixed(1)}%
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <a
                        href={toExchangeTradeUrl(exchange, activeSeries.symbol)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded border border-[#3ee0a1]/40 bg-[#3ee0a1]/10 px-3 py-1.5 text-[11px] font-semibold text-[#3ee0a1] transition-colors hover:bg-[#3ee0a1]/20"
                      >
                        <span>Trade on {EXCHANGE_LABEL[exchange]}</span>
                        <ExternalLinkIcon className="h-3 w-3" />
                      </a>
                      <a
                        href={toTradingViewChartUrl(exchange, activeSeries.symbol)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded border border-[#242424] bg-[#0a0a0a] px-3 py-1.5 text-[11px] text-[#a3a3a3] transition-colors hover:border-[#383838] hover:text-[#e5e5e5]"
                      >
                        <span>TradingView</span>
                        <ExternalLinkIcon className="h-3 w-3" />
                      </a>
                    </div>
                  </div>
                ) : (
                  <div className="rounded border border-[#1a1a1a] bg-[#141414] p-4 text-xs text-[#737373]">
                    Hover or click any line on the chart or symbol in the leaderboards to inspect its trajectory and open trade links.
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
