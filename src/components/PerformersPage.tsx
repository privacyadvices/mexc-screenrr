"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  toDisplaySymbol,
  toExchangeTradeUrl,
  toTradingViewChartUrl,
  toTradingViewSymbol,
} from "@/lib/exchange";
import {
  formatFunding,
  formatNumber,
  formatPercent,
  formatPriceDisplay,
  isNeutralFunding,
} from "@/lib/screener";
import { loadWatchlistFromStorage, saveWatchlistToStorage, toWatchKey } from "@/lib/watchlist";
import { PerpChart } from "@/components/PerpChart";
import { ExchangeBadgeIcon } from "@/components/OrionModals";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  BoltIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  ExternalLinkIcon,
  MonitorIcon,
  RefreshIcon,
  SearchIcon,
  StarIcon,
} from "@/components/TerminalIcons";

type Period = "24h" | "7d" | "30d" | "90d" | "1y";
type ViewMode = "gainers" | "losers";
type ChartEngine = "pro" | "tv";
type ChartStyle = "1" | "8" | "3";

type PerformerRow = {
  symbol: string;
  price: number;
  priceScale?: number;
  change24h: number | null;
  change7d: number | null;
  change30d: number | null;
  change90d: number | null;
  change1y: number | null;
  volume24: number;
  oiUsd: number;
  funding: number;
  mcap: number | null;
  basisPct: number | null;
  rangePos24h: number | null;
  maxLeverage: number | null;
  isZeroFee: boolean;
  isNew: boolean;
  isHot: boolean;
  sectors: string[];
};

type PerformersResponse = {
  asOf: number;
  period: Period;
  totalContracts?: number;
  gainers: PerformerRow[];
  losers: PerformerRow[];
};

type SortKey =
  | "symbol"
  | "price"
  | "change"
  | "change24h"
  | "change7d"
  | "change30d"
  | "change90d"
  | "volume"
  | "oi"
  | "funding"
  | "mcap";

const exchange = "mexc" as const;

const TV_INTERVALS: { id: string; label: string; title: string }[] = [
  { id: "1", label: "1m", title: "1 Minute" },
  { id: "5", label: "5m", title: "5 Minutes" },
  { id: "15", label: "15m", title: "15 Minutes" },
  { id: "60", label: "1h", title: "1 Hour" },
  { id: "240", label: "4h", title: "4 Hours" },
  { id: "D", label: "1D", title: "1 Day" },
];

const FIXED_HORIZON_COLUMNS: { key: "change24h" | "change7d" | "change30d" | "change90d"; period: Period; label: string }[] = [
  { key: "change24h", period: "24h", label: "24h %" },
  { key: "change7d", period: "7d", label: "7d %" },
  { key: "change30d", period: "30d", label: "30d %" },
  { key: "change90d", period: "90d", label: "90d %" },
];

function changeForPeriod(row: PerformerRow, period: Period): number | null {
  switch (period) {
    case "24h":
      return row.change24h;
    case "7d":
      return row.change7d;
    case "30d":
      return row.change30d;
    case "90d":
      return row.change90d;
    case "1y":
      return row.change1y;
  }
}

function changeColor(change: number | null | undefined): string {
  if (change === null || change === undefined || !Number.isFinite(change)) return "text-[#737373]";
  if (change > 0) return "text-[#3ee0a1]";
  if (change < 0) return "text-[#ff6b81]";
  return "text-[#737373]";
}

function renderFormattedPrice(price: number, priceScale?: number) {
  const formatted = formatPriceDisplay(price, priceScale);
  if (formatted.startsWith("$")) {
    return (
      <>
        <span className="num-dim mr-px">$</span>
        {formatted.slice(1)}
      </>
    );
  }
  return formatted;
}

export default function PerformersPage() {
  const [data, setData] = useState<PerformersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [period, setPeriod] = useState<Period>("24h");
  const [viewMode, setViewMode] = useState<ViewMode>("gainers");
  const [query, setQuery] = useState("");
  const [minVolume24h, setMinVolume24h] = useState<number>(0);
  const [sortBy, setSortBy] = useState<SortKey>("change");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [watchlistKeys, setWatchlistKeys] = useState<Set<string>>(new Set());
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);

  const [chartEngine, setChartEngine] = useState<ChartEngine>("pro");
  const [chartInterval, setChartInterval] = useState<string>("15");
  const [chartStyle, setChartStyle] = useState<ChartStyle>("1");
  const [chartStudies, setChartStudies] = useState<Set<string>>(() => new Set(["MA36", "MA60"]));

  useEffect(() => {
    setWatchlistKeys(loadWatchlistFromStorage());
  }, []);

  const fetchPerformers = useCallback(async (targetPeriod: Period, showSpinner = false) => {
    if (showSpinner) setLoading(true);
    try {
      const res = await fetch(`/api/performers/mexc?period=${targetPeriod}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = (await res.json()) as PerformersResponse;
      setData(payload);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load performers");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const run = async () => {
      try {
        const res = await fetch(`/api/performers/mexc?period=${period}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const payload = (await res.json()) as PerformersResponse;
        if (!alive) return;
        setData(payload);
        setError(null);
      } catch (e) {
        if (!alive) return;
        setError(e instanceof Error ? e.message : "Failed to load performers");
      } finally {
        if (alive) setLoading(false);
      }
    };

    void run();
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void run();
    }, 45_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [period]);

  const handlePeriodChange = (nextPeriod: Period) => {
    setPeriod(nextPeriod);
    setSortBy((prev) => (prev === `change${nextPeriod}` ? "change" : prev));
  };

  const rows = useMemo(() => {
    const source = viewMode === "gainers" ? data?.gainers : data?.losers;
    if (!source) return [];

    const q = query.trim().toLowerCase();
    const filtered = source.filter((r) => {
      if (q && !r.symbol.toLowerCase().includes(q) && !toDisplaySymbol(exchange, r.symbol).toLowerCase().includes(q)) {
        return false;
      }
      if (minVolume24h > 0 && r.volume24 < minVolume24h) return false;
      return true;
    });

    const readVal = (r: PerformerRow): number | string | null => {
      switch (sortBy) {
        case "symbol":
          return toDisplaySymbol(exchange, r.symbol);
        case "price":
          return r.price;
        case "change24h":
          return r.change24h;
        case "change7d":
          return r.change7d;
        case "change30d":
          return r.change30d;
        case "change90d":
          return r.change90d;
        case "volume":
          return r.volume24;
        case "oi":
          return r.oiUsd;
        case "funding":
          return r.funding;
        case "mcap":
          return r.mcap;
        case "change":
        default: {
          const c = changeForPeriod(r, period);
          if (c === null || !Number.isFinite(c)) return null;
          return viewMode === "losers" ? Math.abs(c) : c;
        }
      }
    };

    return [...filtered].sort((a, b) => {
      const av = readVal(a);
      const bv = readVal(b);
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      if (typeof av === "string" && typeof bv === "string") {
        const cmp = av.localeCompare(bv, undefined, { numeric: true, sensitivity: "base" });
        return sortDir === "desc" ? -cmp : cmp;
      }
      const an = Number(av);
      const bn = Number(bv);
      return sortDir === "desc" ? bn - an : an - bn;
    });
  }, [data, viewMode, query, minVolume24h, sortBy, sortDir, period]);

  const selectedRow = useMemo(() => {
    if (!selectedSymbol || !data) return null;
    return (
      rows.find((r) => r.symbol === selectedSymbol) ??
      data.gainers.find((r) => r.symbol === selectedSymbol) ??
      data.losers.find((r) => r.symbol === selectedSymbol) ??
      null
    );
  }, [selectedSymbol, data, rows]);

  const toggleWatch = (symbol: string) => {
    setWatchlistKeys((prev) => {
      const next = new Set(prev);
      const key = toWatchKey(exchange, symbol);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      saveWatchlistToStorage(next);
      return next;
    });
  };

  const toggleStudy = (studyId: string) => {
    setChartStudies((prev) => {
      const next = new Set(prev);
      if (next.has(studyId)) next.delete(studyId);
      else next.add(studyId);
      return next;
    });
  };

  const chartSrc = useMemo(() => {
    if (!selectedSymbol) return null;
    const tv = toTradingViewSymbol(exchange, selectedSymbol);
    const studyParams = Array.from(chartStudies)
      .map((s) => (s === "MA36" || s === "MA60" ? "MASimple@tv-basicstudies" : s))
      .map((s) => `&studies=${encodeURIComponent(s)}`)
      .join("");
    return `https://s.tradingview.com/widgetembed/?symbol=${encodeURIComponent(`${tv.prefix}:${tv.symbol}`)}&interval=${chartInterval}&hidesidetoolbar=0&symboledit=1&saveimage=0&toolbarbg=090b10&theme=dark&style=${chartStyle}&locale=en${studyParams}`;
  }, [selectedSymbol, chartInterval, chartStyle, chartStudies]);

  const handleSort = (key: SortKey) => {
    if (sortBy === key) setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    else {
      setSortBy(key);
      setSortDir(key === "symbol" ? "asc" : "desc");
    }
  };

  const resetFilters = () => {
    setQuery("");
    setMinVolume24h(0);
  };

  const visibleFixedHorizons = useMemo(
    () => FIXED_HORIZON_COLUMNS.filter((c) => c.period !== period),
    [period],
  );

  const columns = useMemo(
    () =>
      [
        { key: "symbol" as SortKey, label: "# / Symbol", align: "left" as const },
        { key: "price" as SortKey, label: "Price", align: "right" as const },
        { key: "change" as SortKey, label: `${period} %`, align: "right" as const },
        ...visibleFixedHorizons.map((h) => ({
          key: h.key as SortKey,
          label: h.label,
          align: "right" as const,
        })),
        { key: "volume" as SortKey, label: "Vol 24h", align: "right" as const },
        { key: "oi" as SortKey, label: "OI $", align: "right" as const },
        { key: "funding" as SortKey, label: "Funding", align: "right" as const },
        { key: "mcap" as SortKey, label: "MCAP", align: "right" as const },
      ] as const,
    [period, visibleFixedHorizons],
  );

  return (
    <div className="min-h-dvh w-full max-w-[100vw] overflow-x-clip bg-[#0a0a0a] text-[#e5e5e5]">
      <div className="mx-auto max-w-[2100px] px-2.5 py-2.5 sm:px-4">
        <header className="relative z-40 rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] px-3 py-2.5 md:sticky md:top-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[#242424] bg-[#141414]">
                <ExchangeBadgeIcon exchange={exchange} size="sm" />
              </div>
              <div className="min-w-0">
                <h1 className="truncate text-[14px] font-bold tracking-tight text-[#e5e5e5]">
                  MEXC Multi-Horizon Top Performers
                </h1>
                <p className="text-[11px] text-[#737373] tabular-nums">
                  {viewMode === "gainers" ? "Top Gainers" : "Top Losers"} • Horizon{" "}
                  <strong className="font-semibold text-[#e5e5e5]">{period}</strong> • {rows.length} shown of{" "}
                  {data?.totalContracts ?? 0} MEXC perpetuals •{" "}
                  {data ? new Date(data.asOf).toLocaleTimeString() : "--:--:--"}
                </p>
              </div>
            </div>

            <nav className="scrollbar-none flex max-w-full items-center gap-0.5 overflow-x-auto rounded-md border border-[#1a1a1a] bg-[#0a0a0a] p-0.5 text-[11px]">
              <Link
                href="/screener/mexc"
                className="inline-flex h-[24px] shrink-0 items-center rounded px-2 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
              >
                MEXC Screener
              </Link>
              <Link
                href="/screener/mexc/spaghetti/price"
                className="inline-flex h-[24px] shrink-0 items-center rounded px-2 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
              >
                Spaghetti
              </Link>
              <Link
                href="/screener/watchlist"
                className="inline-flex h-[24px] shrink-0 items-center gap-1 rounded px-2 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
              >
                <StarIcon filled className="h-3 w-3 text-[#f59e0b]" />
                <span>Watchlist</span>
                <span className="rounded bg-[#171717] px-1 text-[9.5px] text-[#a3a3a3] tabular-nums">
                  {watchlistKeys.size}
                </span>
              </Link>
              <Link
                href="/screener/journal"
                className="inline-flex h-[24px] shrink-0 items-center rounded px-2 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
              >
                Journal
              </Link>
            </nav>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-[#1a1a1a] pt-2">
            <span className="text-[11px] font-medium text-[#737373]">Horizon:</span>
            <div className="flex items-center rounded-md border border-[#242424] bg-[#0a0a0a] p-0.5">
              {(["24h", "7d", "30d", "90d", "1y"] as Period[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={period === p}
                  onClick={() => handlePeriodChange(p)}
                  className={`rounded px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                    period === p
                      ? "border border-[#383838] bg-[#171717] text-[#e5e5e5]"
                      : "border border-transparent text-[#737373] hover:bg-[#141414] hover:text-[#e5e5e5]"
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>

            <div className="flex items-center rounded-md border border-[#242424] bg-[#0a0a0a] p-0.5">
              <button
                type="button"
                aria-pressed={viewMode === "gainers"}
                onClick={() => setViewMode("gainers")}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                  viewMode === "gainers"
                    ? "border border-[#3ee0a1]/40 bg-[#3ee0a1]/10 text-[#3ee0a1]"
                    : "border border-transparent text-[#737373] hover:bg-[#141414] hover:text-[#e5e5e5]"
                }`}
              >
                <ArrowUpIcon className="h-3 w-3" />
                <span>Top Gainers ({data?.gainers.length ?? 0})</span>
              </button>
              <button
                type="button"
                aria-pressed={viewMode === "losers"}
                onClick={() => setViewMode("losers")}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                  viewMode === "losers"
                    ? "border border-[#ff6b81]/40 bg-[#ff6b81]/10 text-[#ff6b81]"
                    : "border border-transparent text-[#737373] hover:bg-[#141414] hover:text-[#e5e5e5]"
                }`}
              >
                <ArrowDownIcon className="h-3 w-3" />
                <span>Top Losers ({data?.losers.length ?? 0})</span>
              </button>
            </div>

            <div className="relative flex items-center">
              <SearchIcon className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-[#737373]" />
              <input
                id="performers-search"
                name="performersSearch"
                aria-label="Filter performer symbols"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter symbol..."
                className="h-7 w-40 rounded-md border border-[#242424] bg-[#141414] pl-7 pr-2.5 text-[11px] text-[#e5e5e5] outline-none transition-colors placeholder:text-[#737373] focus:border-[#383838]"
              />
            </div>

            <select
              id="performers-min-vol"
              name="minVolume24h"
              aria-label="Minimum 24h volume filter"
              value={minVolume24h}
              onChange={(e) => setMinVolume24h(Number(e.target.value))}
              className="h-7 rounded-md border border-[#242424] bg-[#141414] px-2 text-[11px] text-[#e5e5e5] outline-none transition-colors focus:border-[#383838]"
            >
              <option value={0}>Min 24h Vol: All</option>
              <option value={500_000}>Min Vol &gt; $500K</option>
              <option value={2_000_000}>Min Vol &gt; $2M</option>
              <option value={10_000_000}>Min Vol &gt; $10M</option>
              <option value={50_000_000}>Min Vol &gt; $50M</option>
            </select>
          </div>
        </header>

        {loading && !data ? (
          <div className="mt-3 overflow-hidden rounded-lg border border-[#1a1a1a] bg-[#0a0a0a]">
            <div className="border-b border-[#1a1a1a] bg-[#0f0f0f] px-3 py-2 text-[11px] font-semibold text-[#737373]">
              Loading performers...
            </div>
            <div className="divide-y divide-[#1a1a1a]">
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className="flex h-[37px] items-center justify-between gap-4 px-3">
                  <div className="flex items-center gap-2">
                    <div className="h-3 w-4 animate-pulse rounded bg-[#141414]" />
                    <div className="h-3.5 w-20 animate-pulse rounded bg-[#141414]" />
                  </div>
                  <div className="flex items-center gap-4">
                    <div className="h-3 w-14 animate-pulse rounded bg-[#141414]" />
                    <div className="h-3 w-12 animate-pulse rounded bg-[#141414]" />
                    <div className="hidden h-3 w-14 animate-pulse rounded bg-[#141414] sm:block" />
                    <div className="hidden h-3 w-16 animate-pulse rounded bg-[#141414] md:block" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : error ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#ff6b81]/30 bg-[#ff6b81]/10 px-4 py-3 text-sm text-[#ff6b81]">
            <span>Failed to load: {error}</span>
            <button
              type="button"
              onClick={() => void fetchPerformers(period, true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#ff6b81]/40 bg-[#0a0a0a] px-3 py-1 text-xs font-semibold text-[#e5e5e5] transition-colors hover:border-[#ff6b81] hover:bg-[#141414]"
            >
              <RefreshIcon className="h-3.5 w-3.5" />
              <span>Retry</span>
            </button>
          </div>
        ) : (
          <div className={`mt-3 grid gap-3 ${selectedSymbol ? "xl:grid-cols-[1fr_580px]" : "grid-cols-1"}`}>
            <div className="min-w-0 overflow-hidden rounded-lg border border-[#1a1a1a] bg-[#0a0a0a]">
              <div className="terminal-scrollbar max-h-[calc(100dvh-180px)] overflow-auto">
                <table className="min-w-full text-[12px] tabular-nums">
                  <thead className="sticky top-0 z-30 bg-[#0f0f0f]">
                    <tr className="border-b border-[#1a1a1a] text-[10.5px] text-[#737373]">
                      {columns.map((col) => {
                        const isSorted = sortBy === col.key;
                        const alignClass = col.align === "left" ? "text-left" : "text-right";
                        return (
                          <th
                            key={col.key}
                            onClick={() => handleSort(col.key)}
                            className={`cursor-pointer select-none whitespace-nowrap px-3 py-2 ${alignClass} font-semibold uppercase tracking-wide transition-colors hover:text-[#e5e5e5] ${
                              isSorted ? "bg-[#171717] text-[#e5e5e5]" : ""
                            }`}
                          >
                            <span className="inline-flex items-center gap-1">
                              <span>{col.label}</span>
                              {isSorted ? (
                                sortDir === "desc" ? (
                                  <ChevronDownIcon className="h-3 w-3 text-[#e5e5e5]" />
                                ) : (
                                  <ChevronUpIcon className="h-3 w-3 text-[#f59e0b]" />
                                )
                              ) : null}
                            </span>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.length === 0 ? (
                      <tr>
                        <td colSpan={columns.length} className="px-4 py-12 text-center">
                          <div className="flex flex-col items-center justify-center">
                            <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-full border border-[#242424] bg-[#141414] text-[#737373]">
                              <SearchIcon className="h-4 w-4" />
                            </div>
                            <p className="text-sm font-semibold text-[#e5e5e5]">No matching performers found</p>
                            <p className="mt-1 text-xs text-[#737373]">
                              Try clearing the symbol filter or lowering the minimum 24h volume threshold.
                            </p>
                            {(query.trim() || minVolume24h > 0) && (
                              <button
                                type="button"
                                onClick={resetFilters}
                                className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-[#383838] bg-[#141414] px-3 py-1.5 text-xs font-semibold text-[#e5e5e5] transition-colors hover:bg-[#171717]"
                              >
                                <RefreshIcon className="h-3.5 w-3.5" />
                                <span>Reset filters</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ) : (
                      rows.map((row, idx) => {
                        const activeChange = changeForPeriod(row, period);
                        const isSelected = selectedSymbol === row.symbol;
                        const isWatched = watchlistKeys.has(toWatchKey(exchange, row.symbol));
                        const displaySym = toDisplaySymbol(exchange, row.symbol);
                        const fundingNeutral = isNeutralFunding(row.funding);
                        return (
                          <tr
                            key={row.symbol}
                            onClick={() => setSelectedSymbol((prev) => (prev === row.symbol ? null : row.symbol))}
                            className={`h-[37px] cursor-pointer border-b border-[#1a1a1a] transition-colors ${
                              isSelected ? "bg-[#141414]" : "bg-[#0a0a0a] hover:bg-[#121212]"
                            }`}
                          >
                            <td
                              className={`border-l-2 px-3 font-semibold text-[#e5e5e5] ${
                                isSelected
                                  ? "border-l-[#e5e5e5]"
                                  : isWatched
                                    ? "border-l-[#f59e0b]"
                                    : "border-l-transparent"
                              }`}
                            >
                              <div className="flex items-center gap-1.5">
                                <span className="inline-block w-5 text-[10px] text-[#737373]">{idx + 1}</span>
                                <button
                                  type="button"
                                  aria-pressed={isWatched}
                                  aria-label={
                                    isWatched
                                      ? `Remove ${displaySym} from watchlist`
                                      : `Add ${displaySym} to watchlist`
                                  }
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleWatch(row.symbol);
                                  }}
                                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors ${
                                    isWatched
                                      ? "text-[#f59e0b] hover:bg-[#171717]"
                                      : "text-[#737373] hover:bg-[#171717] hover:text-[#f59e0b]"
                                  }`}
                                  title={
                                    isWatched
                                      ? "Starred in Watchlist (Click to unstar)"
                                      : "Click to Star / Add to Watchlist"
                                  }
                                >
                                  <StarIcon filled={isWatched} className="h-3.5 w-3.5" />
                                </button>
                                <span className="whitespace-nowrap">{displaySym}</span>
                                {row.isZeroFee && (
                                  <span className="rounded border border-[#3ee0a1]/30 bg-[#3ee0a1]/10 px-1 py-px text-[9px] font-medium text-[#3ee0a1]">
                                    0%
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-3 text-right text-[#e5e5e5]">
                              {renderFormattedPrice(row.price, row.priceScale)}
                            </td>
                            <td className={`whitespace-nowrap px-3 text-right font-semibold ${changeColor(activeChange)}`}>
                              {formatPercent(activeChange)}
                            </td>
                            {visibleFixedHorizons.map((h) => {
                              const val = row[h.key];
                              return (
                                <td key={h.key} className={`whitespace-nowrap px-3 text-right ${changeColor(val)}`}>
                                  {formatPercent(val)}
                                </td>
                              );
                            })}
                            <td className="whitespace-nowrap px-3 text-right text-[#a3a3a3]">
                              ${formatNumber(row.volume24)}
                            </td>
                            <td className="whitespace-nowrap px-3 text-right text-[#a3a3a3]">
                              {row.oiUsd ? `$${formatNumber(row.oiUsd)}` : "—"}
                            </td>
                            <td
                              className={`whitespace-nowrap px-3 text-right ${
                                fundingNeutral
                                  ? "text-[#737373]"
                                  : row.funding > 0
                                    ? "text-[#3ee0a1]"
                                    : "text-[#ff6b81]"
                              }`}
                            >
                              {formatFunding(row.funding)}
                            </td>
                            <td className="whitespace-nowrap px-3 text-right text-[#a3a3a3]">
                              {row.mcap === null ? "—" : `$${formatNumber(row.mcap)}`}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Right Docked Chart — mounted when a ticker row is clicked */}
            {selectedSymbol && (
              <div className="min-w-0 self-start overflow-hidden rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] xl:sticky xl:top-[108px]">
                <div className="border-b border-[#1a1a1a] bg-[#0f0f0f] px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ExchangeBadgeIcon exchange={exchange} size="sm" />
                      <span className="text-xs font-bold text-[#e5e5e5]">
                        {toDisplaySymbol(exchange, selectedSymbol)}
                      </span>
                      <span className="rounded border border-[#242424] bg-[#141414] px-1.5 py-0.5 text-[10px] font-medium text-[#a3a3a3]">
                        MEXC
                      </span>
                      {selectedRow && (
                        <span className="text-xs font-semibold text-[#e5e5e5] tabular-nums">
                          {renderFormattedPrice(selectedRow.price, selectedRow.priceScale)}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <a
                        href={toExchangeTradeUrl(exchange, selectedSymbol)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border border-[#3ee0a1]/40 bg-[#3ee0a1]/10 px-2 py-1 text-[11px] font-semibold text-[#3ee0a1] transition-colors hover:bg-[#3ee0a1]/20"
                      >
                        <span>Trade MEXC</span>
                        <ExternalLinkIcon className="h-3 w-3" />
                      </a>
                      <a
                        href={toTradingViewChartUrl(exchange, selectedSymbol)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border border-[#242424] bg-[#141414] px-2 py-1 text-[11px] text-[#a3a3a3] transition-colors hover:border-[#383838] hover:text-[#e5e5e5]"
                      >
                        <span>TV</span>
                        <ExternalLinkIcon className="h-3 w-3" />
                      </a>
                      <button
                        type="button"
                        aria-label="Close chart"
                        onClick={() => setSelectedSymbol(null)}
                        className="inline-flex items-center gap-1 rounded-md border border-[#ff6b81]/40 bg-[#ff6b81]/10 px-2 py-1 text-[11px] font-semibold text-[#ff6b81] transition-colors hover:bg-[#ff6b81]/20"
                      >
                        <CloseIcon className="h-3 w-3" />
                        <span>Close</span>
                      </button>
                    </div>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 border-t border-[#1a1a1a] pt-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <div className="flex items-center rounded-md border border-[#242424] bg-[#0a0a0a] p-0.5">
                        {TV_INTERVALS.map((intv) => (
                          <button
                            key={intv.id}
                            type="button"
                            aria-pressed={chartInterval === intv.id}
                            onClick={() => setChartInterval(intv.id)}
                            title={intv.title}
                            className={`rounded px-2 py-0.5 font-mono text-[10.5px] font-bold transition-colors ${
                              chartInterval === intv.id
                                ? "border border-[#383838] bg-[#171717] text-[#e5e5e5]"
                                : "border border-transparent text-[#737373] hover:bg-[#141414] hover:text-[#e5e5e5]"
                            }`}
                          >
                            {intv.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center rounded-md border border-[#242424] bg-[#0a0a0a] p-0.5">
                        {(
                          [
                            { id: "1", label: "Candles" },
                            { id: "8", label: "Heikin" },
                            { id: "3", label: "Area" },
                          ] as const
                        ).map((st) => (
                          <button
                            key={st.id}
                            type="button"
                            aria-pressed={chartStyle === st.id}
                            onClick={() => setChartStyle(st.id)}
                            className={`rounded px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                              chartStyle === st.id
                                ? "bg-[#171717] text-[#e5e5e5]"
                                : "text-[#737373] hover:text-[#e5e5e5]"
                            }`}
                          >
                            {st.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <div className="flex items-center gap-0.5 rounded-md border border-[#242424] bg-[#0a0a0a] p-0.5">
                        {(
                          [
                            { id: "MA36", label: "MA 36", dotColor: "bg-[#f23645]" },
                            { id: "MA60", label: "MA 60", dotColor: "bg-[#a855f7]" },
                            { id: "BB@tv-basicstudies", label: "BB", dotColor: "" },
                            { id: "VWAP@tv-basicstudies", label: "VWAP", dotColor: "" },
                            { id: "RSI@tv-basicstudies", label: "RSI", dotColor: "" },
                            ...(chartEngine === "tv"
                              ? ([{ id: "MACD@tv-basicstudies", label: "MACD", dotColor: "" }] as const)
                              : []),
                          ] as const
                        ).map((ind) => {
                          const active = chartStudies.has(ind.id);
                          return (
                            <button
                              key={ind.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() => toggleStudy(ind.id)}
                              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                                active
                                  ? ind.id === "MA36"
                                    ? "border border-[#f23645]/50 bg-[#f23645]/15 text-[#ff8a93]"
                                    : ind.id === "MA60"
                                      ? "border border-[#a855f7]/50 bg-[#a855f7]/15 text-[#d8b4fe]"
                                      : "border border-[#383838] bg-[#171717] text-[#e5e5e5]"
                                  : "border border-transparent text-[#737373] hover:bg-[#141414] hover:text-[#e5e5e5]"
                              }`}
                            >
                              {ind.dotColor && <span className={`h-1.5 w-1.5 rounded-full ${ind.dotColor}`} />}
                              <span>{ind.label}</span>
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex items-center rounded-md border border-[#242424] bg-[#0a0a0a] p-0.5">
                        <button
                          type="button"
                          aria-pressed={chartEngine === "pro"}
                          onClick={() => setChartEngine("pro")}
                          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                            chartEngine === "pro"
                              ? "border border-[#383838] bg-[#171717] text-[#e5e5e5]"
                              : "border border-transparent text-[#737373] hover:text-[#e5e5e5]"
                          }`}
                        >
                          <BoltIcon className="h-3 w-3" />
                          <span>% Crosshair Chart</span>
                        </button>
                        <button
                          type="button"
                          aria-pressed={chartEngine === "tv"}
                          onClick={() => setChartEngine("tv")}
                          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                            chartEngine === "tv"
                              ? "border border-[#383838] bg-[#171717] text-[#e5e5e5]"
                              : "border border-transparent text-[#737373] hover:text-[#e5e5e5]"
                          }`}
                        >
                          <MonitorIcon className="h-3 w-3" />
                          <span>TV Widget</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="h-[460px] w-full bg-[#0a0a0a] sm:h-[500px]">
                  {chartEngine === "pro" ? (
                    <PerpChart
                      exchange={exchange}
                      symbol={selectedSymbol}
                      displaySymbol={toDisplaySymbol(exchange, selectedSymbol)}
                      interval={chartInterval}
                      chartStyle={chartStyle}
                      livePrice={selectedRow?.price ?? null}
                      priceScale={selectedRow?.priceScale}
                      studies={chartStudies}
                      onToggleStudy={toggleStudy}
                    />
                  ) : chartSrc ? (
                    <iframe
                      key={`${selectedSymbol}:${chartInterval}:${chartStyle}:${Array.from(chartStudies).join(",")}`}
                      title={`TradingView ${selectedSymbol}`}
                      src={chartSrc}
                      className="h-full w-full border-0"
                      allow="clipboard-write; fullscreen"
                    />
                  ) : null}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
