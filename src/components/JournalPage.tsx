"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  LEAK_LABELS,
  type HoldTimeAnalysis,
  type JournalAiInsights,
  type JournalPayload,
  type JournalRangeKey,
  type LeakBucket,
  type LeakFlag,
  type PeriodComparison,
  type SymbolStats,
  type TradeChartPayload,
  type TradeRecord,
} from "@/lib/journal";
import { formatPriceDisplay } from "@/lib/screener";
import { ExchangeBadgeIcon } from "@/components/OrionModals";
import {
  BoltIcon,
  ChartIcon,
  ExternalLinkIcon,
  MonitorIcon,
  RefreshIcon,
  SearchIcon,
  SparklesIcon,
  StarIcon,
} from "@/components/TerminalIcons";

const RANGE_OPTIONS: { key: JournalRangeKey; label: string }[] = [
  { key: "24h", label: "24h" },
  { key: "7d", label: "7d" },
  { key: "30d", label: "30d" },
  { key: "60d", label: "60d" },
  { key: "90d", label: "90d" },
  { key: "1y", label: "1y" },
  { key: "all", label: "All" },
];

const SIDE_OPTIONS = ["all", "long", "short"] as const;
const OUTCOME_OPTIONS = ["all", "wins", "losses"] as const;

type ExtendedJournalPayload = JournalPayload & {
  symbolStats?: SymbolStats[];
  holdTimeAnalysis?: HoldTimeAnalysis;
  periodComparison?: PeriodComparison | null;
};

function money(n: number): string {
  if (!Number.isFinite(n) || Math.abs(n) < 0.005) return "0.00 USDT";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(2)} USDT`;
}

function pnlColor(v: number): string {
  if (!Number.isFinite(v) || Math.abs(v) < 0.005) return "text-[#a3a3a3]";
  return v > 0 ? "text-[#3ee0a1]" : "text-[#ff6b81]";
}

function pnlBarBg(v: number): string {
  if (!Number.isFinite(v) || Math.abs(v) < 0.005) return "bg-[#525252]";
  return v > 0 ? "bg-[#3ee0a1]/70" : "bg-[#ff6b81]/70";
}

function dt(ts: number): string {
  return new Date(ts).toLocaleString();
}

function sideColor(side: TradeRecord["side"]): string {
  if (side === "long") return "text-[#3ee0a1]";
  if (side === "short") return "text-[#ff6b81]";
  return "text-[#a3a3a3]";
}

function parseSymbolForTv(symbol: string): string {
  return symbol.replace("_USDT", "USDT");
}

function minMax(values: number[]): { min: number; max: number } {
  if (!values.length) return { min: 0, max: 1 };
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (min === max) return { min: min - 1, max: max + 1 };
  return { min, max };
}

const DRILLDOWN_W = 950;
const DRILLDOWN_H = 320;
const DRILLDOWN_PAD_X = 68;
const DRILLDOWN_PAD_Y = 24;

function chartPolyline(points: TradeChartPayload["points"], w: number, h: number): string {
  const { min, max } = minMax(points.map((p) => p.close));
  const xRange = w - DRILLDOWN_PAD_X - 24;
  const yRange = h - DRILLDOWN_PAD_Y * 2;
  const range = max - min || 1;
  return points
    .map((p, i) => {
      const x = DRILLDOWN_PAD_X + (i / Math.max(1, points.length - 1)) * xRange;
      const y = DRILLDOWN_PAD_Y + (1 - (p.close - min) / range) * yRange;
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
}

function markerY(price: number, min: number, max: number, h: number): number {
  const yRange = h - DRILLDOWN_PAD_Y * 2;
  const range = max - min || 1;
  return DRILLDOWN_PAD_Y + (1 - (price - min) / range) * yRange;
}

function markerX(timestamp: number, start: number, end: number, w: number): number {
  const xRange = w - DRILLDOWN_PAD_X - 24;
  const range = Math.max(1, end - start);
  const ratio = Math.min(1, Math.max(0, (timestamp - start) / range));
  return DRILLDOWN_PAD_X + ratio * xRange;
}

function leakDisplay(flags: LeakFlag[]): string {
  if (!flags.length) return "Clean / no leak rule triggered";
  return flags.map((f) => LEAK_LABELS[f]).join(", ");
}

function exportToCsv(trades: TradeRecord[], filename: string) {
  const headers = ["Close Time", "Symbol", "Side", "Hold (min)", "Entry Price", "Exit Price", "Fee", "PnL", "Leak Flags"];
  const rows = trades.map((t) => [
    new Date(t.closeTime).toISOString(),
    t.symbol,
    t.side,
    t.holdMinutes.toFixed(2),
    t.entryPrice?.toString() ?? "",
    t.exitPrice?.toString() ?? "",
    t.fee.toFixed(2),
    t.realizedPnl.toFixed(2),
    t.leakFlags.join(";"),
  ]);
  const csv = [headers.join(","), ...rows.map((r) => r.map((c) => `"${c}"`).join(","))].join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// Statistical helpers mirroring src/lib/server/journalAi.ts for genuine client-side AI insights
function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function erfApprox(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const abs = Math.abs(x);
  const p = 0.3275911;
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const t = 1 / (1 + p * abs);
  const y = 1 - (((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-abs * abs));
  return sign * y;
}

function normalCdf(z: number): number {
  return 0.5 * (1 + erfApprox(z / Math.sqrt(2)));
}

function corrAndPvalue(x: number[], y: number[]): { r: number; p: number } {
  const n = Math.min(x.length, y.length);
  if (n < 5) return { r: 0, p: 1 };

  const mx = x.reduce((a, b) => a + b, 0) / n;
  const my = y.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  if (!dx2 || !dy2) return { r: 0, p: 1 };
  const r = num / Math.sqrt(dx2 * dy2);
  const z = Math.abs(r) * Math.sqrt(Math.max(1, n - 3));
  const p = Math.max(0.0001, 2 * (1 - normalCdf(z)));
  return { r, p };
}

function computeClientAiInsights(payload: ExtendedJournalPayload): JournalAiInsights {
  const flaggedLeaks = payload.overview.leakBuckets
    .filter((b) => b.tradeCount > 0)
    .sort((a, b) => a.grossPnl - b.grossPnl);
  const sortedLeaks = [...payload.overview.leakBuckets].sort((a, b) => a.grossPnl - b.grossPnl);
  const worstLeak = flaggedLeaks[0] ?? sortedLeaks[0];

  const tradesByTime = [...payload.trades].sort((a, b) => a.closeTime - b.closeTime);
  type StreakType = "win" | "loss" | "none";
  let streakLength = 0;
  let streakType: StreakType = "none";
  for (const t of tradesByTime) {
    if (t.realizedPnl > 0) {
      if (streakType === "win") streakLength += 1;
      else {
        streakType = "win";
        streakLength = 1;
      }
    } else if (t.realizedPnl < 0) {
      if (streakType === "loss") streakLength += 1;
      else {
        streakType = "loss";
        streakLength = 1;
      }
    } else {
      streakLength = 0;
      streakType = "none";
    }
  }

  const totalHold = tradesByTime.reduce((a, t) => a + t.holdMinutes, 0);
  const avgHoldTime = tradesByTime.length ? totalHold / tradesByTime.length : 0;

  const halfIdx = Math.floor(tradesByTime.length / 2);
  const firstHalf = tradesByTime.slice(0, halfIdx);
  const secondHalf = tradesByTime.slice(halfIdx);
  const firstPnL = firstHalf.reduce((a, t) => a + t.realizedPnl, 0);
  const secondPnL = secondHalf.reduce((a, t) => a + t.realizedPnl, 0);
  const trendPercent = firstPnL ? ((secondPnL - firstPnL) / Math.abs(firstPnL)) * 100 : 0;
  const trendDirection: "improving" | "degrading" | "stable" =
    trendPercent > 10 ? "improving" : trendPercent < -10 ? "degrading" : "stable";

  const byDay = new Map<string, { losses: number; entries: number }>();
  for (const t of payload.trades) {
    const day = new Date(t.closeTime).toISOString().slice(0, 10);
    const row = byDay.get(day) ?? { losses: 0, entries: 0 };
    row.entries += 1;
    if (t.realizedPnl < 0) row.losses += 1;
    byDay.set(day, row);
  }

  const losses: number[] = [];
  const entries: number[] = [];
  for (const row of byDay.values()) {
    losses.push(row.losses);
    entries.push(row.entries);
  }
  const { r, p } = corrAndPvalue(losses, entries);
  const tradesAnalyzed = payload.overview.tradeCount;
  const significant = p < 0.05 && tradesAnalyzed >= 5;
  const confidence: JournalAiInsights["confidence"] =
    tradesAnalyzed >= 30 && significant ? "high" : tradesAnalyzed >= 5 ? "medium" : "low";

  const hasActiveLeak = Boolean(worstLeak && worstLeak.tradeCount > 0);
  const leakLabel = worstLeak?.label ?? "Behavioral leak";
  const topLeakTitle = !tradesAnalyzed
    ? "No Trade Data"
    : hasActiveLeak
      ? `${leakLabel} Spike`
      : "Disciplined Execution";

  const statement = !tradesAnalyzed
    ? "No closed trades in current session."
    : hasActiveLeak && worstLeak
      ? `Observed ${worstLeak.tradeCount} ${leakLabel.toLowerCase()} trade${worstLeak.tradeCount === 1 ? "" : "s"} totaling ${money(worstLeak.grossPnl)} (${payload.overview.winRate.toFixed(1)}% win rate across ${tradesAnalyzed} trades).`
      : `No behavioral leak flags triggered across ${tradesAnalyzed} trades (${payload.overview.winRate.toFixed(1)}% win rate, net ${money(payload.overview.netPnl)}).`;

  const streakText =
    streakType === "none" ? "0x flat" : `${streakLength}x ${streakType}`;
  const roundedTrend = round3(trendPercent);
  const holdThreshold = Math.max(15, Math.round(avgHoldTime * 0.5));

  return {
    title: topLeakTitle,
    confidence,
    whatWeFound: {
      statement,
      pValueText: p < 0.001 ? "<0.001" : p.toFixed(3),
      significant,
      effectSizeText: round3(r).toFixed(3),
    },
    whyItMatters: `Current streak: ${streakText}. Trend: ${trendDirection} (${roundedTrend > 0 ? "+" : ""}${roundedTrend}%). Avg hold: ${avgHoldTime.toFixed(1)}m.`,
    psychology: {
      biasName: hasActiveLeak ? "Action Bias + Streak Blindness" : "Process Adherence",
      explanation:
        streakType === "loss"
          ? `Active ${streakLength}-trade loss streak increases loss-aversion risk and impulsive re-entries.`
          : streakType === "win"
            ? `Active ${streakLength}-trade win streak can mask position-sizing drift after wins.`
            : "Neutral streak state; maintain fixed risk and cooldown rules.",
      reference: "Kahneman (2011), behavioral economics",
    },
    whatToDo: {
      primaryAction: {
        title:
          streakType === "loss" || hasActiveLeak
            ? "Reset: 45min cooldown"
            : `Hold: ${holdThreshold}m minimum`,
        description:
          streakType === "loss" || hasActiveLeak
            ? `Filter ${leakLabel.toLowerCase()} trades and enforce a 45min cooldown after any red trade.`
            : `Maintain at least ${holdThreshold}m setup maturation before closing positions.`,
        cta: hasActiveLeak ? `Inspect ${leakLabel}` : "Inspect Trades",
      },
      secondaryAction: {
        title: trendDirection === "degrading" ? "Reduce size 50%" : "Review Losing Trades",
        description:
          trendDirection === "degrading"
            ? "Second-half expectancy is degrading. Cut size by 50% and review recent losses."
            : "Audit losing executions to keep session drawdown below -2R.",
        cta: "Filter Losses",
      },
    },
    basis: {
      tradesAnalyzed,
      minimumRequired: 30,
    },
  };
}

function evaluateTradesClientSide(rawTrades: TradeRecord[], rangeKey: JournalRangeKey, labelNote: string): ExtendedJournalPayload {
  const chronological = [...rawTrades].sort((a, b) => a.closeTime - b.closeTime);

  const dayCounts = new Map<string, number>();
  const dayPnl = new Map<string, number>();
  for (const t of chronological) {
    const day = new Date(t.closeTime).toISOString().slice(0, 10);
    dayCounts.set(day, (dayCounts.get(day) ?? 0) + 1);
    dayPnl.set(day, (dayPnl.get(day) ?? 0) + t.realizedPnl);
  }

  let lossStreak = 0;
  let consecutiveLossStopTriggers = 0;
  for (let i = 0; i < chronological.length; i += 1) {
    const t = chronological[i];
    const prev = i > 0 ? chronological[i - 1] : null;
    const flags = new Set<LeakFlag>(t.leakFlags);

    if (prev && prev.realizedPnl < 0) {
      const sincePrevLossMin = Math.max(0, (t.openTime - prev.closeTime) / 60_000);
      if (sincePrevLossMin <= 45) flags.add("POST_LOSS_CHASE");
    }

    if (lossStreak >= 2 && t.realizedPnl < 0) {
      flags.add("REVENGE_STREAK");
    }

    let hourCount = 0;
    for (let j = i; j >= 0; j -= 1) {
      if (t.openTime - chronological[j].openTime <= 3_600_000) hourCount += 1;
      else break;
    }
    if (hourCount > 3 && t.realizedPnl < 0) flags.add("OVERTRADING_CLUSTER");

    const dayKey = new Date(t.closeTime).toISOString().slice(0, 10);
    if ((dayCounts.get(dayKey) ?? 0) > 8 && (dayPnl.get(dayKey) ?? 0) < 0 && t.realizedPnl < 0) {
      flags.add("HIGH_FREQUENCY_SESSION");
    }

    if (t.holdMinutes <= 5 && t.realizedPnl < 0) flags.add("NO_SETUP_PROXY");

    t.leakFlags = Array.from(flags);

    if (t.realizedPnl < 0) {
      lossStreak += 1;
      if (lossStreak === 2) consecutiveLossStopTriggers += 1;
    } else if (t.realizedPnl > 0) {
      lossStreak = 0;
    }
  }

  let dailyLossStopTriggers = 0;
  for (const [day, count] of dayCounts.entries()) {
    if (count > 8 && (dayPnl.get(day) ?? 0) < 0) dailyLossStopTriggers += 1;
  }

  const wins = chronological.filter((t) => t.realizedPnl > 0);
  const losses = chronological.filter((t) => t.realizedPnl < 0);
  const netPnl = chronological.reduce((acc, t) => acc + t.realizedPnl, 0);
  const grossWin = wins.reduce((acc, t) => acc + t.realizedPnl, 0);
  const grossLoss = Math.abs(losses.reduce((acc, t) => acc + t.realizedPnl, 0));
  const avgWin = wins.length ? grossWin / wins.length : 0;
  const avgLoss = losses.length ? -grossLoss / losses.length : 0;
  const winRate = chronological.length ? (wins.length / chronological.length) * 100 : 0;
  const wr = winRate / 100;
  const expectancy = wr * avgWin + (1 - wr) * avgLoss;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99 : 0;

  const leakKeys: LeakFlag[] = [
    "POST_LOSS_CHASE",
    "OVERTRADING_CLUSTER",
    "HIGH_FREQUENCY_SESSION",
    "REVENGE_STREAK",
    "NO_SETUP_PROXY",
  ];

  const leakBuckets: LeakBucket[] = leakKeys.map((key) => {
    const matching = chronological.filter((t) => t.leakFlags.includes(key));
    const grossPnl = matching.reduce((acc, t) => acc + t.realizedPnl, 0);
    return {
      key,
      label: LEAK_LABELS[key],
      tradeCount: matching.length,
      grossPnl,
    };
  });

  const tradesWithoutLeaksPnl = chronological
    .filter((t) => t.leakFlags.length === 0)
    .reduce((acc, t) => acc + t.realizedPnl, 0);

  const bySymbol = new Map<string, TradeRecord[]>();
  for (const t of chronological) {
    const arr = bySymbol.get(t.symbol) ?? [];
    arr.push(t);
    bySymbol.set(t.symbol, arr);
  }

  const symbolStats: SymbolStats[] = Array.from(bySymbol.entries())
    .map(([symbol, list]) => {
      const sw = list.filter((t) => t.realizedPnl > 0);
      const sl = list.filter((t) => t.realizedPnl < 0);
      return {
        symbol,
        tradeCount: list.length,
        winCount: sw.length,
        lossCount: sl.length,
        winRate: list.length ? (sw.length / list.length) * 100 : 0,
        netPnl: list.reduce((a, b) => a + b.realizedPnl, 0),
        avgHoldMinutes: list.length ? list.reduce((a, b) => a + b.holdMinutes, 0) / list.length : 0,
        totalFees: list.reduce((a, b) => a + b.fee, 0),
      };
    })
    .sort((a, b) => b.netPnl - a.netPnl);

  const avgWinHold = wins.length ? wins.reduce((a, b) => a + b.holdMinutes, 0) / wins.length : 0;
  const avgLossHold = losses.length ? losses.reduce((a, b) => a + b.holdMinutes, 0) / losses.length : 0;
  const holdDifference = avgLossHold - avgWinHold;

  return {
    overview: {
      asOf: Date.now(),
      timezone: "UTC",
      baseCurrency: "USDT",
      rangeKey,
      tradeCount: chronological.length,
      winRate,
      netPnl,
      avgWin,
      avgLoss,
      expectancy,
      profitFactor,
      consecutiveLossStopTriggers,
      dailyLossStopTriggers,
      tradesWithoutLeaksPnl,
      leakBuckets,
      warnings: [labelNote],
    },
    trades: [...chronological].sort((a, b) => b.closeTime - a.closeTime),
    symbolStats,
    holdTimeAnalysis: {
      avgWinHold,
      avgLossHold,
      holdDifference,
      implication:
        holdDifference > 20
          ? "Holding losers significantly longer than winners — classic disposition effect."
          : "Balanced hold durations across wins and losses.",
    },
    periodComparison: null,
  };
}

function generateSampleTrades(): TradeRecord[] {
  const now = Date.now();
  const min = 60_000;
  const hr = 3_600_000;
  const raw: TradeRecord[] = [
    {
      id: "demo-1",
      symbol: "SOL_USDT",
      side: "long",
      openTime: now - 36 * hr,
      closeTime: now - 35.2 * hr,
      holdMinutes: 48,
      quantity: 120,
      entryPrice: 142.4,
      exitPrice: 146.1,
      realizedPnl: 184.5,
      fee: 3.2,
      leakFlags: [],
    },
    {
      id: "demo-2",
      symbol: "BTC_USDT",
      side: "short",
      openTime: now - 28 * hr,
      closeTime: now - 27.5 * hr,
      holdMinutes: 30,
      quantity: 0.8,
      entryPrice: 84200,
      exitPrice: 84650,
      realizedPnl: -92.4,
      fee: 4.1,
      leakFlags: [],
    },
    {
      id: "demo-3",
      symbol: "BTC_USDT",
      side: "long",
      openTime: now - 27.5 * hr + 12 * min,
      closeTime: now - 27 * hr,
      holdMinutes: 18,
      quantity: 1.2,
      entryPrice: 84700,
      exitPrice: 84120,
      realizedPnl: -148.0,
      fee: 5.8,
      leakFlags: [],
    },
    {
      id: "demo-4",
      symbol: "PEPE_USDT",
      side: "long",
      openTime: now - 27 * hr + 8 * min,
      closeTime: now - 23.5 * hr,
      holdMinutes: 202,
      quantity: 50000,
      entryPrice: 0.00000422,
      exitPrice: 0.00000398,
      realizedPnl: -215.6,
      fee: 6.4,
      leakFlags: [],
    },
    {
      id: "demo-5",
      symbol: "SUI_USDT",
      side: "long",
      openTime: now - 16 * hr,
      closeTime: now - 14.8 * hr,
      holdMinutes: 72,
      quantity: 1500,
      entryPrice: 2.18,
      exitPrice: 2.31,
      realizedPnl: 265.0,
      fee: 3.8,
      leakFlags: [],
    },
    {
      id: "demo-6",
      symbol: "ETH_USDT",
      side: "long",
      openTime: now - 10 * hr,
      closeTime: now - 9.2 * hr,
      holdMinutes: 48,
      quantity: 6,
      entryPrice: 1920,
      exitPrice: 1954,
      realizedPnl: 198.2,
      fee: 3.5,
      leakFlags: [],
    },
    {
      id: "demo-7",
      symbol: "DOGE_USDT",
      side: "short",
      openTime: now - 6 * hr,
      closeTime: now - 5.93 * hr,
      holdMinutes: 4,
      quantity: 20000,
      entryPrice: 0.1642,
      exitPrice: 0.1648,
      realizedPnl: -34.2,
      fee: 6.8,
      leakFlags: [],
    },
    {
      id: "demo-8",
      symbol: "HYPE_USDT",
      side: "long",
      openTime: now - 3 * hr,
      closeTime: now - 2.1 * hr,
      holdMinutes: 54,
      quantity: 200,
      entryPrice: 14.8,
      exitPrice: 15.65,
      realizedPnl: 166.4,
      fee: 2.9,
      leakFlags: [],
    },
  ];
  return raw;
}

export default function JournalPage() {
  const [mounted, setMounted] = useState(false);
  const [data, setData] = useState<ExtendedJournalPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeLeak, setActiveLeak] = useState<LeakFlag | "all">("all");
  const [activeRange, setActiveRange] = useState<JournalRangeKey>(() => {
    if (typeof window !== "undefined") {
      return (localStorage.getItem("journalRange") as JournalRangeKey) || "all";
    }
    return "all";
  });
  const [activeSymbol, setActiveSymbol] = useState("");
  const [activeSide, setActiveSide] = useState<(typeof SIDE_OPTIONS)[number]>("all");
  const [activeOutcome, setActiveOutcome] = useState<(typeof OUTCOME_OPTIONS)[number]>("all");
  const [ai, setAi] = useState<JournalAiInsights | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [selectedTrade, setSelectedTrade] = useState<TradeRecord | null>(null);
  const [chart, setChart] = useState<TradeChartPayload | null>(null);
  const [chartLoading, setChartLoading] = useState(false);
  const [chartError, setChartError] = useState<string | null>(null);
  const [showTvEmbed, setShowTvEmbed] = useState(false);
  const [isCustomMode, setIsCustomMode] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const tradesSectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  const fetchJournal = useCallback(async (range: JournalRangeKey) => {
    setLoading(true);
    try {
      const url = new URL("/api/journal", window.location.origin);
      url.searchParams.set("range", range);
      const res = await fetch(url.toString(), { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = (await res.json()) as ExtendedJournalPayload;
      setData(payload);
      setIsCustomMode(false);
      setError(null);
      localStorage.setItem("journalRange", range);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load journal");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isCustomMode) return;
    void fetchJournal(activeRange);
    const timer = setInterval(() => {
      if (!isCustomMode) void fetchJournal(activeRange);
    }, 60_000);
    return () => {
      clearInterval(timer);
    };
  }, [fetchJournal, activeRange, isCustomMode]);

  useEffect(() => {
    setSelectedTrade(null);
    setChart(null);
  }, [activeRange, activeSymbol, activeSide, activeOutcome]);

  const liveRangeKey = !isCustomMode ? (data?.overview.rangeKey ?? null) : null;

  useEffect(() => {
    if (!liveRangeKey) return;
    let alive = true;
    const loadAi = async () => {
      try {
        setAiLoading(true);
        const url = new URL("/api/journal/ai", window.location.origin);
        url.searchParams.set("range", activeRange);
        const res = await fetch(url.toString(), { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const payload = (await res.json()) as JournalAiInsights;
        if (!alive) return;
        setAi(payload);
      } catch {
        if (!alive) return;
        setAi(null);
      } finally {
        if (alive) setAiLoading(false);
      }
    };
    void loadAi();
    return () => {
      alive = false;
    };
  }, [liveRangeKey, activeRange]);

  useEffect(() => {
    if (!selectedTrade) {
      setChart(null);
      setChartError(null);
      return;
    }
    let alive = true;
    const loadChart = async () => {
      try {
        setChartLoading(true);
        setChartError(null);
        const url = new URL("/api/journal/trade-chart", window.location.origin);
        url.searchParams.set("symbol", selectedTrade.symbol);
        url.searchParams.set("openTime", String(selectedTrade.openTime));
        url.searchParams.set("closeTime", String(selectedTrade.closeTime));
        if (selectedTrade.entryPrice !== null) url.searchParams.set("entryPrice", String(selectedTrade.entryPrice));
        if (selectedTrade.exitPrice !== null) url.searchParams.set("exitPrice", String(selectedTrade.exitPrice));
        const res = await fetch(url.toString(), { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const payload = (await res.json()) as TradeChartPayload;
        if (!alive) return;
        setChart(payload);
      } catch (e) {
        if (!alive) return;
        setChartError(e instanceof Error ? e.message : "Failed to load chart");
        setChart(null);
      } finally {
        if (alive) setChartLoading(false);
      }
    };
    void loadChart();
    return () => {
      alive = false;
    };
  }, [selectedTrade]);

  const handleLoadDemo = () => {
    const sample = generateSampleTrades();
    const evaluated = evaluateTradesClientSide(
      sample,
      activeRange,
      "Demo Session Active: Displaying simulated MEXC trades with leak detection & live kline drilldown.",
    );
    setIsCustomMode(true);
    setData(evaluated);
    setAi(computeClientAiInsights(evaluated));
    setAiLoading(false);
    setError(null);
    setSelectedTrade(evaluated.trades[0] ?? null);
  };

  const handleImportCsv = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || "");
      const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length < 2) {
        setError("Invalid CSV: expected a header row and at least one trade row with 5+ columns.");
        return;
      }

      const parseFinite = (raw: string | undefined): number | null => {
        if (raw === undefined) return null;
        const trimmed = raw.trim();
        if (!trimmed) return null;
        const num = Number(trimmed);
        return Number.isFinite(num) ? num : null;
      };

      const headerCols = lines[0].split(",").map((c) => c.replace(/^"|"$/g, "").trim().toLowerCase());
      const findColIdx = (pattern: RegExp) => headerCols.findIndex((h, idx) => idx >= 4 && pattern.test(h));
      const pnlIdx = findColIdx(/pnl|profit|realized|\bnet\b/i);
      const entryIdxRaw = findColIdx(/entry/i);
      const exitIdxRaw = findColIdx(/exit/i);
      const feeIdxRaw = findColIdx(/\bfee/i);

      const entryIdx = entryIdxRaw !== -1 && entryIdxRaw !== pnlIdx ? entryIdxRaw : -1;
      const exitIdx = exitIdxRaw !== -1 && exitIdxRaw !== pnlIdx && exitIdxRaw !== entryIdx ? exitIdxRaw : -1;
      const feeIdx =
        feeIdxRaw !== -1 && feeIdxRaw !== pnlIdx && feeIdxRaw !== entryIdx && feeIdxRaw !== exitIdx ? feeIdxRaw : -1;

      const imported: TradeRecord[] = [];
      for (let i = 1; i < lines.length; i += 1) {
        const cols = lines[i].split(",").map((c) => c.replace(/^"|"$/g, "").trim());
        if (cols.length < 5) continue;
        const parsedClose = Date.parse(cols[0]);
        const closeTime = Number.isFinite(parsedClose) ? parsedClose : Date.now() - i * 3_600_000;
        const rawSym = (cols[1] || "BTC_USDT").toUpperCase();
        const symbol = rawSym.includes("_") ? rawSym : rawSym.replace(/USDT$/, "_USDT");
        const sideRaw = (cols[2] || "long").toLowerCase();
        const side: TradeRecord["side"] = sideRaw.includes("short") ? "short" : "long";
        const parsedHold = parseFinite(cols[3]);
        const holdMinutes = parsedHold !== null && parsedHold > 0 ? Math.max(1, parsedHold) : 15;
        const openTime = closeTime - holdMinutes * 60_000;

        let entryPrice: number | null = null;
        let exitPrice: number | null = null;
        let fee = 0;
        let realizedPnl = 0;

        if (cols.length >= 8) {
          entryPrice = parseFinite(cols[4]);
          exitPrice = parseFinite(cols[5]);
          fee = Math.abs(parseFinite(cols[6]) ?? 0);
          realizedPnl = parseFinite(cols[7]) ?? 0;
        } else {
          entryPrice = entryIdx !== -1 && entryIdx < cols.length ? parseFinite(cols[entryIdx]) : null;
          exitPrice = exitIdx !== -1 && exitIdx < cols.length ? parseFinite(cols[exitIdx]) : null;
          fee = feeIdx !== -1 && feeIdx < cols.length ? Math.abs(parseFinite(cols[feeIdx]) ?? 0) : 0;
          if (pnlIdx !== -1 && pnlIdx < cols.length) {
            realizedPnl = parseFinite(cols[pnlIdx]) ?? 0;
          } else if (entryIdx === -1) {
            realizedPnl = parseFinite(cols[4]) ?? 0;
          } else {
            realizedPnl = 0;
          }
        }

        imported.push({
          id: `csv-${i}-${closeTime}`,
          symbol,
          side,
          openTime,
          closeTime,
          holdMinutes,
          quantity: 1,
          entryPrice: entryPrice !== null && Number.isFinite(entryPrice) ? entryPrice : null,
          exitPrice: exitPrice !== null && Number.isFinite(exitPrice) ? exitPrice : null,
          realizedPnl: Number.isFinite(realizedPnl) ? realizedPnl : 0,
          fee: Number.isFinite(fee) ? fee : 0,
          leakFlags: [],
        });
      }
      if (!imported.length) {
        setError("Invalid CSV: expected a header row and at least one trade row with 5+ columns.");
        return;
      }
      const evaluated = evaluateTradesClientSide(
        imported,
        activeRange,
        `Imported ${imported.length} trades from CSV (${file.name}).`,
      );
      setIsCustomMode(true);
      setData(evaluated);
      setAi(computeClientAiInsights(evaluated));
      setAiLoading(false);
      setError(null);
      setSelectedTrade(evaluated.trades[0] ?? null);
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const filteredTrades = useMemo(() => {
    if (!data) return [];
    let trades = data.trades;
    if (activeLeak !== "all") {
      trades = trades.filter((t) => t.leakFlags.includes(activeLeak));
    }
    if (activeSymbol) {
      trades = trades.filter((t) => t.symbol.toUpperCase().includes(activeSymbol));
    }
    if (activeSide !== "all") {
      trades = trades.filter((t) => t.side === activeSide);
    }
    if (activeOutcome === "wins") {
      trades = trades.filter((t) => t.realizedPnl > 0);
    } else if (activeOutcome === "losses") {
      trades = trades.filter((t) => t.realizedPnl < 0);
    }
    return trades;
  }, [data, activeLeak, activeSymbol, activeSide, activeOutcome]);

  const leakCost = useMemo(() => {
    if (!data) return 0;
    return data.trades
      .filter((t) => t.leakFlags.length)
      .reduce((acc, t) => acc + t.realizedPnl, 0);
  }, [data]);

  const sortedLeakBuckets = useMemo(() => {
    if (!data) return [];
    return [...data.overview.leakBuckets].sort((a, b) => a.grossPnl - b.grossPnl);
  }, [data]);

  const chartMeta = useMemo(() => {
    if (!chart?.points?.length) return null;
    const close = chart.points.map((p) => p.close);
    const mm = minMax(close);
    return {
      polyline: chartPolyline(chart.points, DRILLDOWN_W, DRILLDOWN_H),
      min: mm.min,
      max: mm.max,
      mid: (mm.min + mm.max) / 2,
    };
  }, [chart]);

  const resetTradeFilters = () => {
    setActiveLeak("all");
    setActiveSymbol("");
    setActiveSide("all");
    setActiveOutcome("all");
  };

  const confidenceClass =
    ai?.confidence === "high"
      ? "border-[#3ee0a1]/40 bg-[#3ee0a1]/10 text-[#3ee0a1]"
      : ai?.confidence === "low"
        ? "border-[#ff6b81]/40 bg-[#ff6b81]/10 text-[#ff6b81]"
        : "border-[#f59e0b]/40 bg-[#f59e0b]/10 text-[#f59e0b]";

  return (
    <div className="min-h-dvh w-full max-w-[100vw] overflow-x-clip bg-[#0a0a0a] text-[#e5e5e5]">
      <div className="mx-auto max-w-[1800px] px-2.5 py-2.5 sm:px-4">
        <header className="relative z-40 rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] px-3 py-2.5 md:sticky md:top-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[#242424] bg-[#141414]">
                <ExchangeBadgeIcon exchange="mexc" size="sm" />
              </div>
              <div className="min-w-0">
                <h1 className="truncate text-[14px] font-bold tracking-tight text-[#e5e5e5]">
                  MEXC Execution Journal &amp; Leak Detector
                </h1>
                <p className="text-[11px] text-[#737373]">
                  Private MEXC API sync + CSV import • Automated behavioral leak classification
                </p>
              </div>
            </div>

            <nav className="scrollbar-none flex max-w-full flex-wrap items-center gap-1.5 text-[11px]">
              <input
                ref={fileInputRef}
                id="journal-csv-import"
                name="csvImport"
                aria-label="Import CSV trade history"
                type="file"
                accept=".csv"
                onChange={handleImportCsv}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-[26px] items-center rounded-md border border-[#383838] bg-[#141414] px-2.5 font-semibold text-[#e5e5e5] transition-colors hover:border-[#525252] hover:bg-[#171717]"
              >
                Import CSV
              </button>
              <button
                type="button"
                onClick={handleLoadDemo}
                className="inline-flex h-[26px] items-center rounded-md border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-2.5 font-semibold text-[#f59e0b] transition-colors hover:bg-[#f59e0b]/20"
              >
                Load Demo Session
              </button>
              {isCustomMode && (
                <button
                  type="button"
                  onClick={() => {
                    setIsCustomMode(false);
                    setAi(null);
                    void fetchJournal(activeRange);
                  }}
                  className="inline-flex h-[26px] items-center gap-1 rounded-md border border-[#242424] bg-[#141414] px-2.5 font-medium text-[#a3a3a3] transition-colors hover:border-[#383838] hover:bg-[#171717] hover:text-[#e5e5e5]"
                >
                  <RefreshIcon className="h-3 w-3" />
                  <span>Sync Live API</span>
                </button>
              )}

              <div className="flex items-center gap-0.5 rounded-md border border-[#1a1a1a] bg-[#0a0a0a] p-0.5">
                <Link
                  href="/screener/mexc"
                  className="inline-flex h-[22px] shrink-0 items-center rounded px-2 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
                >
                  MEXC Screener
                </Link>
                <Link
                  href="/screener/performers"
                  className="inline-flex h-[22px] shrink-0 items-center rounded px-2 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
                >
                  Performers
                </Link>
                <Link
                  href="/screener/watchlist"
                  className="inline-flex h-[22px] shrink-0 items-center gap-1 rounded px-2 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
                >
                  <StarIcon filled className="h-3 w-3 text-[#f59e0b]" />
                  <span>Watchlist</span>
                </Link>
                <Link
                  href="/screener/mexc/spaghetti/price"
                  className="inline-flex h-[22px] shrink-0 items-center rounded px-2 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
                >
                  Spaghetti
                </Link>
              </div>
            </nav>
          </div>
        </header>

        {loading && !data ? (
          <div className="mt-3 space-y-3">
            <div className="h-10 animate-pulse rounded-lg border border-[#1a1a1a] bg-[#0f0f0f]" />
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-20 animate-pulse rounded-lg border border-[#1a1a1a] bg-[#0f0f0f]" />
              ))}
            </div>
            <div className="h-56 animate-pulse rounded-lg border border-[#1a1a1a] bg-[#0f0f0f]" />
            <div className="h-64 animate-pulse rounded-lg border border-[#1a1a1a] bg-[#0f0f0f]" />
          </div>
        ) : error ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#ff6b81]/30 bg-[#ff6b81]/10 px-4 py-3 text-sm text-[#ff6b81]">
            <span>Failed to load: {error}</span>
            <button
              type="button"
              onClick={() => void fetchJournal(activeRange)}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#ff6b81]/40 bg-[#0a0a0a] px-3 py-1 text-xs font-semibold text-[#e5e5e5] transition-colors hover:border-[#ff6b81] hover:bg-[#141414]"
            >
              <RefreshIcon className="h-3.5 w-3.5" />
              <span>Retry</span>
            </button>
          </div>
        ) : !data ? (
          <div className="mt-3 rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] p-4 text-sm text-[#737373]">No data</div>
        ) : (
          <>
            {!!data.overview.warnings.length && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#f59e0b]/30 bg-[#f59e0b]/10 px-3 py-2.5 text-xs text-[#f59e0b]">
                <div className="space-y-1">
                  {data.overview.warnings.map((w) => (
                    <div key={w}>{w}</div>
                  ))}
                </div>
                {!data.trades.length && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleLoadDemo}
                      className="rounded-md border border-[#f59e0b]/40 bg-[#141414] px-3 py-1.5 font-semibold text-[#f59e0b] transition-colors hover:bg-[#171717]"
                    >
                      Preview with Demo Trades
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="rounded-md border border-[#383838] bg-[#141414] px-3 py-1.5 font-semibold text-[#e5e5e5] transition-colors hover:bg-[#171717]"
                    >
                      Import CSV History
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] p-2">
              <div className="flex flex-wrap gap-0.5 rounded-md border border-[#242424] bg-[#0a0a0a] p-0.5">
                {RANGE_OPTIONS.map((r) => {
                  const isActive = mounted && activeRange === r.key;
                  return (
                    <button
                      key={r.key}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setActiveRange(r.key)}
                      className={`rounded px-2 py-1 text-xs font-medium transition-colors ${
                        isActive
                          ? "border border-[#383838] bg-[#171717] text-[#e5e5e5]"
                          : "border border-transparent text-[#737373] hover:bg-[#141414] hover:text-[#e5e5e5]"
                      }`}
                    >
                      {r.label}
                    </button>
                  );
                })}
              </div>

              <div className="hidden h-4 w-px bg-[#242424] sm:block" />

              <div className="relative flex items-center">
                <SearchIcon className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-[#737373]" />
                <input
                  id="journal-symbol-search"
                  name="symbolSearch"
                  aria-label="Search symbol in journal"
                  type="text"
                  placeholder="Symbol search..."
                  value={activeSymbol}
                  onChange={(e) => setActiveSymbol(e.target.value.toUpperCase())}
                  className="h-7 rounded-md border border-[#242424] bg-[#141414] pl-7 pr-2.5 text-xs text-[#e5e5e5] outline-none transition-colors placeholder:text-[#737373] focus:border-[#383838]"
                />
              </div>

              <div className="flex gap-0.5 rounded-md border border-[#242424] bg-[#0a0a0a] p-0.5">
                {SIDE_OPTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={activeSide === s}
                    onClick={() => setActiveSide(s)}
                    className={`rounded px-2 py-1 text-xs font-medium capitalize transition-colors ${
                      activeSide === s
                        ? "border border-[#383838] bg-[#171717] text-[#e5e5e5]"
                        : "border border-transparent text-[#737373] hover:bg-[#141414] hover:text-[#e5e5e5]"
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>

              <div className="flex gap-0.5 rounded-md border border-[#242424] bg-[#0a0a0a] p-0.5">
                {OUTCOME_OPTIONS.map((o) => (
                  <button
                    key={o}
                    type="button"
                    aria-pressed={activeOutcome === o}
                    onClick={() => setActiveOutcome(o)}
                    className={`rounded px-2 py-1 text-xs font-medium capitalize transition-colors ${
                      activeOutcome === o
                        ? "border border-[#383838] bg-[#171717] text-[#e5e5e5]"
                        : "border border-transparent text-[#737373] hover:bg-[#141414] hover:text-[#e5e5e5]"
                    }`}
                  >
                    {o}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
              <StatCard label="Net PnL" value={money(data.overview.netPnl)} accent={pnlColor(data.overview.netPnl)} />
              <StatCard label="Win Rate" value={`${data.overview.winRate.toFixed(1)}%`} />
              <StatCard label="Profit Factor" value={data.overview.profitFactor.toFixed(2)} />
              <StatCard label="Expectancy" value={money(data.overview.expectancy)} accent={pnlColor(data.overview.expectancy)} />
              <StatCard label="Leak PnL" value={money(leakCost)} accent={pnlColor(leakCost)} />
              <StatCard
                label="No Leak PnL"
                value={money(data.overview.tradesWithoutLeaksPnl)}
                accent={pnlColor(data.overview.tradesWithoutLeaksPnl)}
              />
            </div>

            <section className="mt-3 rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] p-3">
              <div className="mb-2 flex items-center justify-between">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#a3a3a3]">
                  <SparklesIcon className="h-3.5 w-3.5 text-[#f59e0b]" />
                  <span>AI Coach</span>
                </div>
                <div className="text-[11px] text-[#737373]">
                  {isCustomMode
                    ? "Session Diagnostics (Client Engine)"
                    : `Model: ${process.env.NEXT_PUBLIC_AI_MODEL_LABEL || "deepseek-chat"}`}
                </div>
              </div>
              {aiLoading ? (
                <div className="space-y-2 rounded-lg border border-[#242424] bg-[#141414] p-4">
                  <div className="h-5 w-48 animate-pulse rounded bg-[#1a1a1a]" />
                  <div className="grid gap-3 lg:grid-cols-2">
                    <div className="h-20 animate-pulse rounded bg-[#1a1a1a]" />
                    <div className="h-20 animate-pulse rounded bg-[#1a1a1a]" />
                  </div>
                </div>
              ) : ai ? (
                <div className="rounded-lg border border-[#242424] bg-[#0a0a0a] p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-lg font-semibold tracking-tight text-[#e5e5e5]">{ai.title}</div>
                    <div className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${confidenceClass}`}>
                      {ai.confidence === "high"
                        ? "High Confidence"
                        : ai.confidence === "low"
                          ? "Low Confidence"
                          : "Medium Confidence"}
                    </div>
                  </div>

                  <div className="grid gap-3 lg:grid-cols-2">
                    <div className="rounded-lg border border-[#1a1a1a] bg-[#141414] p-3">
                      <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#737373]">
                        What We Found
                      </div>
                      <div className="text-sm text-[#e5e5e5]">{ai.whatWeFound.statement}</div>
                      <div className="mt-2 text-xs text-[#a3a3a3] tabular-nums">
                        p-value: {ai.whatWeFound.pValueText} &nbsp;•&nbsp; Significant:{" "}
                        {ai.whatWeFound.significant ? "Yes" : "No"} &nbsp;•&nbsp; Effect size:{" "}
                        {ai.whatWeFound.effectSizeText}
                      </div>
                    </div>

                    <div className="rounded-lg border border-[#1a1a1a] bg-[#141414] p-3">
                      <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#737373]">
                        Why It Matters
                      </div>
                      <div className="text-sm text-[#e5e5e5] tabular-nums">{ai.whyItMatters}</div>
                    </div>
                  </div>

                  <div className="mt-3 rounded-lg border border-[#f59e0b]/25 bg-[#f59e0b]/5 p-3">
                    <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#f59e0b]">
                      The Psychology
                    </div>
                    <div className="text-sm font-semibold text-[#e5e5e5]">{ai.psychology.biasName}</div>
                    <div className="mt-1 text-xs text-[#a3a3a3]">{ai.psychology.explanation}</div>
                    <div className="mt-2 text-[11px] text-[#737373]">{ai.psychology.reference}</div>
                  </div>

                  <div className="mt-3 grid gap-3 lg:grid-cols-2">
                    <div className="rounded-lg border border-[#1a1a1a] bg-[#141414] p-3">
                      <div className="text-sm font-semibold text-[#e5e5e5]">{ai.whatToDo.primaryAction.title}</div>
                      <div className="mt-1 text-xs text-[#a3a3a3]">{ai.whatToDo.primaryAction.description}</div>
                      <button
                        type="button"
                        onClick={() => {
                          const worstLeak = sortedLeakBuckets.find((b) => b.tradeCount > 0) ?? sortedLeakBuckets[0];
                          if (worstLeak && worstLeak.tradeCount > 0) {
                            setActiveLeak(worstLeak.key);
                          }
                          tradesSectionRef.current?.scrollIntoView({ behavior: "smooth" });
                        }}
                        className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-[#f59e0b]/40 bg-[#f59e0b]/15 px-3 py-1.5 text-xs font-semibold text-[#f59e0b] transition-colors hover:bg-[#f59e0b]/25"
                      >
                        <BoltIcon className="h-3.5 w-3.5" />
                        <span>{ai.whatToDo.primaryAction.cta}</span>
                      </button>
                    </div>

                    <div className="rounded-lg border border-[#1a1a1a] bg-[#141414] p-3">
                      <div className="text-sm font-semibold text-[#e5e5e5]">{ai.whatToDo.secondaryAction.title}</div>
                      <div className="mt-1 text-xs text-[#a3a3a3]">{ai.whatToDo.secondaryAction.description}</div>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveOutcome("losses");
                          tradesSectionRef.current?.scrollIntoView({ behavior: "smooth" });
                        }}
                        className="mt-3 w-full rounded-md border border-[#383838] bg-[#171717] px-3 py-1.5 text-xs font-semibold text-[#e5e5e5] transition-colors hover:bg-[#242424]"
                      >
                        {ai.whatToDo.secondaryAction.cta}
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 border-t border-[#1a1a1a] pt-2 text-xs text-[#737373] tabular-nums">
                    Based on {ai.basis.tradesAnalyzed} trades (minimum required: {ai.basis.minimumRequired})
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-[#1a1a1a] bg-[#141414] p-3 text-xs text-[#737373]">
                  AI insights unavailable.
                </div>
              )}
            </section>

            <div className="mt-3 grid gap-3 xl:grid-cols-2">
              <section className="rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] p-3">
                <div className="mb-2 text-xs font-semibold text-[#a3a3a3]">
                  Leak Cost by Category (Click to Filter)
                </div>
                <div className="space-y-2">
                  {sortedLeakBuckets.map((bucket) => {
                    const width = Math.min(100, Math.abs(bucket.grossPnl) * 2);
                    const isSelectedLeak = activeLeak === bucket.key;
                    return (
                      <button
                        key={bucket.key}
                        type="button"
                        aria-pressed={isSelectedLeak}
                        onClick={() => setActiveLeak((prev) => (prev === bucket.key ? "all" : bucket.key))}
                        className={`block w-full rounded border px-2.5 py-2 text-left text-xs transition-colors ${
                          isSelectedLeak
                            ? "border-[#383838] bg-[#171717]"
                            : "border-[#1a1a1a] bg-[#141414] hover:border-[#242424] hover:bg-[#171717]"
                        }`}
                      >
                        <div className="mb-1 flex items-center justify-between">
                          <span className="font-medium text-[#e5e5e5]">{bucket.label}</span>
                          <span className={`font-semibold tabular-nums ${pnlColor(bucket.grossPnl)}`}>
                            {money(bucket.grossPnl)}
                          </span>
                        </div>
                        <div className="h-1.5 rounded bg-[#1a1a1a]">
                          <div
                            className={`h-1.5 rounded ${pnlBarBg(bucket.grossPnl)}`}
                            style={{ width: `${width}%` }}
                          />
                        </div>
                        <div className="mt-1 text-[11px] text-[#737373] tabular-nums">
                          {bucket.tradeCount} trades flagged
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] p-3">
                <div className="mb-2 text-xs font-semibold text-[#a3a3a3]">Kill-Switch Simulation</div>
                <div className="space-y-2 text-sm">
                  <div className="rounded border border-[#1a1a1a] bg-[#141414] px-3 py-2">
                    <div className="text-xs text-[#737373]">Consecutive-loss triggers</div>
                    <div className="text-lg font-semibold text-[#e5e5e5] tabular-nums">
                      {data.overview.consecutiveLossStopTriggers}
                    </div>
                  </div>
                  <div className="rounded border border-[#1a1a1a] bg-[#141414] px-3 py-2">
                    <div className="text-xs text-[#737373]">High-frequency losing days</div>
                    <div className="text-lg font-semibold text-[#e5e5e5] tabular-nums">
                      {data.overview.dailyLossStopTriggers}
                    </div>
                  </div>
                  <div className="text-xs text-[#737373]">
                    Defaults: 45m cooldown, &gt;3 trades/60m cluster, &gt;8 trades/day high-frequency.
                  </div>
                </div>
              </section>
            </div>

            <div className="mt-3 grid gap-3 xl:grid-cols-2">
              {data.symbolStats && (
                <section className="rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] p-3">
                  <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[#a3a3a3]">
                    <span>Symbol Performance (Top/Bottom)</span>
                    <button
                      type="button"
                      onClick={() => exportToCsv(data.trades, `trades_${data.overview.rangeKey}_${Date.now()}.csv`)}
                      className="rounded border border-[#242424] bg-[#141414] px-2.5 py-1 text-[11px] font-medium text-[#e5e5e5] transition-colors hover:border-[#383838] hover:bg-[#171717]"
                    >
                      Export CSV
                    </button>
                  </div>
                  <div className="terminal-scrollbar max-h-48 overflow-auto rounded border border-[#1a1a1a] bg-[#0a0a0a]">
                    <table className="min-w-full text-[11px] tabular-nums">
                      <thead className="sticky top-0 bg-[#0f0f0f]">
                        <tr className="border-b border-[#1a1a1a] text-[#737373]">
                          <th className="px-2.5 py-1.5 text-left font-semibold uppercase">Symbol</th>
                          <th className="px-2.5 py-1.5 text-right font-semibold uppercase">Trades</th>
                          <th className="px-2.5 py-1.5 text-right font-semibold uppercase">Win%</th>
                          <th className="px-2.5 py-1.5 text-right font-semibold uppercase">PnL</th>
                          <th className="px-2.5 py-1.5 text-right font-semibold uppercase">Avg Hold</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.symbolStats.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-3 py-6 text-center text-xs text-[#737373]">
                              No symbol statistics available for this session.
                            </td>
                          </tr>
                        ) : (
                          data.symbolStats.slice(0, 15).map((s) => (
                            <tr key={s.symbol} className="h-[34px] border-b border-[#1a1a1a] bg-[#0a0a0a] hover:bg-[#121212]">
                              <td className="px-2.5 font-semibold text-[#e5e5e5]">{s.symbol.replace("_USDT", "")}</td>
                              <td className="px-2.5 text-right text-[#a3a3a3]">{s.tradeCount}</td>
                              <td
                                className={`px-2.5 text-right ${
                                  s.winRate > 50
                                    ? "text-[#3ee0a1]"
                                    : s.winRate < 50
                                      ? "text-[#ff6b81]"
                                      : "text-[#a3a3a3]"
                                }`}
                              >
                                {s.winRate.toFixed(0)}%
                              </td>
                              <td className={`px-2.5 text-right font-semibold ${pnlColor(s.netPnl)}`}>
                                {money(s.netPnl)}
                              </td>
                              <td className="px-2.5 text-right text-[#a3a3a3]">{s.avgHoldMinutes.toFixed(0)}m</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {data.holdTimeAnalysis && (
                <section className="rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] p-3">
                  <div className="mb-2 text-xs font-semibold text-[#a3a3a3]">Hold Time Analysis</div>
                  <div className="space-y-2 tabular-nums">
                    <div className="flex justify-between rounded border border-[#1a1a1a] bg-[#141414] px-3 py-2 text-sm">
                      <span className="text-[#a3a3a3]">Avg win hold:</span>
                      <span className="font-semibold text-[#3ee0a1]">{data.holdTimeAnalysis.avgWinHold.toFixed(1)}m</span>
                    </div>
                    <div className="flex justify-between rounded border border-[#1a1a1a] bg-[#141414] px-3 py-2 text-sm">
                      <span className="text-[#a3a3a3]">Avg loss hold:</span>
                      <span className="font-semibold text-[#ff6b81]">{data.holdTimeAnalysis.avgLossHold.toFixed(1)}m</span>
                    </div>
                    <div className="rounded border border-[#242424] bg-[#141414] px-3 py-2 text-xs">
                      <span className="text-[#737373]">Insight: </span>
                      <span
                        className={
                          data.holdTimeAnalysis.holdDifference > 0
                            ? "text-[#f59e0b]"
                            : data.holdTimeAnalysis.holdDifference < 0
                              ? "text-[#ff6b81]"
                              : "text-[#a3a3a3]"
                        }
                      >
                        {data.holdTimeAnalysis.implication}
                      </span>
                    </div>
                  </div>
                </section>
              )}
            </div>

            {data.periodComparison && (
              <div className="mt-3 rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] p-3">
                <div className="mb-2 text-xs font-semibold text-[#a3a3a3]">Period Comparison (Current vs Prior)</div>
                <div className="grid gap-2 tabular-nums sm:grid-cols-3">
                  <div className="rounded border border-[#1a1a1a] bg-[#141414] px-3 py-2 text-center">
                    <div className="text-xs text-[#737373]">Current ({data.overview.rangeKey})</div>
                    <div className={`text-lg font-semibold ${pnlColor(data.periodComparison.currentPeriod.netPnl)}`}>
                      {data.periodComparison.currentPeriod.netPnl > 0 ? "+" : ""}
                      {data.periodComparison.currentPeriod.netPnl.toFixed(2)}
                    </div>
                    <div className="text-xs text-[#737373]">{data.periodComparison.currentPeriod.trades} trades</div>
                  </div>
                  <div className="rounded border border-[#1a1a1a] bg-[#141414] px-3 py-2 text-center">
                    <div className="text-xs text-[#737373]">Prior Period</div>
                    <div className={`text-lg font-semibold ${pnlColor(data.periodComparison.priorPeriod.netPnl)}`}>
                      {data.periodComparison.priorPeriod.netPnl > 0 ? "+" : ""}
                      {data.periodComparison.priorPeriod.netPnl.toFixed(2)}
                    </div>
                    <div className="text-xs text-[#737373]">{data.periodComparison.priorPeriod.trades} trades</div>
                  </div>
                  <div className="rounded border border-[#1a1a1a] bg-[#141414] px-3 py-2 text-center">
                    <div className="text-xs text-[#737373]">Trend</div>
                    <div
                      className={`text-lg font-semibold ${
                        data.periodComparison.trend === "improving"
                          ? "text-[#3ee0a1]"
                          : data.periodComparison.trend === "degrading"
                            ? "text-[#ff6b81]"
                            : "text-[#a3a3a3]"
                      }`}
                    >
                      {data.periodComparison.changePercent > 0 ? "+" : ""}
                      {data.periodComparison.changePercent}%
                    </div>
                    <div className="text-xs capitalize text-[#737373]">{data.periodComparison.trend}</div>
                  </div>
                </div>
              </div>
            )}

            <section ref={tradesSectionRef} className="mt-3 overflow-hidden rounded-lg border border-[#1a1a1a] bg-[#0f0f0f]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1a1a1a] px-3 py-2 text-xs">
                <span className="font-semibold text-[#e5e5e5] tabular-nums">
                  Recent Trades ({filteredTrades.length})
                </span>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    aria-pressed={activeLeak === "all"}
                    onClick={() => setActiveLeak("all")}
                    className={`rounded border px-2 py-1 text-[11px] font-medium transition-colors ${
                      activeLeak === "all"
                        ? "border-[#383838] bg-[#171717] text-[#e5e5e5]"
                        : "border-[#242424] bg-[#0a0a0a] text-[#737373] hover:text-[#e5e5e5]"
                    }`}
                  >
                    All
                  </button>
                  {(Object.keys(LEAK_LABELS) as LeakFlag[]).map((k) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={activeLeak === k}
                      onClick={() => setActiveLeak(k)}
                      className={`rounded border px-2 py-1 text-[11px] font-medium transition-colors ${
                        activeLeak === k
                          ? "border-[#383838] bg-[#171717] text-[#e5e5e5]"
                          : "border-[#242424] bg-[#0a0a0a] text-[#737373] hover:text-[#e5e5e5]"
                      }`}
                    >
                      {LEAK_LABELS[k]}
                    </button>
                  ))}
                </div>
              </div>
              <div className="terminal-scrollbar max-h-[420px] overflow-auto bg-[#0a0a0a]">
                <table className="min-w-full text-[12px] tabular-nums">
                  <thead className="sticky top-0 z-30 bg-[#0f0f0f]">
                    <tr className="border-b border-[#1a1a1a] text-[10.5px] text-[#737373]">
                      <th className="px-3 py-2 text-left font-semibold uppercase tracking-wide">Close Time</th>
                      <th className="px-3 py-2 text-left font-semibold uppercase tracking-wide">Symbol</th>
                      <th className="px-3 py-2 text-left font-semibold uppercase tracking-wide">Side</th>
                      <th className="px-3 py-2 text-right font-semibold uppercase tracking-wide">Hold</th>
                      <th className="px-3 py-2 text-right font-semibold uppercase tracking-wide">Fee</th>
                      <th className="px-3 py-2 text-right font-semibold uppercase tracking-wide">PnL</th>
                      <th className="px-3 py-2 text-left font-semibold uppercase tracking-wide">Leak Flags</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTrades.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-10 text-center">
                          <p className="text-sm font-semibold text-[#e5e5e5]">No trades match the active filters</p>
                          <p className="mt-1 text-xs text-[#737373]">
                            {data.trades.length === 0
                              ? "Load Demo Session or import CSV trade history to populate the journal."
                              : "Adjust symbol search, side, outcome, or leak filter to view trades."}
                          </p>
                          {(activeLeak !== "all" || activeSymbol || activeSide !== "all" || activeOutcome !== "all") && (
                            <button
                              type="button"
                              onClick={resetTradeFilters}
                              className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-[#383838] bg-[#141414] px-3 py-1.5 text-xs font-semibold text-[#e5e5e5] transition-colors hover:bg-[#171717]"
                            >
                              <RefreshIcon className="h-3.5 w-3.5" />
                              <span>Reset filters</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    ) : (
                      filteredTrades.slice(0, 300).map((trade) => {
                        const isSel = selectedTrade?.id === trade.id;
                        return (
                          <tr
                            key={trade.id}
                            onClick={() => setSelectedTrade(trade)}
                            className={`h-[37px] cursor-pointer border-b border-[#1a1a1a] transition-colors ${
                              isSel ? "bg-[#141414]" : "bg-[#0a0a0a] hover:bg-[#121212]"
                            }`}
                          >
                            <td
                              className={`whitespace-nowrap border-l-2 px-3 text-[#a3a3a3] ${
                                isSel ? "border-l-[#e5e5e5]" : "border-l-transparent"
                              }`}
                            >
                              {dt(trade.closeTime)}
                            </td>
                            <td className="whitespace-nowrap px-3 font-semibold text-[#e5e5e5]">{trade.symbol}</td>
                            <td className={`whitespace-nowrap px-3 font-medium capitalize ${sideColor(trade.side)}`}>
                              {trade.side}
                            </td>
                            <td className="whitespace-nowrap px-3 text-right text-[#a3a3a3]">
                              {trade.holdMinutes.toFixed(1)}m
                            </td>
                            <td className="whitespace-nowrap px-3 text-right text-[#a3a3a3]">{money(trade.fee)}</td>
                            <td className={`whitespace-nowrap px-3 text-right font-semibold ${pnlColor(trade.realizedPnl)}`}>
                              {money(trade.realizedPnl)}
                            </td>
                            <td className="whitespace-nowrap px-3 text-[#a3a3a3]">{leakDisplay(trade.leakFlags)}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="mt-3 overflow-hidden rounded-lg border border-[#1a1a1a] bg-[#0f0f0f]">
              <div className="flex items-center gap-1.5 border-b border-[#1a1a1a] px-3 py-2 text-xs font-semibold text-[#a3a3a3]">
                <ChartIcon className="h-3.5 w-3.5 text-[#737373]" />
                <span>Trade Drilldown Chart</span>
              </div>
              {!selectedTrade ? (
                <div className="p-5 text-sm text-[#737373]">Click a trade row to load entry/exit chart context.</div>
              ) : chartLoading ? (
                <div className="p-3">
                  <div className="h-[320px] w-full animate-pulse rounded border border-[#1a1a1a] bg-[#0a0a0a]" />
                </div>
              ) : chartError ? (
                <div className="p-5 text-sm text-[#ff6b81]">Failed to load chart: {chartError}</div>
              ) : chart && chartMeta ? (
                <div className="p-3">
                  <div className="mb-2 grid gap-2 text-xs tabular-nums sm:grid-cols-4">
                    <div className="rounded border border-[#1a1a1a] bg-[#141414] px-2.5 py-1.5 text-[#e5e5e5]">
                      <span className="text-[#737373]">Symbol: </span>
                      <span className="font-semibold">{chart.symbol}</span>
                    </div>
                    <div className="rounded border border-[#1a1a1a] bg-[#141414] px-2.5 py-1.5 text-[#a3a3a3]">
                      <span className="text-[#737373]">Entry: </span>
                      {dt(chart.entry.timestamp)}
                    </div>
                    <div className="rounded border border-[#1a1a1a] bg-[#141414] px-2.5 py-1.5 text-[#a3a3a3]">
                      <span className="text-[#737373]">Exit: </span>
                      {dt(chart.exit.timestamp)}
                    </div>
                    <div className="rounded border border-[#1a1a1a] bg-[#141414] px-2.5 py-1.5 text-[#a3a3a3]">
                      <span className="text-[#737373]">Hold: </span>
                      {selectedTrade.holdMinutes.toFixed(1)}m
                    </div>
                  </div>

                  <div className="terminal-scrollbar w-full overflow-x-auto rounded border border-[#1a1a1a] bg-[#0a0a0a]">
                    <svg
                      viewBox={`0 0 ${DRILLDOWN_W} ${DRILLDOWN_H}`}
                      className="min-w-[860px] w-full"
                      role="img"
                      aria-label="Selected trade chart"
                    >
                      <rect x="0" y="0" width={DRILLDOWN_W} height={DRILLDOWN_H} fill="#0a0a0a" />

                      {[chartMeta.max, chartMeta.mid, chartMeta.min].map((val, idx) => {
                        const y = markerY(val, chartMeta.min, chartMeta.max, DRILLDOWN_H);
                        return (
                          <g key={idx}>
                            <line
                              x1={DRILLDOWN_PAD_X}
                              y1={y}
                              x2={DRILLDOWN_W - 24}
                              y2={y}
                              stroke="#1a1a1a"
                              strokeWidth="1"
                            />
                            <text
                              x={DRILLDOWN_PAD_X - 6}
                              y={y + 3.5}
                              textAnchor="end"
                              fill="#737373"
                              fontSize="10"
                              fontFamily="var(--font-mono), monospace"
                            >
                              {formatPriceDisplay(val)}
                            </text>
                          </g>
                        );
                      })}

                      <line
                        x1={DRILLDOWN_PAD_X}
                        y1={DRILLDOWN_PAD_Y}
                        x2={DRILLDOWN_PAD_X}
                        y2={DRILLDOWN_H - DRILLDOWN_PAD_Y}
                        stroke="#242424"
                        strokeWidth="1"
                      />
                      <line
                        x1={DRILLDOWN_PAD_X}
                        y1={DRILLDOWN_H - DRILLDOWN_PAD_Y}
                        x2={DRILLDOWN_W - 24}
                        y2={DRILLDOWN_H - DRILLDOWN_PAD_Y}
                        stroke="#242424"
                        strokeWidth="1"
                      />

                      <polyline points={chartMeta.polyline} fill="none" stroke="#e5e5e5" strokeWidth="1.6" opacity="0.9" />

                      {chart.entry.price !== null && (
                        <>
                          {(() => {
                            const ex = markerX(chart.entry.timestamp, chart.windowStart, chart.windowEnd, DRILLDOWN_W);
                            const ey = markerY(chart.entry.price, chartMeta.min, chartMeta.max, DRILLDOWN_H);
                            return (
                              <>
                                <line
                                  x1={ex}
                                  y1={DRILLDOWN_PAD_Y}
                                  x2={ex}
                                  y2={DRILLDOWN_H - DRILLDOWN_PAD_Y}
                                  stroke="#3ee0a1"
                                  strokeWidth="1"
                                  strokeDasharray="4 4"
                                />
                                <circle cx={ex} cy={ey} r="4" fill="#3ee0a1" />
                                <rect x={ex - 20} y={4} width="40" height="14" rx="3" fill="#141414" stroke="#3ee0a1" strokeWidth="0.75" />
                                <text
                                  x={ex}
                                  y={13.5}
                                  textAnchor="middle"
                                  fill="#3ee0a1"
                                  fontSize="8.5"
                                  fontWeight="700"
                                  fontFamily="var(--font-mono), monospace"
                                >
                                  ENTRY
                                </text>
                              </>
                            );
                          })()}
                        </>
                      )}

                      {chart.exit.price !== null && (
                        <>
                          {(() => {
                            const xx = markerX(chart.exit.timestamp, chart.windowStart, chart.windowEnd, DRILLDOWN_W);
                            const xy = markerY(chart.exit.price, chartMeta.min, chartMeta.max, DRILLDOWN_H);
                            return (
                              <>
                                <line
                                  x1={xx}
                                  y1={DRILLDOWN_PAD_Y}
                                  x2={xx}
                                  y2={DRILLDOWN_H - DRILLDOWN_PAD_Y}
                                  stroke="#ff6b81"
                                  strokeWidth="1"
                                  strokeDasharray="4 4"
                                />
                                <circle cx={xx} cy={xy} r="4" fill="#ff6b81" />
                                <rect
                                  x={xx - 18}
                                  y={DRILLDOWN_H - 18}
                                  width="36"
                                  height="14"
                                  rx="3"
                                  fill="#141414"
                                  stroke="#ff6b81"
                                  strokeWidth="0.75"
                                />
                                <text
                                  x={xx}
                                  y={DRILLDOWN_H - 8.5}
                                  textAnchor="middle"
                                  fill="#ff6b81"
                                  fontSize="8.5"
                                  fontWeight="700"
                                  fontFamily="var(--font-mono), monospace"
                                >
                                  EXIT
                                </text>
                              </>
                            );
                          })()}
                        </>
                      )}
                    </svg>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                    <a
                      href={`https://www.tradingview.com/chart/?symbol=MEXC:${parseSymbolForTv(selectedTrade.symbol)}.P`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded border border-[#242424] bg-[#141414] px-3 py-1 text-[#a3a3a3] transition-colors hover:border-[#383838] hover:text-[#e5e5e5]"
                    >
                      <span>Open TradingView</span>
                      <ExternalLinkIcon className="h-3 w-3" />
                    </a>
                    <div className="rounded border border-[#1a1a1a] bg-[#141414] px-3 py-1 tabular-nums">
                      <span className="text-[#737373]">PnL: </span>
                      <span className={`font-semibold ${pnlColor(selectedTrade.realizedPnl)}`}>
                        {money(selectedTrade.realizedPnl)}
                      </span>
                    </div>
                    <div className="rounded border border-[#1a1a1a] bg-[#141414] px-3 py-1 text-[#a3a3a3]">
                      <span className="text-[#737373]">Leak flags: </span>
                      {leakDisplay(selectedTrade.leakFlags)}
                    </div>
                    <button
                      type="button"
                      aria-pressed={showTvEmbed}
                      onClick={() => setShowTvEmbed((prev) => !prev)}
                      className={`inline-flex items-center gap-1 rounded border px-3 py-1 font-semibold transition-colors ${
                        showTvEmbed
                          ? "border-[#383838] bg-[#171717] text-[#e5e5e5]"
                          : "border-[#242424] bg-[#141414] text-[#a3a3a3] hover:border-[#383838] hover:text-[#e5e5e5]"
                      }`}
                    >
                      <MonitorIcon className="h-3 w-3" />
                      <span>{showTvEmbed ? "Hide TV" : "Show TV Dropdown"}</span>
                    </button>
                  </div>

                  {showTvEmbed && (
                    <div className="mt-3 overflow-hidden rounded border border-[#1a1a1a] bg-[#0a0a0a]">
                      <iframe
                        title="TradingView dropdown chart"
                        src={`https://s.tradingview.com/widgetembed/?symbol=${encodeURIComponent(`MEXC:${parseSymbolForTv(selectedTrade.symbol)}.P`)}&interval=15&hidesidetoolbar=1&symboledit=1&saveimage=0&toolbarbg=090b10&theme=dark&style=1&locale=en`}
                        className="h-[460px] w-full border-0"
                        allow="clipboard-write"
                      />
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-5 text-sm text-[#737373]">No chart data in selected window.</div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}

function StatCard({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div className="rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] p-3">
      <div className="text-xs text-[#737373]">{label}</div>
      <div className={`mt-0.5 text-lg font-semibold tabular-nums ${accent ?? "text-[#e5e5e5]"}`}>{value}</div>
    </div>
  );
}
