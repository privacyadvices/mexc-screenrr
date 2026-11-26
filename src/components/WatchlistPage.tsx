"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  EXCHANGE_LABEL,
  exchangeSpaghettiPath,
  normalizeInputToExchangeSymbol,
  toDisplaySymbol,
  toExchangeTradeUrl,
  toTradingViewChartUrl,
  toTradingViewSymbol,
  type ExchangeId,
} from "@/lib/exchange";
import {
  formatFunding,
  formatNumber,
  formatPercent,
  formatPriceDisplay,
  isNeutralFunding,
  type ScreenerResponse,
} from "@/lib/screener";
import {
  loadWatchlistFromStorage,
  parseWatchKey,
  saveWatchlistToStorage,
  toWatchKey,
  type WatchlistItem,
} from "@/lib/watchlist";
import { PerpChart } from "@/components/PerpChart";
import { ExchangeBadgeIcon } from "@/components/OrionModals";
import {
  BoltIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  ExternalLinkIcon,
  MonitorIcon,
  RefreshIcon,
  StarIcon,
  TrashIcon,
} from "@/components/TerminalIcons";

type RowWithExchange = ScreenerResponse["rows"][number] & { exchange: ExchangeId };
type ChartEngine = "pro" | "tv";
type ChartStyle = "1" | "8" | "3";

type WatchSortKey =
  | "symbol"
  | "exchange"
  | "price"
  | "chg5m"
  | "chg15m"
  | "chg1h"
  | "chg24h"
  | "oiUsd"
  | "oiChg1h"
  | "rvol"
  | "funding"
  | "vol24h";

function parseWatchlistKeys(keys: Set<string>): WatchlistItem[] {
  const out: WatchlistItem[] = [];
  for (const key of keys) {
    const parsed = parseWatchKey(key);
    if (parsed) out.push(parsed);
  }
  return out;
}

function pctClass(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v) || v === 0) return "text-[#737373]";
  if (v > 0) return "text-[#3ee0a1]";
  return "text-[#ff6b81]";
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

const TV_INTERVALS: { id: string; label: string; title: string }[] = [
  { id: "1", label: "1m", title: "1 Minute" },
  { id: "5", label: "5m", title: "5 Minutes" },
  { id: "15", label: "15m", title: "15 Minutes" },
  { id: "60", label: "1h", title: "1 Hour" },
  { id: "240", label: "4h", title: "4 Hours" },
  { id: "D", label: "1D", title: "1 Day" },
];

const COLUMNS: { key: WatchSortKey; label: string; align: "left" | "right" }[] = [
  { key: "symbol", label: "Symbol", align: "left" },
  { key: "exchange", label: "Exch", align: "left" },
  { key: "price", label: "Price", align: "right" },
  { key: "chg5m", label: "5m %", align: "right" },
  { key: "chg15m", label: "15m %", align: "right" },
  { key: "chg1h", label: "1h %", align: "right" },
  { key: "chg24h", label: "24h %", align: "right" },
  { key: "oiUsd", label: "OI $", align: "right" },
  { key: "oiChg1h", label: "OI Δ 1h", align: "right" },
  { key: "rvol", label: "RVOL", align: "right" },
  { key: "funding", label: "Funding", align: "right" },
  { key: "vol24h", label: "24h Vol", align: "right" },
];

export default function WatchlistPage() {
  const [watchKeys, setWatchKeys] = useState<Set<string>>(new Set());
  const [hydrated, setHydrated] = useState(false);
  const [rows, setRows] = useState<RowWithExchange[]>([]);
  const [loading, setLoading] = useState(true);
  const rowsCountRef = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [partialWarning, setPartialWarning] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ exchange: ExchangeId; symbol: string } | null>(null);
  const [chartEngine, setChartEngine] = useState<ChartEngine>("pro");
  const [chartInterval, setChartInterval] = useState<string>("15");
  const [chartStyle, setChartStyle] = useState<ChartStyle>("1");
  const [chartStudies, setChartStudies] = useState<Set<string>>(() => new Set(["MA36", "MA60"]));
  const [addInput, setAddInput] = useState("");
  const [addExchange, setAddExchange] = useState<ExchangeId>("mexc");
  const [sortBy, setSortBy] = useState<WatchSortKey>("vol24h");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const handleSort = (key: WatchSortKey) => {
    if (sortBy === key) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortBy(key);
      setSortDir(key === "symbol" || key === "exchange" ? "asc" : "desc");
    }
  };

  const sortedRows = useMemo(() => {
    const readVal = (r: RowWithExchange): number | string | null => {
      switch (sortBy) {
        case "symbol":
          return toDisplaySymbol(r.exchange, r.symbol);
        case "exchange":
          return EXCHANGE_LABEL[r.exchange];
        case "price":
          return r.price;
        case "chg5m":
          return r.changePct["5m"];
        case "chg15m":
          return r.changePct["15m"];
        case "chg1h":
          return r.changePct["1h"];
        case "chg24h":
          return r.changePct["1d"];
        case "oiUsd":
          return r.oiUsd;
        case "oiChg1h":
          return r.oiChangePct["1h"];
        case "rvol":
          return r.rvol;
        case "funding":
          return r.funding;
        case "vol24h":
        default:
          return r.volume["1d"];
      }
    };

    return [...rows].sort((a, b) => {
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
  }, [rows, sortBy, sortDir]);

  const selectedRow = useMemo(() => {
    if (!selected) return null;
    return rows.find((r) => r.exchange === selected.exchange && r.symbol === selected.symbol) ?? null;
  }, [rows, selected]);

  useEffect(() => {
    const keys = loadWatchlistFromStorage();
    setWatchKeys(keys);
    setHydrated(true);
  }, []);

  const loadWatchlist = useCallback(
    async (keysToLoad: Set<string>, showSpinner = false) => {
      const items = parseWatchlistKeys(keysToLoad);
      if (!items.length) {
        rowsCountRef.current = 0;
        setRows([]);
        setError(null);
        setPartialWarning(null);
        setLoading(false);
        return;
      }

      if (showSpinner || rowsCountRef.current === 0) setLoading(true);

      try {
        const exchanges = Array.from(new Set(items.map((i) => i.exchange)));
        const settled = await Promise.all(
          exchanges.map(async (exchange) => {
            const symbolsForEx = items.filter((i) => i.exchange === exchange).map((i) => i.symbol);
            const partialFlag = symbolsForEx.length > 0 && symbolsForEx.length <= 25 ? "&partial=1" : "";
            const qs = symbolsForEx.length
              ? `?symbols=${encodeURIComponent(symbolsForEx.join(","))}${partialFlag}`
              : "";
            const res = await fetch(`/api/screener/${exchange}${qs}`);
            if (!res.ok) {
              return { exchange, ok: false as const, status: res.status, rows: [] as ScreenerResponse["rows"] };
            }
            const payload = (await res.json()) as { rows?: ScreenerResponse["rows"] };
            return { exchange, ok: true as const, status: res.status, rows: payload.rows ?? [] };
          }),
        );

        const failed = settled.filter((s) => !s.ok);
        if (failed.length === settled.length) {
          throw new Error(
            `Failed to fetch ${failed.map((f) => `${EXCHANGE_LABEL[f.exchange]} (HTTP ${f.status})`).join(", ")}`,
          );
        }

        const map = new Map<string, RowWithExchange>();
        for (const res of settled) {
          if (!res.ok) continue;
          for (const row of res.rows) {
            map.set(toWatchKey(res.exchange, row.symbol), { ...row, exchange: res.exchange });
          }
        }

        const selectedRows: RowWithExchange[] = [];
        for (const item of items) {
          const found = map.get(toWatchKey(item.exchange, item.symbol));
          if (found) selectedRows.push(found);
        }

        selectedRows.sort((a, b) => (b.volume["1d"] ?? 0) - (a.volume["1d"] ?? 0));

        rowsCountRef.current = selectedRows.length;
        setRows(selectedRows);
        setSelected((prev) =>
          prev && selectedRows.some((r) => r.symbol === prev.symbol && r.exchange === prev.exchange) ? prev : null,
        );
        setError(null);
        setPartialWarning(
          failed.length > 0
            ? `Failed to refresh ${failed.map((f) => EXCHANGE_LABEL[f.exchange]).join(", ")}`
            : null,
        );
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load watchlist");
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!hydrated) return;
    let alive = true;

    const run = async (showSpinner = false) => {
      if (!alive) return;
      await loadWatchlist(watchKeys, showSpinner);
    };

    void run(rowsCountRef.current === 0);
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void run(false);
    }, 45_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [hydrated, watchKeys, loadWatchlist]);

  const removeWatch = (exchange: ExchangeId, symbol: string) => {
    setWatchKeys((prev) => {
      const next = new Set(prev);
      next.delete(toWatchKey(exchange, symbol));
      saveWatchlistToStorage(next);
      return next;
    });
  };

  const handleAddSymbol = (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeInputToExchangeSymbol(addExchange, addInput);
    if (!normalized) return;
    setWatchKeys((prev) => {
      const next = new Set(prev);
      next.add(toWatchKey(addExchange, normalized));
      saveWatchlistToStorage(next);
      return next;
    });
    setAddInput("");
  };

  const loadStarterPack = () => {
    const starters = ["BTC_USDT", "ETH_USDT", "SOL_USDT", "SUI_USDT", "PEPE_USDT", "DOGE_USDT", "XRP_USDT", "HYPE_USDT"];
    setWatchKeys((prev) => {
      const next = new Set(prev);
      for (const s of starters) next.add(toWatchKey("mexc", s));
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
    if (!selected) return null;
    const tv = toTradingViewSymbol(selected.exchange, selected.symbol);
    const studyParams = Array.from(chartStudies)
      .map((s) => (s === "MA36" || s === "MA60" ? "MASimple@tv-basicstudies" : s))
      .map((s) => `&studies=${encodeURIComponent(s)}`)
      .join("");
    return `https://s.tradingview.com/widgetembed/?symbol=${encodeURIComponent(`${tv.prefix}:${tv.symbol}`)}&interval=${chartInterval}&hidesidetoolbar=0&symboledit=1&saveimage=0&toolbarbg=090b10&theme=dark&style=${chartStyle}&locale=en${studyParams}`;
  }, [selected, chartInterval, chartStyle, chartStudies]);

  return (
    <div className="min-h-dvh w-full max-w-[100vw] overflow-x-clip bg-[#0a0a0a] text-[#e5e5e5]">
      <div className="mx-auto max-w-[1800px] px-2.5 py-2.5 sm:px-4">
        <header className="relative z-40 rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] px-3 py-2.5 md:sticky md:top-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[#242424] bg-[#141414]">
                <StarIcon filled className="h-3.5 w-3.5 text-[#f59e0b]" />
              </div>
              <div className="min-w-0">
                <h1 className="truncate text-[14px] font-bold tracking-tight text-[#e5e5e5]">
                  Multi-Exchange Watchlist
                </h1>
                <p className="text-[11px] text-[#737373] tabular-nums">
                  {rows.length} active perpetual contracts • Real-time MEXC / Bybit / Gate.io / Binance / Hyperliquid metrics
                </p>
              </div>
            </div>

            <nav className="scrollbar-none flex max-w-full items-center gap-0.5 overflow-x-auto rounded-md border border-[#1a1a1a] bg-[#0a0a0a] p-0.5 text-[11px]">
              <Link
                href="/screener/mexc"
                className="inline-flex h-[24px] shrink-0 items-center gap-1 rounded px-2 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
              >
                <ExchangeBadgeIcon exchange="mexc" />
                <span>MEXC Screener</span>
              </Link>
              <Link
                href="/screener/bybit"
                className="inline-flex h-[24px] shrink-0 items-center rounded px-2 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
              >
                Bybit
              </Link>
              <Link
                href="/screener/gate"
                className="inline-flex h-[24px] shrink-0 items-center rounded px-2 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
              >
                Gate.io
              </Link>
              <Link
                href="/screener/binance"
                className="inline-flex h-[24px] shrink-0 items-center rounded px-2 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
              >
                Binance
              </Link>
              <Link
                href="/screener/hyperliquid"
                className="inline-flex h-[24px] shrink-0 items-center rounded px-2 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
              >
                Hyperliquid
              </Link>
              <Link
                href="/screener/performers"
                className="inline-flex h-[24px] shrink-0 items-center rounded px-2 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
              >
                Performers
              </Link>
              <Link
                href="/screener/journal"
                className="inline-flex h-[24px] shrink-0 items-center rounded px-2 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
              >
                Journal
              </Link>
            </nav>
          </div>

          <form
            onSubmit={handleAddSymbol}
            className="mt-2 flex flex-wrap items-center gap-2 border-t border-[#1a1a1a] pt-2 text-xs"
          >
            <select
              id="watchlist-add-exchange"
              name="addExchange"
              aria-label="Select exchange for new watchlist symbol"
              value={addExchange}
              onChange={(e) => setAddExchange(e.target.value as ExchangeId)}
              className="h-8 rounded-md border border-[#242424] bg-[#141414] px-2.5 text-xs text-[#e5e5e5] outline-none transition-colors focus:border-[#383838]"
            >
              <option value="mexc">MEXC</option>
              <option value="bybit">Bybit</option>
              <option value="gate">Gate.io</option>
              <option value="binance">Binance</option>
              <option value="hyperliquid">Hyperliquid</option>
            </select>
            <input
              id="watchlist-add-symbol"
              name="addSymbol"
              aria-label="Add symbol to watchlist"
              value={addInput}
              onChange={(e) => setAddInput(e.target.value)}
              placeholder="Add symbol (e.g. BTC, SOL, PEPE)..."
              className="h-8 min-w-0 w-full rounded-md border border-[#242424] bg-[#141414] px-2.5 text-xs text-[#e5e5e5] outline-none transition-colors placeholder:text-[#737373] focus:border-[#383838] sm:w-56"
            />
            <button
              type="submit"
              className="h-8 rounded-md border border-[#383838] bg-[#171717] px-3 text-xs font-semibold text-[#e5e5e5] transition-colors hover:border-[#525252] hover:bg-[#242424]"
            >
              + Add to Watchlist
            </button>
            <button
              type="button"
              onClick={loadStarterPack}
              className="h-8 rounded-md border border-[#242424] bg-[#141414] px-3 text-xs font-medium text-[#a3a3a3] transition-colors hover:border-[#383838] hover:bg-[#171717] hover:text-[#e5e5e5]"
            >
              Load MEXC Core Pack
            </button>
          </form>
        </header>

        {partialWarning && !error && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#f59e0b]/30 bg-[#f59e0b]/10 px-3 py-2 text-xs text-[#f59e0b]">
            <span>{partialWarning}</span>
            <button
              type="button"
              onClick={() => void loadWatchlist(watchKeys, false)}
              className="inline-flex items-center gap-1 rounded border border-[#f59e0b]/40 bg-[#0a0a0a] px-2 py-0.5 text-[11px] font-semibold text-[#e5e5e5] hover:bg-[#141414]"
            >
              <RefreshIcon className="h-3 w-3" />
              <span>Retry</span>
            </button>
          </div>
        )}

        {!hydrated || loading ? (
          <div className="mt-3 overflow-hidden rounded-lg border border-[#1a1a1a] bg-[#0a0a0a]">
            <div className="border-b border-[#1a1a1a] bg-[#0f0f0f] px-3 py-2 text-[11px] font-semibold text-[#737373]">
              Loading watchlist...
            </div>
            <div className="divide-y divide-[#1a1a1a]">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="flex h-[37px] items-center justify-between gap-4 px-3">
                  <div className="flex items-center gap-2">
                    <div className="h-3.5 w-3.5 animate-pulse rounded bg-[#141414]" />
                    <div className="h-3.5 w-20 animate-pulse rounded bg-[#141414]" />
                    <div className="h-3 w-12 animate-pulse rounded bg-[#141414]" />
                  </div>
                  <div className="flex items-center gap-4">
                    <div className="h-3 w-14 animate-pulse rounded bg-[#141414]" />
                    <div className="h-3 w-12 animate-pulse rounded bg-[#141414]" />
                    <div className="hidden h-3 w-14 animate-pulse rounded bg-[#141414] sm:block" />
                    <div className="hidden h-3 w-20 animate-pulse rounded bg-[#141414] md:block" />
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
              onClick={() => void loadWatchlist(watchKeys, true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#ff6b81]/40 bg-[#0a0a0a] px-3 py-1 text-xs font-semibold text-[#e5e5e5] transition-colors hover:border-[#ff6b81] hover:bg-[#141414]"
            >
              <RefreshIcon className="h-3.5 w-3.5" />
              <span>Retry</span>
            </button>
          </div>
        ) : !rows.length ? (
          <div className="mt-3 flex flex-col items-center justify-center rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] px-4 py-12 text-center">
            <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-[#242424] bg-[#141414] text-[#f59e0b]">
              <StarIcon filled className="h-4 w-4" />
            </div>
            <p className="text-sm font-semibold text-[#e5e5e5]">Your watchlist is currently empty.</p>
            <p className="mt-1 max-w-md text-xs text-[#737373]">
              Star any contract in the MEXC Screener or click below to populate core perpetuals.
            </p>
            <button
              type="button"
              onClick={loadStarterPack}
              className="mt-4 inline-flex items-center gap-1.5 rounded-md border border-[#383838] bg-[#141414] px-4 py-2 text-xs font-semibold text-[#e5e5e5] transition-colors hover:border-[#525252] hover:bg-[#171717]"
            >
              <StarIcon filled className="h-3.5 w-3.5 text-[#f59e0b]" />
              <span>+ Populate MEXC Core Watchlist (BTC, ETH, SOL, SUI, PEPE, DOGE, XRP, HYPE)</span>
            </button>
          </div>
        ) : (
          <>
            {selected && (
              <div className="mt-3 overflow-hidden rounded-lg border border-[#1a1a1a] bg-[#0f0f0f]">
                <div className="border-b border-[#1a1a1a] bg-[#0f0f0f] px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ExchangeBadgeIcon exchange={selected.exchange} size="sm" />
                      <span className="text-xs font-bold text-[#e5e5e5]">
                        {toDisplaySymbol(selected.exchange, selected.symbol)} ({EXCHANGE_LABEL[selected.exchange]})
                      </span>
                      {selectedRow && (
                        <span className="text-xs font-semibold text-[#e5e5e5] tabular-nums">
                          {renderFormattedPrice(selectedRow.price, selectedRow.priceScale)}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <a
                        href={toExchangeTradeUrl(selected.exchange, selected.symbol)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border border-[#3ee0a1]/40 bg-[#3ee0a1]/10 px-2.5 py-1 text-[11px] font-semibold text-[#3ee0a1] transition-colors hover:bg-[#3ee0a1]/20"
                      >
                        <span>Trade {EXCHANGE_LABEL[selected.exchange]}</span>
                        <ExternalLinkIcon className="h-3 w-3" />
                      </a>
                      <a
                        href={toTradingViewChartUrl(selected.exchange, selected.symbol)}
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
                        onClick={() => setSelected(null)}
                        className="inline-flex items-center gap-1 rounded-md border border-[#ff6b81]/40 bg-[#ff6b81]/10 px-2.5 py-1 text-[11px] font-semibold text-[#ff6b81] transition-colors hover:bg-[#ff6b81]/20"
                      >
                        <CloseIcon className="h-3 w-3" />
                        <span>Close</span>
                      </button>
                    </div>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#1a1a1a] pt-2">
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

                <div className="h-[440px] w-full bg-[#0a0a0a] sm:h-[480px]">
                  {chartEngine === "pro" ? (
                    <PerpChart
                      exchange={selected.exchange}
                      symbol={selected.symbol}
                      displaySymbol={toDisplaySymbol(selected.exchange, selected.symbol)}
                      interval={chartInterval}
                      chartStyle={chartStyle}
                      livePrice={selectedRow?.price ?? null}
                      priceScale={selectedRow?.priceScale}
                      studies={chartStudies}
                      onToggleStudy={toggleStudy}
                    />
                  ) : chartSrc ? (
                    <iframe
                      key={`${selected.exchange}:${selected.symbol}:${chartInterval}:${chartStyle}:${Array.from(chartStudies).join(",")}`}
                      title={`TradingView ${selected.symbol}`}
                      src={chartSrc}
                      className="h-full w-full border-0"
                      allow="clipboard-write; fullscreen"
                    />
                  ) : null}
                </div>
              </div>
            )}

            <div className="mt-3 overflow-hidden rounded-lg border border-[#1a1a1a] bg-[#0a0a0a]">
              <div className="terminal-scrollbar overflow-auto">
                <table className="min-w-full text-[12px] tabular-nums">
                  <thead className="sticky top-0 z-30 bg-[#0f0f0f]">
                    <tr className="border-b border-[#1a1a1a] text-[10.5px] text-[#737373]">
                      {COLUMNS.map((col) => {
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
                      <th className="whitespace-nowrap px-3 py-2 text-right font-semibold uppercase tracking-wide">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedRows.map((row) => {
                      const isSel = selected?.exchange === row.exchange && selected?.symbol === row.symbol;
                      const dispSym = toDisplaySymbol(row.exchange, row.symbol);
                      const fundingNeutral = isNeutralFunding(row.funding);
                      return (
                        <tr
                          key={`${row.exchange}-${row.symbol}`}
                          onClick={() =>
                            setSelected((prev) =>
                              prev?.exchange === row.exchange && prev?.symbol === row.symbol
                                ? null
                                : { exchange: row.exchange, symbol: row.symbol },
                            )
                          }
                          className={`h-[37px] cursor-pointer border-b border-[#1a1a1a] transition-colors ${
                            isSel ? "bg-[#141414]" : "bg-[#0a0a0a] hover:bg-[#121212]"
                          }`}
                        >
                          <td
                            className={`border-l-2 px-3 font-semibold text-[#e5e5e5] ${
                              isSel ? "border-l-[#e5e5e5]" : "border-l-[#f59e0b]"
                            }`}
                          >
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                aria-label={`Remove ${dispSym} from watchlist`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  removeWatch(row.exchange, row.symbol);
                                }}
                                className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[#f59e0b] transition-colors hover:bg-[#171717] hover:text-[#ff6b81]"
                                title="Click to unstar / remove from Watchlist"
                              >
                                <StarIcon filled className="h-3.5 w-3.5" />
                              </button>
                              <span className="whitespace-nowrap">{dispSym}</span>
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-3 text-xs text-[#a3a3a3]">
                            <span className="inline-flex items-center gap-1.5">
                              <ExchangeBadgeIcon exchange={row.exchange} size="sm" />
                              <span>{EXCHANGE_LABEL[row.exchange]}</span>
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-3 text-right text-[#e5e5e5]">
                            {renderFormattedPrice(row.price, row.priceScale)}
                          </td>
                          <td className={`whitespace-nowrap px-3 text-right ${pctClass(row.changePct["5m"])}`}>
                            {formatPercent(row.changePct["5m"])}
                          </td>
                          <td className={`whitespace-nowrap px-3 text-right ${pctClass(row.changePct["15m"])}`}>
                            {formatPercent(row.changePct["15m"])}
                          </td>
                          <td className={`whitespace-nowrap px-3 text-right ${pctClass(row.changePct["1h"])}`}>
                            {formatPercent(row.changePct["1h"])}
                          </td>
                          <td className={`whitespace-nowrap px-3 text-right font-semibold ${pctClass(row.changePct["1d"])}`}>
                            {formatPercent(row.changePct["1d"])}
                          </td>
                          <td className="whitespace-nowrap px-3 text-right text-[#a3a3a3]">
                            {row.oiUsd !== null ? `$${formatNumber(row.oiUsd)}` : "—"}
                          </td>
                          <td className={`whitespace-nowrap px-3 text-right ${pctClass(row.oiChangePct["1h"])}`}>
                            {formatPercent(row.oiChangePct["1h"])}
                          </td>
                          <td
                            className={`whitespace-nowrap px-3 text-right ${
                              row.rvol !== null && row.rvol >= 2 ? "font-semibold text-[#f59e0b]" : "text-[#a3a3a3]"
                            }`}
                          >
                            {row.rvol !== null ? `${row.rvol.toFixed(2)}x` : "—"}
                          </td>
                          <td
                            className={`whitespace-nowrap px-3 text-right ${
                              fundingNeutral ? "text-[#737373]" : pctClass(row.funding)
                            }`}
                          >
                            {formatFunding(row.funding)}
                          </td>
                          <td className="whitespace-nowrap px-3 text-right text-[#a3a3a3]">
                            {row.volume["1d"] !== null ? `$${formatNumber(row.volume["1d"])}` : "—"}
                          </td>
                          <td className="whitespace-nowrap px-3 text-right">
                            <div className="flex items-center justify-end gap-1">
                              <a
                                href={toExchangeTradeUrl(row.exchange, row.symbol)}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center gap-1 rounded border border-[#3ee0a1]/35 bg-[#3ee0a1]/10 px-2 py-0.5 text-[11px] font-medium text-[#3ee0a1] transition-colors hover:bg-[#3ee0a1]/20"
                              >
                                <span>Trade</span>
                                <ExternalLinkIcon className="h-3 w-3" />
                              </a>
                              <a
                                href={toTradingViewChartUrl(row.exchange, row.symbol)}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center gap-1 rounded border border-[#242424] bg-[#141414] px-2 py-0.5 text-[11px] text-[#a3a3a3] transition-colors hover:border-[#383838] hover:text-[#e5e5e5]"
                              >
                                <span>TV</span>
                                <ExternalLinkIcon className="h-3 w-3" />
                              </a>
                              <Link
                                href={exchangeSpaghettiPath(row.exchange, "price")}
                                onClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center rounded border border-[#242424] bg-[#141414] px-2 py-0.5 text-[11px] text-[#a3a3a3] transition-colors hover:border-[#383838] hover:text-[#e5e5e5]"
                              >
                                Spaghetti
                              </Link>
                              <button
                                type="button"
                                aria-label={`Remove ${dispSym} from watchlist`}
                                title={`Remove ${dispSym} from watchlist`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  removeWatch(row.exchange, row.symbol);
                                }}
                                className="inline-flex items-center justify-center rounded border border-[#ff6b81]/35 bg-[#ff6b81]/10 p-1 text-[#ff6b81] transition-colors hover:bg-[#ff6b81]/20"
                              >
                                <TrashIcon className="h-3 w-3" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
