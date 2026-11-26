"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import { PerpChart } from "@/components/PerpChart";
import {
  EXCHANGE_LABEL,
  exchangePath,
  exchangeSpaghettiPath,
  normalizeInputToExchangeSymbol,
  toDisplaySymbol,
  toExchangeTradeUrl,
  toTradingViewChartUrl,
  toTradingViewSymbol,
  type ExchangeId,
} from "@/lib/exchange";
import {
  loadWatchlistFromStorage,
  saveWatchlistToStorage,
  toWatchKey,
} from "@/lib/watchlist";
import {
  BTC_CORR_TIMEFRAMES,
  TIMEFRAMES,
  formatFilterFieldLabel,
  formatFilterRuleSummary,
  formatFilterThreshold,
  formatFunding,
  formatFundingPerHour,
  formatNumber,
  formatPercent,
  formatPriceDisplay,
  formatSectorLabel,
  isNeutralFunding,
  parseFilterInput,
  type BtcCorrTimeframe,
  type CompareOp,
  type ScreenerResponse,
  type Timeframe,
} from "@/lib/screener";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  BanIcon,
  BellIcon,
  BoltIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  ColumnsIcon,
  CopyIcon,
  DockDownIcon,
  DockSideIcon,
  DockTopIcon,
  ExternalLinkIcon,
  FilterIcon,
  FlameIcon,
  GlobeIcon,
  MagnetIcon,
  MaximizeIcon,
  MonitorIcon,
  PencilIcon,
  PinIcon,
  RefreshIcon,
  SearchIcon,
  SparklesIcon,
  StarIcon,
  TagIcon,
  TargetIcon,
  VolumeOffIcon,
  VolumeUpIcon,
} from "@/components/TerminalIcons";
import {
  ExchangeBadgeIcon,
  OrionAlertsDrawer,
  OrionColumnVisibilityDrawer,
  OrionFilterModal,
  Sparkline24h,
  TokenAvatar,
  playAlertSound,
  renderGroupedFieldOptions,
  type AlertConditionRule,
  type TriggeredAlertEvent,
} from "@/components/OrionModals";

type GroupKey =
  | "changePct"
  | "changeUsd"
  | "volume"
  | "trades"
  | "volatility"
  | "oiChangePct"
  | "oiChangeUsd"
  | "cvd"
  | "volChangePct"
  | "volChangeUsd"
  | "btcCorr";

type CoreKey =
  | "symbol"
  | "price"
  | "oiUsd"
  | "fundingRate1h"
  | "funding"
  | "rvol"
  | "mcap"
  | "rangePos24h"
  | "basisPct"
  | "ticks5m"
  | "oiToMcapPct"
  | "volToOi"
  | "change7dPct"
  | "change30dPct";

type Row = ScreenerResponse["rows"][number];
type ScreenerPayload = ScreenerResponse & { warning?: string; cached?: boolean };

type MetricColumn =
  | { key: CoreKey; type: "core"; label: string; shortTip?: string; orionCore?: boolean }
  | { key: `${GroupKey}:${string}`; type: "metric"; label: string; group: GroupKey; timeframe: string };

type PresetId =
  | "highVolume"
  | "oiSpike"
  | "bigMovers"
  | "highFunding"
  | "pumpAlert"
  | "shortSqueeze"
  | "zeroFee"
  | "newHot";

type DockMode = "dropdown" | "right" | "top" | "hidden";
type ColumnPresetId = "orionDefault" | "scalper" | "orderflow" | "momentum" | "coreOnly" | "all";

type NumericField =
  | "price"
  | "oiUsd"
  | "fundingRate1h"
  | "funding"
  | "basisPct"
  | "rangePos24h"
  | "oiToMcapPct"
  | "volToOi"
  | "ticks5m"
  | "rvol"
  | "mcap"
  | "change7dPct"
  | "change30dPct"
  | `${GroupKey}:${string}`;

interface ManualFilter {
  id: string;
  field: NumericField;
  op: CompareOp;
  value: number;
  value2?: number;
}

interface SavedFilterPreset {
  id: string;
  name: string;
  filters: ManualFilter[];
}

interface LiveTickPatch {
  price: number;
  amount24?: number;
  change24hPct?: number;
  basisPct?: number | null;
  rangePos24h?: number | null;
  high24Price?: number;
  low24Price?: number;
  updatedAt: number;
}

const ROW_HEIGHT = 37;
const SETTINGS_STORAGE_KEY = "mexc-screener-workspace-v4";
const SAVED_PRESETS_STORAGE_KEY = "mexc-screener-saved-filter-presets-v1";
const ALERT_RULES_STORAGE_KEY = "mexc-screener-alert-rules-v1";

const CORE_COLUMNS: { key: CoreKey; type: "core"; label: string; shortTip?: string; orionCore?: boolean }[] = [
  { key: "symbol", type: "core", label: "Symbol", orionCore: true },
  { key: "price", type: "core", label: "Price", shortTip: "Current price in USD", orionCore: true },
  { key: "oiUsd", type: "core", label: "OI $", shortTip: "Total value of open positions in USD", orionCore: true },
  {
    key: "fundingRate1h",
    type: "core",
    label: "Funding/h",
    shortTip: "Funding rate normalized per hour (Orion standard)",
    orionCore: true,
  },
  {
    key: "rvol",
    type: "core",
    label: "RVOL",
    shortTip: "5m volume ÷ average 5m volume over the past 24h",
    orionCore: true,
  },
  { key: "mcap", type: "core", label: "MCAP", shortTip: "Market Capitalization in USD", orionCore: true },
  { key: "funding", type: "core", label: "Funding/period", shortTip: "Per-cycle perpetual funding rate" },
  { key: "rangePos24h", type: "core", label: "24h Range", shortTip: "Position within 24h Low–High" },
  { key: "basisPct", type: "core", label: "Basis %", shortTip: "Futures vs Spot Index premium/discount" },
  { key: "ticks5m", type: "core", label: "5m Ticks", shortTip: "Estimated/actual 5m trade count" },
  { key: "oiToMcapPct", type: "core", label: "OI/MCAP", shortTip: "Open Interest as % of Market Cap" },
  { key: "volToOi", type: "core", label: "Vol/OI", shortTip: "24h Volume to Open Interest turnover ratio" },
  { key: "change7dPct", type: "core", label: "7d %", shortTip: "7-day return (MEXC native)" },
  { key: "change30dPct", type: "core", label: "30d %", shortTip: "30-day return (MEXC native)" },
];

// Exact 11 groups and order from Orion Terminal Column Visibility (Screenshot 3)
const GROUPS: { key: GroupKey; label: string; menuLabel: string; timeframes: readonly string[] }[] = [
  { key: "changePct", label: "CHG %", menuLabel: "CHANGE %", timeframes: TIMEFRAMES },
  { key: "changeUsd", label: "CHG $", menuLabel: "CHANGE $", timeframes: TIMEFRAMES },
  { key: "volume", label: "VOL $", menuLabel: "VOLUME $", timeframes: TIMEFRAMES },
  { key: "trades", label: "TRADES", menuLabel: "TRADES", timeframes: TIMEFRAMES },
  { key: "volatility", label: "VLT", menuLabel: "VOLATILITY", timeframes: TIMEFRAMES },
  { key: "oiChangePct", label: "OI CHG %", menuLabel: "OI CHANGE %", timeframes: TIMEFRAMES },
  { key: "oiChangeUsd", label: "OI CHG $", menuLabel: "OI CHANGE $", timeframes: TIMEFRAMES },
  { key: "cvd", label: "VOL Δ", menuLabel: "VOLUME Δ", timeframes: TIMEFRAMES },
  { key: "volChangePct", label: "VOL CHG %", menuLabel: "VOL CHANGE %", timeframes: TIMEFRAMES },
  { key: "volChangeUsd", label: "VOL CHG $", menuLabel: "VOL CHANGE $", timeframes: TIMEFRAMES },
  { key: "btcCorr", label: "BTC CORR", menuLabel: "BTC CORR", timeframes: BTC_CORR_TIMEFRAMES },
];

const COLUMN_PRESETS: Record<Exclude<ColumnPresetId, "all">, string[]> = {
  orionDefault: [
    "symbol",
    "price",
    "oiUsd",
    "fundingRate1h",
    "rvol",
    "mcap",
    "changePct:5m",
    "changePct:15m",
    "changePct:1h",
    "changePct:4h",
    "changePct:8h",
    "changePct:1d",
    "volume:15m",
    "volume:1h",
    "volume:4h",
    "volume:8h",
    "volume:1d",
    "trades:15m",
    "volatility:15m",
    "oiChangePct:15m",
    "oiChangePct:1h",
    "oiChangePct:4h",
    "oiChangePct:8h",
    "oiChangePct:1d",
  ],
  scalper: [
    "symbol",
    "price",
    "rangePos24h",
    "oiUsd",
    "fundingRate1h",
    "rvol",
    "changePct:5m",
    "changePct:15m",
    "changePct:1h",
    "changePct:1d",
    "volume:5m",
    "volume:15m",
    "volume:1h",
    "volume:1d",
    "cvd:5m",
    "cvd:15m",
    "oiChangePct:5m",
    "oiChangePct:15m",
    "oiChangePct:1h",
    "volatility:5m",
    "volatility:15m",
    "trades:15m",
  ],
  orderflow: [
    "symbol",
    "price",
    "oiUsd",
    "oiToMcapPct",
    "volToOi",
    "fundingRate1h",
    "basisPct",
    "rvol",
    "oiChangePct:5m",
    "oiChangePct:15m",
    "oiChangePct:1h",
    "cvd:5m",
    "cvd:15m",
    "cvd:1h",
    "volChangePct:5m",
    "volChangePct:15m",
    "volChangePct:1h",
  ],
  momentum: [
    "symbol",
    "price",
    "rangePos24h",
    "rvol",
    "oiUsd",
    "mcap",
    "changePct:5m",
    "changePct:15m",
    "changePct:1h",
    "changePct:4h",
    "changePct:1d",
    "change7dPct",
    "change30dPct",
    "volume:1d",
  ],
  coreOnly: ["symbol", "price", "oiUsd", "fundingRate1h", "rvol", "mcap"],
};

const DEFAULT_VISIBLE = new Set<string>(COLUMN_PRESETS.orionDefault);

const DEFAULT_ALERT_RULES: AlertConditionRule[] = [
  {
    id: "default-5m-pump",
    name: "5m Fast Move (|CHG % 5m| > 2.2%)",
    field: "changePct:5m",
    fieldLabel: "CHG % (5m)",
    op: "abs_gt",
    value: 2.2,
    sound: "chime",
    cooldownMs: 300_000,
    enabled: true,
  },
  {
    id: "default-15m-oi",
    name: "15m OI Surge (OI CHG % 15m > 3.5%)",
    field: "oiChangePct:15m",
    fieldLabel: "OI CHG % (15m)",
    op: "gt",
    value: 3.5,
    sound: "bell",
    cooldownMs: 300_000,
    enabled: true,
  },
  {
    id: "default-rvol",
    name: "Unusual Volume Surge (RVOL > 3.5x)",
    field: "rvol",
    fieldLabel: "RVOL",
    op: "gt",
    value: 3.5,
    sound: "ding",
    cooldownMs: 600_000,
    enabled: true,
  },
];

const PRESET_DEFAULTS = {
  highVolume: 2, // Orion Terminal standard: RVOL > 2.0x
  oiSpike: 2.5,
  bigMovers: 3,
  highFunding: 0.03,
};

const FILTER_FIELD_OPTIONS: { value: NumericField; label: string; group: string }[] = [
  // Volume $ & Core Size Metrics
  { value: "volume:1d", label: "Volume $ (1d)", group: "Volume & Size ($)" },
  { value: "volume:1h", label: "Volume $ (1h)", group: "Volume & Size ($)" },
  { value: "volume:4h", label: "Volume $ (4h)", group: "Volume & Size ($)" },
  { value: "volume:8h", label: "Volume $ (8h)", group: "Volume & Size ($)" },
  { value: "volume:12h", label: "Volume $ (12h)", group: "Volume & Size ($)" },
  { value: "volume:15m", label: "Volume $ (15m)", group: "Volume & Size ($)" },
  { value: "volume:5m", label: "Volume $ (5m)", group: "Volume & Size ($)" },
  { value: "mcap", label: "MCAP $", group: "Volume & Size ($)" },
  { value: "oiUsd", label: "OI $", group: "Volume & Size ($)" },
  { value: "price", label: "Price $", group: "Volume & Size ($)" },
  { value: "rvol", label: "RVOL (5m vs 24h)", group: "Volume & Size ($)" },
  // Trades / Ticks
  { value: "trades:5m", label: "Trades (5m)", group: "Trades & Activity" },
  { value: "trades:15m", label: "Trades (15m)", group: "Trades & Activity" },
  { value: "trades:1h", label: "Trades (1h)", group: "Trades & Activity" },
  { value: "trades:4h", label: "Trades (4h)", group: "Trades & Activity" },
  { value: "trades:8h", label: "Trades (8h)", group: "Trades & Activity" },
  { value: "trades:12h", label: "Trades (12h)", group: "Trades & Activity" },
  { value: "trades:1d", label: "Trades (1d)", group: "Trades & Activity" },
  { value: "ticks5m", label: "5m Ticks", group: "Trades & Activity" },
  // Price Change %
  { value: "changePct:5m", label: "CHG % (5m)", group: "Price Change (%)" },
  { value: "changePct:15m", label: "CHG % (15m)", group: "Price Change (%)" },
  { value: "changePct:1h", label: "CHG % (1h)", group: "Price Change (%)" },
  { value: "changePct:4h", label: "CHG % (4h)", group: "Price Change (%)" },
  { value: "changePct:8h", label: "CHG % (8h)", group: "Price Change (%)" },
  { value: "changePct:12h", label: "CHG % (12h)", group: "Price Change (%)" },
  { value: "changePct:1d", label: "CHG % (1d)", group: "Price Change (%)" },
  { value: "change7dPct", label: "CHG % (7d)", group: "Price Change (%)" },
  { value: "change30dPct", label: "CHG % (30d)", group: "Price Change (%)" },
  // Price Change $
  { value: "changeUsd:5m", label: "CHG $ (5m)", group: "Price Change ($)" },
  { value: "changeUsd:15m", label: "CHG $ (15m)", group: "Price Change ($)" },
  { value: "changeUsd:1h", label: "CHG $ (1h)", group: "Price Change ($)" },
  { value: "changeUsd:4h", label: "CHG $ (4h)", group: "Price Change ($)" },
  { value: "changeUsd:8h", label: "CHG $ (8h)", group: "Price Change ($)" },
  { value: "changeUsd:12h", label: "CHG $ (12h)", group: "Price Change ($)" },
  { value: "changeUsd:1d", label: "CHG $ (1d)", group: "Price Change ($)" },
  // Open Interest Change
  { value: "oiChangePct:5m", label: "OI CHG % (5m)", group: "Open Interest Change (% & $)" },
  { value: "oiChangePct:15m", label: "OI CHG % (15m)", group: "Open Interest Change (% & $)" },
  { value: "oiChangePct:1h", label: "OI CHG % (1h)", group: "Open Interest Change (% & $)" },
  { value: "oiChangePct:4h", label: "OI CHG % (4h)", group: "Open Interest Change (% & $)" },
  { value: "oiChangePct:8h", label: "OI CHG % (8h)", group: "Open Interest Change (% & $)" },
  { value: "oiChangePct:12h", label: "OI CHG % (12h)", group: "Open Interest Change (% & $)" },
  { value: "oiChangePct:1d", label: "OI CHG % (1d)", group: "Open Interest Change (% & $)" },
  { value: "oiChangeUsd:5m", label: "OI CHG $ (5m)", group: "Open Interest Change (% & $)" },
  { value: "oiChangeUsd:15m", label: "OI CHG $ (15m)", group: "Open Interest Change (% & $)" },
  { value: "oiChangeUsd:1h", label: "OI CHG $ (1h)", group: "Open Interest Change (% & $)" },
  { value: "oiChangeUsd:4h", label: "OI CHG $ (4h)", group: "Open Interest Change (% & $)" },
  { value: "oiChangeUsd:8h", label: "OI CHG $ (8h)", group: "Open Interest Change (% & $)" },
  { value: "oiChangeUsd:12h", label: "OI CHG $ (12h)", group: "Open Interest Change (% & $)" },
  { value: "oiChangeUsd:1d", label: "OI CHG $ (1d)", group: "Open Interest Change (% & $)" },
  // VDelta / CVD $
  { value: "cvd:5m", label: "Volume Δ $ (5m)", group: "Volume Delta / CVD ($)" },
  { value: "cvd:15m", label: "Volume Δ $ (15m)", group: "Volume Delta / CVD ($)" },
  { value: "cvd:1h", label: "Volume Δ $ (1h)", group: "Volume Delta / CVD ($)" },
  { value: "cvd:4h", label: "Volume Δ $ (4h)", group: "Volume Delta / CVD ($)" },
  { value: "cvd:8h", label: "Volume Δ $ (8h)", group: "Volume Delta / CVD ($)" },
  { value: "cvd:12h", label: "Volume Δ $ (12h)", group: "Volume Delta / CVD ($)" },
  { value: "cvd:1d", label: "Volume Δ $ (1d)", group: "Volume Delta / CVD ($)" },
  // Volume Change % & $
  { value: "volChangePct:5m", label: "VOL CHG % (5m)", group: "Volume Change (% & $)" },
  { value: "volChangePct:15m", label: "VOL CHG % (15m)", group: "Volume Change (% & $)" },
  { value: "volChangePct:1h", label: "VOL CHG % (1h)", group: "Volume Change (% & $)" },
  { value: "volChangePct:4h", label: "VOL CHG % (4h)", group: "Volume Change (% & $)" },
  { value: "volChangePct:8h", label: "VOL CHG % (8h)", group: "Volume Change (% & $)" },
  { value: "volChangePct:12h", label: "VOL CHG % (12h)", group: "Volume Change (% & $)" },
  { value: "volChangePct:1d", label: "VOL CHG % (1d)", group: "Volume Change (% & $)" },
  { value: "volChangeUsd:5m", label: "VOL CHG $ (5m)", group: "Volume Change (% & $)" },
  { value: "volChangeUsd:15m", label: "VOL CHG $ (15m)", group: "Volume Change (% & $)" },
  { value: "volChangeUsd:1h", label: "VOL CHG $ (1h)", group: "Volume Change (% & $)" },
  { value: "volChangeUsd:4h", label: "VOL CHG $ (4h)", group: "Volume Change (% & $)" },
  { value: "volChangeUsd:8h", label: "VOL CHG $ (8h)", group: "Volume Change (% & $)" },
  { value: "volChangeUsd:12h", label: "VOL CHG $ (12h)", group: "Volume Change (% & $)" },
  { value: "volChangeUsd:1d", label: "VOL CHG $ (1d)", group: "Volume Change (% & $)" },
  // Volatility % (1m Return StdDev)
  { value: "volatility:5m", label: "Volatility (5m) / VLT %", group: "Volatility & BTC Correlation" },
  { value: "volatility:15m", label: "Volatility (15m) / VLT %", group: "Volatility & BTC Correlation" },
  { value: "volatility:1h", label: "Volatility (1h) / VLT %", group: "Volatility & BTC Correlation" },
  { value: "volatility:4h", label: "Volatility (4h) / VLT %", group: "Volatility & BTC Correlation" },
  { value: "volatility:8h", label: "Volatility (8h) / VLT %", group: "Volatility & BTC Correlation" },
  { value: "volatility:12h", label: "Volatility (12h) / VLT %", group: "Volatility & BTC Correlation" },
  { value: "volatility:1d", label: "Volatility (1d) / VLT %", group: "Volatility & BTC Correlation" },
  // BTC Correlation
  { value: "btcCorr:5m", label: "BTC CORR (5m)", group: "Volatility & BTC Correlation" },
  { value: "btcCorr:15m", label: "BTC CORR (15m)", group: "Volatility & BTC Correlation" },
  { value: "btcCorr:1h", label: "BTC CORR (1h)", group: "Volatility & BTC Correlation" },
  { value: "btcCorr:4h", label: "BTC CORR (4h)", group: "Volatility & BTC Correlation" },
  { value: "btcCorr:8h", label: "BTC CORR (8h)", group: "Volatility & BTC Correlation" },
  { value: "btcCorr:12h", label: "BTC CORR (12h)", group: "Volatility & BTC Correlation" },
  { value: "btcCorr:1d", label: "BTC CORR (1d)", group: "Volatility & BTC Correlation" },
  // Core Microstructure
  { value: "fundingRate1h", label: "Funding/h %", group: "Funding, Basis & Ratios" },
  { value: "funding", label: "Funding/period %", group: "Funding, Basis & Ratios" },
  { value: "basisPct", label: "Basis %", group: "Funding, Basis & Ratios" },
  { value: "rangePos24h", label: "24h Range %", group: "Funding, Basis & Ratios" },
  { value: "oiToMcapPct", label: "OI / MCAP %", group: "Funding, Basis & Ratios" },
  { value: "volToOi", label: "Vol / OI Ratio", group: "Funding, Basis & Ratios" },
];

const TV_INTERVALS = [
  { label: "1m", title: "1 Minute (1min)", value: "1" },
  { label: "5m", title: "5 Minutes (5min)", value: "5" },
  { label: "15m", title: "15 Minutes (15min)", value: "15" },
  { label: "1h", title: "1 Hour (1hr)", value: "60" },
  { label: "4h", title: "4 Hours (4hr)", value: "240" },
  { label: "1D", title: "1 Day (Day)", value: "D" },
] as const;

function buildAllMetricColumns(): MetricColumn[] {
  const out: MetricColumn[] = [];
  for (const group of GROUPS) {
    for (const tf of group.timeframes) {
      out.push({
        key: `${group.key}:${tf}`,
        type: "metric",
        label: `${group.label} (${tf.toUpperCase()})`,
        group: group.key,
        timeframe: tf,
      });
    }
  }
  return out;
}

const ALL_METRIC_COLUMNS = buildAllMetricColumns();

function getMetricValue(row: Row, group: GroupKey, timeframe: string): number | null {
  if (group === "btcCorr") return row.btcCorr[timeframe as BtcCorrTimeframe] ?? null;
  return row[group][timeframe as Timeframe] ?? null;
}

function colorForSigned(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "text-[#737373]";
  if (v > 0) return "text-[#3ee0a1]";
  if (v < 0) return "text-[#ff6b81]";
  return "text-[#737373]";
}

function renderMetricValue(group: GroupKey, value: number | null): string {
  if (value === null || Number.isNaN(value)) return "—";
  switch (group) {
    case "changePct":
    case "oiChangePct":
    case "volChangePct":
      return formatPercent(value);
    case "changeUsd":
    case "oiChangeUsd":
    case "volChangeUsd":
    case "cvd": {
      const sign = value > 0 ? "+" : "";
      return `${sign}$${formatNumber(value)}`;
    }
    case "volume":
      return `$${formatNumber(value)}`;
    case "trades":
      return formatNumber(value, 2).replace(/\.00$/, "");
    case "volatility":
      return value < 0.1 && value > 0 ? `${value.toFixed(3)}%` : `${value.toFixed(2)}%`;
    case "btcCorr":
      return value.toFixed(2);
    default:
      return "—";
  }
}

function readField(row: Row, field: NumericField): number | null {
  if (field.includes(":")) {
    const [group, timeframe] = field.split(":") as [GroupKey, string];
    return getMetricValue(row, group, timeframe);
  }
  switch (field) {
    case "price":
      return row.price;
    case "oiUsd":
      return row.oiUsd;
    case "fundingRate1h":
      return (row.fundingRate1h ?? row.funding / (row.fundingIntervalHours ?? 8)) * 100;
    case "funding":
      return row.funding * 100;
    case "basisPct":
      return row.basisPct ?? null;
    case "rangePos24h":
      return row.rangePos24h ?? null;
    case "oiToMcapPct":
      return row.oiToMcapPct ?? null;
    case "volToOi":
      return row.volToOi ?? null;
    case "ticks5m":
      return row.ticks5m;
    case "rvol":
      return row.rvol;
    case "mcap":
      return row.mcap;
    case "change7dPct":
      return row.change7dPct ?? null;
    case "change30dPct":
      return row.change30dPct ?? null;
    default:
      return null;
  }
}

function compare(value: number | null, op: CompareOp, target: number, target2?: number): boolean {
  if (value === null || Number.isNaN(value)) return false;
  if (op === ">") return value > target;
  if (op === ">=") return value >= target;
  if (op === "<") return value < target;
  if (op === "<=") return value <= target;
  if (op === "=") return Math.abs(value - target) < 1e-6;
  if (op === "abs_gt") return Math.abs(value) > target;
  if (op === "between") {
    const hi = target2 !== undefined && Number.isFinite(target2) ? Math.max(target, target2) : target;
    const lo = target2 !== undefined && Number.isFinite(target2) ? Math.min(target, target2) : target;
    return value >= lo && value <= hi;
  }
  return false;
}

function colWidth(key: string): string {
  if (key === "symbol") return "clamp(240px, 48vw, 272px)";
  if (key === "price") return "110px";
  if (key === "fundingRate1h" || key === "funding") return "112px";
  if (key === "rangePos24h") return "106px";
  if (key === "mcap" || key === "oiUsd") return "100px";
  if (key.startsWith("oiChangePct:")) return "116px";
  if (key.startsWith("changePct:")) return "104px";
  return "98px";
}

function cellStyle(key: string): { minWidth: string; width: string; flex: string } {
  const w = colWidth(key);
  return { minWidth: w, width: w, flex: key === "symbol" ? `0 0 ${w}` : "1 0 0" };
}

function headerAccentClass(key: string): string {
  if (key.startsWith("changePct:") || key.startsWith("changeUsd:") || key === "change7dPct" || key === "change30dPct") {
    return "border-t border-t-[#3ee0a1]/25";
  }
  if (key === "oiUsd" || key.startsWith("oiChangePct:") || key.startsWith("oiChangeUsd:") || key === "oiToMcapPct") {
    return "border-t border-t-[#383838]";
  }
  if (key === "rvol" || key.startsWith("volume:") || key.startsWith("volChangePct:") || key.startsWith("volChangeUsd:") || key === "volToOi") {
    return "border-t border-t-[#383838]";
  }
  if (key.startsWith("cvd:")) {
    return "border-t border-t-[#3ee0a1]/25";
  }
  if (key === "fundingRate1h" || key === "funding" || key === "basisPct") {
    return "border-t border-t-[#f59e0b]/25";
  }
  return "border-t border-t-transparent";
}

function heatBgForPct(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "";
  if (val >= 8) return "bg-emerald-500/[0.22] font-bold text-emerald-100";
  if (val >= 3) return "bg-emerald-500/[0.13] font-semibold";
  if (val >= 1.5) return "bg-emerald-500/[0.06] font-medium";
  if (val <= -8) return "bg-rose-500/[0.22] font-bold text-rose-100";
  if (val <= -3) return "bg-rose-500/[0.13] font-semibold";
  if (val <= -1.5) return "bg-rose-500/[0.06] font-medium";
  return "";
}

/** % moves this small are noise — render them muted so real movers stand out when scanning */
function isNoisePct(val: number | null | undefined): boolean {
  return val !== null && val !== undefined && Number.isFinite(val) && Math.abs(val) < 0.05;
}

/** RVOL is a ratio around 1.0x — below average volume is not "bearish", so keep it neutral */
function rvolClass(rv: number | null | undefined): string {
  if (rv === null || rv === undefined || !Number.isFinite(rv)) return "text-[#737373]";
  if (rv >= 5) return "font-bold text-[#f59e0b] bg-[#f59e0b]/10";
  if (rv >= 2.5) return "font-bold text-[#f59e0b]";
  if (rv >= 1.5) return "font-semibold text-[#e5e5e5]";
  if (rv >= 1) return "text-[#a3a3a3]";
  return "text-[#737373]";
}

const US_STOCK_SECTORS = new Set(["usstocks", "stock", "stockindex", "etf", "preipo", "stockmeme", "techgiants"]);
const TRADFI_SECTORS = new Set([
  "tradfi",
  "usstocks",
  "stock",
  "stockindex",
  "etf",
  "preipo",
  "stockmeme",
  "jpstocks",
  "twstocks",
  "hkstocks",
  "krstocks",
  "cnstocks",
  "commodities",
  "metalsfutures",
  "metals",
  "forex",
  "oil",
]);

function isUsStockRow(row: Row): boolean {
  if (row.symbol.includes("STOCK")) return true;
  const secs = row.sectors ?? [];
  if (secs.some((s) => US_STOCK_SECTORS.has(s))) return true;
  return /^(NVDA|NVIDIA|TSLA|TESLA|AAPL|MSFT|GOOGL|AMZN|META|COIN|MSTR|SPY|QQQ|NAS100|SPX500|US30|TQQQ|SOXL|SOXS|AMD|INTC|PLTR|HOOD)_?USDT$/i.test(
    row.symbol,
  );
}

function isTradFiRow(row: Row): boolean {
  if (isUsStockRow(row)) return true;
  const secs = row.sectors ?? [];
  return secs.some((s) => TRADFI_SECTORS.has(s));
}

function isKlineDependentSortKey(key: string): boolean {
  if (key === "rvol" || key === "ticks5m") return true;
  if (!key.includes(":")) return false;
  const [group, tf] = key.split(":");
  if (tf !== "1d") return true;
  return (
    group === "trades" ||
    group === "volatility" ||
    group === "cvd" ||
    group === "volChangePct" ||
    group === "volChangeUsd" ||
    group === "btcCorr"
  );
}

function getColumnsAddedByPreset(presetId: PresetId): string[] {
  if (presetId === "highVolume") {
    return ["rvol", "volume:5m", "volume:15m"];
  }
  if (presetId === "oiSpike") {
    return ["oiChangePct:5m", "oiChangePct:15m", "oiChangePct:1h"];
  }
  if (presetId === "pumpAlert" || presetId === "bigMovers") {
    return ["changePct:5m", "changePct:15m", "changePct:1h", "rvol"];
  }
  if (presetId === "shortSqueeze" || presetId === "highFunding") {
    return ["fundingRate1h", "funding", "basisPct", "changePct:15m"];
  }
  return [];
}

export default function Screener({ exchange = "mexc" }: { exchange?: ExchangeId }) {
  const [mounted, setMounted] = useState(false);
  const [data, setData] = useState<ScreenerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [quality, setQuality] = useState<"fast" | "full" | null>(null);
  // Chart only loads when user explicitly clicks a ticker row
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [excludedSymbolsInput, setExcludedSymbolsInput] = useState("");
  const [excludedKeywordsInput, setExcludedKeywordsInput] = useState("");
  const [selectedSector, setSelectedSector] = useState<string>("all");
  const [excludedSectors, setExcludedSectors] = useState<Set<string>>(new Set());
  const [sectorFilterMode, setSectorFilterMode] = useState<"exclude" | "include">("exclude");
  const [hideUsStocks, setHideUsStocks] = useState<boolean>(false);
  const [hideAllTradFi, setHideAllTradFi] = useState<boolean>(false);
  const [showCategoryBar, setShowCategoryBar] = useState<boolean>(true);
  const [scopeMode, setScopeMode] = useState<"active" | "all">("all");
  const [dockMode, setDockMode] = useState<DockMode>("dropdown");
  const [tvInterval, setTvInterval] = useState<string>("15");
  const [chartWidthMode, setChartWidthMode] = useState<"std" | "wide" | "half" | "max">("wide");
  const [tvStyle, setTvStyle] = useState<"1" | "8" | "3" | "2">("1");
  const [tvStudies, setTvStudies] = useState<Set<string>>(new Set());
  const [tvShowDrawingTools, setTvShowDrawingTools] = useState<boolean>(true);
  const [tvFeedOverride, setTvFeedOverride] = useState<"auto" | "mexc_spot" | "bybit" | "binance">("auto");
  const [chartEngine, setChartEngine] = useState<"pro" | "tv">("pro");
  const [dropdownHeightMode, setDropdownHeightMode] = useState<"fit" | "medium" | "tall">("fit");
  const [tableViewport, setTableViewport] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [showChartMatrix, setShowChartMatrix] = useState<boolean>(true);
  const [showSparkline, setShowSparkline] = useState(true);
  const [showColumns, setShowColumns] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [showAlerts, setShowAlerts] = useState(false);
  const [watchlistKeys, setWatchlistKeys] = useState<Set<string>>(new Set());
  const [watchOnly, setWatchOnly] = useState(false);
  const [pinWatchedFirst, setPinWatchedFirst] = useState(false);
  const [activeTfFocus, setActiveTfFocus] = useState<string>("default");
  const [visible, setVisible] = useState<Set<string>>(new Set(DEFAULT_VISIBLE));
  const [sortBy, setSortBy] = useState<string>("volume:1d");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const userSortTriggerRef = useRef(false);
  const requestedKlinesRef = useRef<Map<string, number>>(new Map());
  const enrichedRowsCacheRef = useRef<Map<string, { at: number; row: Row }>>(new Map());
  const prePresetSortRef = useRef<{ sortBy: string; sortDir: "asc" | "desc" } | null>(null);
  const prePresetVisibleRef = useRef<Set<string> | null>(null);
  const stableSortedSymbolsRef = useRef<string[]>([]);
  const lastSortFilterKeyRef = useRef<string>("");

  // Alerts & Saved Filter Presets state
  const [alertRules, setAlertRules] = useState<AlertConditionRule[]>(DEFAULT_ALERT_RULES);
  const [alertEvents, setAlertEvents] = useState<TriggeredAlertEvent[]>([]);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const alertCooldownMapRef = useRef<Map<string, number>>(new Map());
  const [savedFilterPresets, setSavedFilterPresets] = useState<SavedFilterPreset[]>([]);
  const [newPresetName, setNewPresetName] = useState("");

  // Real-time Multi-Exchange WebSocket state
  const [wsEnabled, setWsEnabled] = useState(true);
  const [wsConnected, setWsConnected] = useState(false);
  const [wsReconnects, setWsReconnects] = useState(0);
  const [livePatches, setLivePatches] = useState<Record<string, LiveTickPatch>>({});
  const [priceFlashes, setPriceFlashes] = useState<Record<string, "up" | "down">>({});
  const prevPricesRef = useRef<Record<string, number>>({});

  const [copiedSymbol, setCopiedSymbol] = useState<string | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAlertScanAtRef = useRef<number>(0);

  const tableBodyRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const copyTicker = useCallback((e: React.MouseEvent, text: string, key: string) => {
    e.stopPropagation();
    try {
      void navigator.clipboard?.writeText(text).catch(() => {});
    } catch {
      // Ignore clipboard API unavailability
    }
    setCopiedSymbol(key);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => {
      setCopiedSymbol((prev) => (prev === key ? null : prev));
    }, 1500);
  }, []);

  const [enabledPresets, setEnabledPresets] = useState<Record<PresetId, boolean>>({
    highVolume: false,
    oiSpike: false,
    bigMovers: false,
    highFunding: false,
    pumpAlert: false,
    shortSqueeze: false,
    zeroFee: false,
    newHot: false,
  });
  const [presetThresholds, setPresetThresholds] = useState(PRESET_DEFAULTS);
  const [manualFilters, setManualFilters] = useState<ManualFilter[]>([]);
  const [builderField, setBuilderField] = useState<NumericField>("volume:1d");
  const [builderOp, setBuilderOp] = useState<CompareOp>(">");
  const [builderValue, setBuilderValue] = useState("");
  const [builderValue2, setBuilderValue2] = useState("");

  // Load persisted workspace configuration
  useEffect(() => {
    setMounted(true);
    setWatchlistKeys(loadWatchlistFromStorage());
    try {
      const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          visible?: string[];
          mcapDefaultV2?: boolean;
          orionExtendedColsV3?: boolean;
          showSparkline?: boolean;
          soundEnabledV2?: boolean;
          sortBy?: string;
          sortDir?: "asc" | "desc";
          dockMode?: DockMode;
          tvInterval?: string;
          excludedSymbolsInput?: string;
          excludedKeywordsInput?: string;
          excludedSectors?: string[];
          hideUsStocks?: boolean;
          hideAllTradFi?: boolean;
          showCategoryBar?: boolean;
          presetThresholds?: typeof PRESET_DEFAULTS;
        };
        if (Array.isArray(parsed.visible) && parsed.visible.length > 0) {
          const nextVis = new Set(parsed.visible);
          if (!parsed.mcapDefaultV2) {
            nextVis.add("mcap");
            nextVis.add("rvol");
          }
          if (!parsed.orionExtendedColsV3) {
            for (const col of COLUMN_PRESETS.orionDefault) {
              nextVis.add(col);
            }
          }
          setVisible(nextVis);
        }
        if (typeof parsed.showSparkline === "boolean") setShowSparkline(parsed.showSparkline);
        if (typeof parsed.soundEnabledV2 === "boolean") setSoundEnabled(parsed.soundEnabledV2);
        if (parsed.sortBy) setSortBy(parsed.sortBy);
        if (parsed.sortDir === "asc" || parsed.sortDir === "desc") setSortDir(parsed.sortDir);
        if (
          parsed.dockMode === "dropdown" ||
          parsed.dockMode === "right" ||
          parsed.dockMode === "top" ||
          parsed.dockMode === "hidden"
        ) {
          setDockMode(parsed.dockMode);
        }
        if (parsed.tvInterval) setTvInterval(parsed.tvInterval);
        if (typeof parsed.excludedSymbolsInput === "string") setExcludedSymbolsInput(parsed.excludedSymbolsInput);
        if (typeof parsed.excludedKeywordsInput === "string") setExcludedKeywordsInput(parsed.excludedKeywordsInput);
        if (Array.isArray(parsed.excludedSectors)) setExcludedSectors(new Set(parsed.excludedSectors));
        if (typeof parsed.hideUsStocks === "boolean") setHideUsStocks(parsed.hideUsStocks);
        if (typeof parsed.hideAllTradFi === "boolean") setHideAllTradFi(parsed.hideAllTradFi);
        if (typeof parsed.showCategoryBar === "boolean") setShowCategoryBar(parsed.showCategoryBar);
        if (parsed.presetThresholds) {
          setPresetThresholds((prev) => ({ ...prev, ...parsed.presetThresholds }));
        }
      }
      const rawPresets = window.localStorage.getItem(SAVED_PRESETS_STORAGE_KEY);
      if (rawPresets) {
        const parsedPresets = JSON.parse(rawPresets) as SavedFilterPreset[];
        if (Array.isArray(parsedPresets)) setSavedFilterPresets(parsedPresets);
      }
      const rawAlerts = window.localStorage.getItem(ALERT_RULES_STORAGE_KEY);
      if (rawAlerts) {
        const parsedAlerts = JSON.parse(rawAlerts) as AlertConditionRule[];
        if (Array.isArray(parsedAlerts) && parsedAlerts.length > 0) setAlertRules(parsedAlerts);
      }
    } catch {
      // Ignore corrupt localStorage
    }
  }, []);

  // Persist workspace settings on change
  useEffect(() => {
    if (!mounted) return;
    try {
      window.localStorage.setItem(
        SETTINGS_STORAGE_KEY,
        JSON.stringify({
          visible: [...visible],
          mcapDefaultV2: true,
          orionExtendedColsV3: true,
          showSparkline,
          soundEnabledV2: soundEnabled,
          sortBy,
          sortDir,
          dockMode,
          tvInterval,
          excludedSymbolsInput,
          excludedKeywordsInput,
          excludedSectors: [...excludedSectors],
          hideUsStocks,
          hideAllTradFi,
          showCategoryBar,
          presetThresholds,
        }),
      );
    } catch {
      // Ignore quota errors
    }
  }, [
    mounted,
    visible,
    showSparkline,
    soundEnabled,
    sortBy,
    sortDir,
    dockMode,
    tvInterval,
    excludedSymbolsInput,
    excludedKeywordsInput,
    excludedSectors,
    hideUsStocks,
    hideAllTradFi,
    showCategoryBar,
    presetThresholds,
  ]);

  useEffect(() => {
    if (!mounted) return;
    try {
      window.localStorage.setItem(SAVED_PRESETS_STORAGE_KEY, JSON.stringify(savedFilterPresets));
    } catch {
      // Ignore quota
    }
  }, [mounted, savedFilterPresets]);

  useEffect(() => {
    if (!mounted) return;
    try {
      window.localStorage.setItem(ALERT_RULES_STORAGE_KEY, JSON.stringify(alertRules));
    } catch {
      // Ignore quota
    }
  }, [mounted, alertRules]);

  const lastUserActivityAtRef = useRef<number>(Date.now());
  const lastFullFetchAtRef = useRef<number>(0);
  const inFlightDeltaRef = useRef<boolean>(false);
  const lastKlineWaveAtRef = useRef<number>(0);
  const sortHydrationCountByKeyRef = useRef<Map<string, number>>(new Map());
  const exchangeEpochRef = useRef<number>(0);
  const dataExchangeRef = useRef<ExchangeId>(exchange);
  const wasDropdownLockedRef = useRef<boolean>(false);
  const IDLE_PAUSE_MS = 3 * 60_000; // Pause background Vercel HTTP polling after 3m of no mouse/scroll/keyboard activity

  const isClientActiveForPolling = useCallback(() => {
    if (typeof document !== "undefined" && document.hidden) return false;
    return Date.now() - lastUserActivityAtRef.current < IDLE_PAUSE_MS;
  }, [IDLE_PAUSE_MS]);

  const fetchScreenerData = useCallback(
    async (extraSyms: string[] = []) => {
      const reqExchange = exchange;
      const reqEpoch = exchangeEpochRef.current;
      const isPartialDelta = extraSyms.length > 0;
      if (isPartialDelta) {
        if (inFlightDeltaRef.current) return;
        inFlightDeltaRef.current = true;
      }
      try {
        if (!isPartialDelta) {
          setRefreshing(true);
          lastFullFetchAtRef.current = Date.now();
        } else {
          lastKlineWaveAtRef.current = Date.now();
        }
        const params = new URLSearchParams();
        if (isPartialDelta) {
          params.set("symbols", extraSyms.join(","));
          params.set("partial", "1");
        }
        const qs = params.toString();
        const endpoint = `/api/screener/${reqExchange}${qs ? `?${qs}` : ""}`;
        const res = await fetch(endpoint);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const payload = (await res.json()) as ScreenerPayload;
        if (reqEpoch !== exchangeEpochRef.current || reqExchange !== exchange) {
          return;
        }
        const now = Date.now();
        if (isPartialDelta || (reqExchange === "mexc" && payload.quality === "fast")) {
          lastKlineWaveAtRef.current = now;
        }
        const cache = enrichedRowsCacheRef.current;
        const KLINE_CACHE_TTL_MS = 180_000; // 3-minute client kline cache TTL (matches server TTL & re-anchored live via WebSocket)

        if (isPartialDelta) {
          const hydratedSet = new Set<string>();
          if (payload.rows.length > 0) {
            const deltaMap = new Map<string, Row>();
            for (const r of payload.rows) {
              const existingCached = cache.get(r.symbol);
              const mergedDeltaRow =
                r.oiUsd === null && existingCached?.row.oiUsd
                  ? {
                      ...r,
                      oiUsd: existingCached.row.oiUsd,
                      oiToMcapPct: r.oiToMcapPct ?? existingCached.row.oiToMcapPct,
                      volToOi: r.volToOi ?? existingCached.row.volToOi,
                    }
                  : r;
              if (mergedDeltaRow.hasKlines !== false) {
                cache.set(mergedDeltaRow.symbol, { at: now, row: mergedDeltaRow });
                requestedKlinesRef.current.set(mergedDeltaRow.symbol, now);
                hydratedSet.add(mergedDeltaRow.symbol);
              }
              deltaMap.set(mergedDeltaRow.symbol, mergedDeltaRow);
            }
            for (const reqSym of extraSyms) {
              if (!hydratedSet.has(reqSym)) {
                // Allow retry in ~3.5s if symbol was not hydrated in this wave
                requestedKlinesRef.current.set(reqSym, now - (90_000 - 3_500));
              }
            }
            try {
              const entriesToSave = [...cache.entries()]
                .filter(([, v]) => now - v.at <= KLINE_CACHE_TTL_MS)
                .sort((a, b) => b[1].at - a[1].at)
                .slice(0, 400);
              window.sessionStorage.setItem(
                `mexc-screener-kline-cache-v1:${reqExchange}`,
                JSON.stringify(entriesToSave),
              );
            } catch {
              // Ignore sessionStorage quota errors
            }
            // Clear stale WebSocket patches older than payload.asOf for the newly hydrated symbols
            // so older ticks never overwrite fresh server 5m..12h calculations.
            setLivePatches((prev) => {
              let changed = false;
              const next: Record<string, LiveTickPatch> = {};
              for (const [k, v] of Object.entries(prev)) {
                if (deltaMap.has(k) && v.updatedAt <= payload.asOf) {
                  changed = true;
                  continue;
                }
                next[k] = v;
              }
              return changed ? next : prev;
            });
            setData((prev) => {
              if (!prev) return prev;
              const nextRows = prev.rows.map((r) => {
                const d = deltaMap.get(r.symbol);
                if (!d) return r;
                if (d.oiUsd === null && r.oiUsd !== null) {
                  return {
                    ...d,
                    oiUsd: r.oiUsd,
                    oiToMcapPct: d.oiToMcapPct ?? r.oiToMcapPct,
                    volToOi: d.volToOi ?? r.volToOi,
                  };
                }
                return d;
              });
              const klineSymbolsCount = nextRows.filter((r) => r.hasKlines !== false).length;
              return {
                ...prev,
                rows: nextRows,
                klineSymbolsCount,
              };
            });
          } else {
            for (const reqSym of extraSyms) {
              requestedKlinesRef.current.set(reqSym, now - (90_000 - 3_500));
            }
          }
          return;
        }

        const mergedServerRows = payload.rows.map((r) => {
          const existingCached = cache.get(r.symbol);
          if (r.hasKlines !== false) {
            const preservedAt =
              existingCached && now - existingCached.at < KLINE_CACHE_TTL_MS ? existingCached.at : now;
            const mergedR =
              r.oiUsd === null && existingCached?.row.oiUsd
                ? {
                    ...r,
                    oiUsd: existingCached.row.oiUsd,
                    oiToMcapPct: r.oiToMcapPct ?? existingCached.row.oiToMcapPct,
                    volToOi: r.volToOi ?? existingCached.row.volToOi,
                  }
                : r;
            cache.set(r.symbol, { at: preservedAt, row: mergedR });
            return mergedR;
          }
          const cached = existingCached;
          if (!cached || now - cached.at > KLINE_CACHE_TTL_MS) {
            if (cached) cache.delete(r.symbol);
            return r;
          }
          const cr = cached.row;
          const priceDelta = r.price - cr.price;
          const reanchorCachedPct = (oldPct: number | null): number | null => {
            if (oldPct === null || !Number.isFinite(oldPct) || cr.price <= 0) return oldPct;
            const denom = 1 + oldPct / 100;
            if (denom <= 0.01) return oldPct;
            const anchorPrice = cr.price / denom;
            return ((r.price - anchorPrice) / anchorPrice) * 100;
          };
          const cacheAgeMs = now - cached.at;
          return {
            ...cr,
            price: r.price,
            oiUsd: r.oiUsd ?? cr.oiUsd,
            funding: r.funding,
            fundingRate1h: r.fundingRate1h,
            fundingIntervalHours: r.fundingIntervalHours,
            basisPct: r.basisPct,
            rangePos24h: r.rangePos24h,
            high24Price: r.high24Price,
            low24Price: r.low24Price,
            mcap: r.mcap,
            oiToMcapPct: r.oiToMcapPct ?? cr.oiToMcapPct,
            volToOi: r.volToOi ?? cr.volToOi,
            isZeroFee: r.isZeroFee,
            isNew: r.isNew,
            isHot: r.isHot,
            sectors: r.sectors,
            hasKlines: cacheAgeMs <= 90_000,
            changePct: {
              "5m": reanchorCachedPct(cr.changePct["5m"]),
              "15m": reanchorCachedPct(cr.changePct["15m"]),
              "1h": reanchorCachedPct(cr.changePct["1h"]),
              "4h": reanchorCachedPct(cr.changePct["4h"]),
              "8h": reanchorCachedPct(cr.changePct["8h"]),
              "12h": reanchorCachedPct(cr.changePct["12h"]),
              "1d": r.changePct["1d"],
            },
            changeUsd: {
              "5m": cr.changeUsd["5m"] !== null ? cr.changeUsd["5m"] + priceDelta : null,
              "15m": cr.changeUsd["15m"] !== null ? cr.changeUsd["15m"] + priceDelta : null,
              "1h": cr.changeUsd["1h"] !== null ? cr.changeUsd["1h"] + priceDelta : null,
              "4h": cr.changeUsd["4h"] !== null ? cr.changeUsd["4h"] + priceDelta : null,
              "8h": cr.changeUsd["8h"] !== null ? cr.changeUsd["8h"] + priceDelta : null,
              "12h": cr.changeUsd["12h"] !== null ? cr.changeUsd["12h"] + priceDelta : null,
              "1d": r.changeUsd["1d"],
            },
            volume: {
              ...cr.volume,
              "1d": r.volume["1d"],
            },
          };
        });

        try {
          const entriesToSave = [...cache.entries()]
            .filter(([, v]) => now - v.at <= KLINE_CACHE_TTL_MS)
            .sort((a, b) => b[1].at - a[1].at)
            .slice(0, 400);
          window.sessionStorage.setItem(
            `mexc-screener-kline-cache-v1:${reqExchange}`,
            JSON.stringify(entriesToSave),
          );
        } catch {
          // Ignore sessionStorage quota errors
        }

        dataExchangeRef.current = reqExchange;
        setData({ ...payload, rows: mergedServerRows });
        setLivePatches((prev) => {
          const next: Record<string, LiveTickPatch> = {};
          for (const [k, v] of Object.entries(prev)) {
            if (v.updatedAt > payload.asOf) next[k] = v;
          }
          return next;
        });
        setWarning(payload.warning ?? null);
        setQuality(payload.quality ?? null);
        setError(null);
      } catch (e) {
        if (reqEpoch !== exchangeEpochRef.current) return;
        if (isPartialDelta) {
          const retryBase = Date.now() - (90_000 - 3_500);
          for (const reqSym of extraSyms) {
            requestedKlinesRef.current.set(reqSym, retryBase);
          }
        } else {
          setError(e instanceof Error ? e.message : "Failed to load screener");
          setWarning(null);
        }
      } finally {
        if (reqEpoch === exchangeEpochRef.current) {
          if (isPartialDelta) {
            inFlightDeltaRef.current = false;
          } else {
            setLoading(false);
            setRefreshing(false);
          }
        }
      }
    },
    [exchange],
  );

  // Track user interaction & tab visibility: pause HTTP polling when tab is hidden or idle (>3m),
  // and immediately refresh when user focuses tab or interacts again after being idle.
  useEffect(() => {
    const markActive = () => {
      const now = Date.now();
      const wasIdle = now - lastUserActivityAtRef.current >= IDLE_PAUSE_MS;
      lastUserActivityAtRef.current = now;
      if (wasIdle && !document.hidden && now - lastFullFetchAtRef.current > 25_000) {
        void fetchScreenerData();
      }
    };
    const onPointerMove = () => {
      if (Date.now() - lastUserActivityAtRef.current > 2_500) {
        markActive();
      }
    };
    const onVisibilityChange = () => {
      if (!document.hidden) {
        lastUserActivityAtRef.current = Date.now();
        if (Date.now() - lastFullFetchAtRef.current > 20_000) {
          void fetchScreenerData();
        }
      }
    };
    window.addEventListener("pointerdown", markActive, { passive: true });
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("wheel", markActive, { passive: true });
    window.addEventListener("keydown", markActive, { passive: true });
    window.addEventListener("touchstart", markActive, { passive: true });
    window.addEventListener("focus", onVisibilityChange);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pointerdown", markActive);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("wheel", markActive);
      window.removeEventListener("keydown", markActive);
      window.removeEventListener("touchstart", markActive);
      window.removeEventListener("focus", onVisibilityChange);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [IDLE_PAUSE_MS, fetchScreenerData]);

  const clientPriceHistoryRef = useRef<Map<string, Array<{ ts: number; price: number }>>>(new Map());
  const bybitWsRef = useRef<WebSocket | null>(null);
  const bybitSubscribedRef = useRef<Set<string>>(new Set());
  const lastSortedDataRef = useRef<ScreenerResponse | null>(null);

  // Periodic HTTP refresh (every 45s while active; live WebSocket handles sub-second updates)
  useEffect(() => {
    exchangeEpochRef.current += 1;
    inFlightDeltaRef.current = false;
    wasDropdownLockedRef.current = false;
    setLoading(true);
    setData(null);
    setWsReconnects(0);
    setLivePatches({});
    setPriceFlashes({});
    prevPricesRef.current = {};
    clientPriceHistoryRef.current.clear();
    requestedKlinesRef.current.clear();
    sortHydrationCountByKeyRef.current.clear();
    enrichedRowsCacheRef.current.clear();
    lastSortedDataRef.current = null;
    try {
      const raw = window.sessionStorage.getItem(`mexc-screener-kline-cache-v1:${exchange}`);
      if (raw) {
        const parsed = JSON.parse(raw) as Array<[string, { at: number; row: Row }]>;
        const now = Date.now();
        if (Array.isArray(parsed)) {
          for (const [sym, entry] of parsed) {
            if (entry && typeof entry.at === "number" && now - entry.at <= 180_000 && entry.row) {
              enrichedRowsCacheRef.current.set(sym, entry);
            }
          }
        }
      }
    } catch {
      // Ignore corrupt sessionStorage
    }
    stableSortedSymbolsRef.current = [];
    lastSortFilterKeyRef.current = "";
    setSelectedSymbol(null);
    void fetchScreenerData();
    const timer = setInterval(() => {
      if (!isClientActiveForPolling()) return;
      void fetchScreenerData();
    }, 45_000);
    return () => clearInterval(timer);
  }, [exchange, fetchScreenerData, isClientActiveForPolling]);

  // On-demand kline enrichment if user selects a symbol that doesn't have klines yet
  useEffect(() => {
    if (!data || !selectedSymbol) return;
    const row = data.rows.find((r) => r.symbol === selectedSymbol);
    const lastReq = requestedKlinesRef.current.get(selectedSymbol) ?? 0;
    if (row && row.hasKlines === false && Date.now() - lastReq > 15_000) {
      requestedKlinesRef.current.set(selectedSymbol, Date.now());
      void fetchScreenerData([selectedSymbol]);
    }
  }, [data, selectedSymbol, fetchScreenerData]);

  // Multi-Exchange Real-Time WebSocket Stream (MEXC, Binance, Hyperliquid, Bybit)
  useEffect(() => {
    if (!wsEnabled) {
      setWsConnected(false);
      return;
    }

    let ws: WebSocket | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let flushTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let alive = true;
    let pendingPatches: Record<string, LiveTickPatch> = {};
    let pendingFlashes: Record<string, "up" | "down"> = {};
    const bybitLastKnown: Record<string, { high24?: number; low24?: number; indexPrice?: number }> = {};
    let hasPending = false;

    const stripUndefinedPatchKeys = (patch: LiveTickPatch): LiveTickPatch => {
      const cleaned: LiveTickPatch = {
        price: patch.price,
        updatedAt: patch.updatedAt,
      };
      if (patch.amount24 !== undefined) cleaned.amount24 = patch.amount24;
      if (patch.change24hPct !== undefined) cleaned.change24hPct = patch.change24hPct;
      if (patch.basisPct !== undefined) cleaned.basisPct = patch.basisPct;
      if (patch.rangePos24h !== undefined) cleaned.rangePos24h = patch.rangePos24h;
      if (patch.high24Price !== undefined) cleaned.high24Price = patch.high24Price;
      if (patch.low24Price !== undefined) cleaned.low24Price = patch.low24Price;
      return cleaned;
    };

    // Coalesce high-frequency WebSocket ticks into a smooth 450ms rAF-aligned commit
    flushTimer = setInterval(() => {
      if (!alive || !hasPending) return;
      const patchesToCommit = pendingPatches;
      const flashesToCommit = pendingFlashes;
      pendingPatches = {};
      pendingFlashes = {};
      hasPending = false;

      window.requestAnimationFrame(() => {
        if (!alive) return;
        if (Object.keys(patchesToCommit).length > 0) {
          setLivePatches((prev) => {
            const next = { ...prev };
            for (const [sym, p] of Object.entries(patchesToCommit)) {
              const oldP = prev[sym];
              next[sym] = oldP ? { ...oldP, ...stripUndefinedPatchKeys(p) } : stripUndefinedPatchKeys(p);
            }
            return next;
          });
        }
        if (Object.keys(flashesToCommit).length > 0) {
          setPriceFlashes(flashesToCommit);
        }
      });
    }, 450);

    const wsUrl =
      exchange === "mexc"
        ? "wss://contract.mexc.com/edge"
        : exchange === "gate"
          ? "wss://fx-ws.gateio.ws/v4/ws/usdt"
          : exchange === "binance"
            ? "wss://fstream.binance.com/market/ws/!miniTicker@arr"
            : exchange === "hyperliquid"
              ? "wss://api.hyperliquid.xyz/ws"
              : "wss://stream.bybit.com/v5/public/linear";

    const connect = () => {
      if (!alive) return;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        setWsConnected(false);
        return;
      }

      ws.onopen = () => {
        if (!alive || !ws) return;
        setWsConnected(true);
        if (exchange === "mexc") {
          ws.send(JSON.stringify({ method: "sub.tickers", param: {} }));
          pingTimer = setInterval(() => {
            if (ws?.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ method: "ping" }));
            }
          }, 15_000);
        } else if (exchange === "gate") {
          ws.send(
            JSON.stringify({
              time: Math.floor(Date.now() / 1000),
              channel: "futures.tickers",
              event: "subscribe",
              payload: ["!all"],
            }),
          );
          pingTimer = setInterval(() => {
            if (ws?.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({
                  time: Math.floor(Date.now() / 1000),
                  channel: "futures.ping",
                }),
              );
            }
          }, 15_000);
        } else if (exchange === "hyperliquid") {
          ws.send(JSON.stringify({ method: "subscribe", subscription: { type: "allMids" } }));
          pingTimer = setInterval(() => {
            if (ws?.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ method: "ping" }));
            }
          }, 25_000);
        } else if (exchange === "bybit") {
          bybitWsRef.current = ws;
          bybitSubscribedRef.current.clear();
          const defaultBybitSyms = [
            "BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT", "DOGEUSDT", "SUIUSDT", "BNBUSDT", "HYPEUSDT",
            "ADAUSDT", "AVAXUSDT", "LINKUSDT", "DOTUSDT", "LTCUSDT", "NEARUSDT", "APTUSDT", "ARBUSDT",
            "OPUSDT", "INJUSDT", "HBARUSDT", "RENDERUSDT", "WIFUSDT", "1000PEPEUSDT", "1000BONKUSDT", "SHIB1000USDT",
            "XLMUSDT", "TRXUSDT", "BCHUSDT", "UNIUSDT", "AAVEUSDT", "ENAUSDT", "ONDOUSDT", "PENDLEUSDT",
            "TIAUSDT", "SEIUSDT", "JUPUSDT", "TAOUSDT", "WLDUSDT", "FILUSDT", "ATOMUSDT", "ETCUSDT",
          ];
          const dynamicSyms = stableSortedSymbolsRef.current.slice(0, 120);
          const allSyms = [...new Set([...dynamicSyms, ...defaultBybitSyms])].slice(0, 120);
          for (const s of allSyms) {
            bybitSubscribedRef.current.add(s);
          }
          for (let i = 0; i < allSyms.length; i += 10) {
            const chunk = allSyms.slice(i, i + 10);
            ws.send(JSON.stringify({ op: "subscribe", args: chunk.map((s) => `tickers.${s}`) }));
          }
          pingTimer = setInterval(() => {
            if (ws?.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ op: "ping" }));
            }
          }, 20_000);
        }
      };

      ws.onmessage = (event) => {
        if (!alive) return;
        try {
          const now = Date.now();
          const patches: Record<string, LiveTickPatch> = {};
          const flashes: Record<string, "up" | "down"> = {};

          if (exchange === "mexc") {
            const msg = JSON.parse(String(event.data)) as {
              channel?: string;
              data?: Array<{
                symbol?: string;
                lastPrice?: number;
                amount24?: number;
                riseFallRate?: number;
                indexPrice?: number;
                high24Price?: number;
                lower24Price?: number;
              }>;
            };
            if (msg.channel !== "push.tickers" || !Array.isArray(msg.data)) return;

            for (const t of msg.data) {
              const sym = t.symbol;
              if (!sym || !sym.endsWith("_USDT")) continue;
              const price = Number(t.lastPrice);
              if (!Number.isFinite(price) || price <= 0) continue;

              const prevPrice = prevPricesRef.current[sym];
              if (prevPrice !== undefined && prevPrice !== price) {
                flashes[sym] = price > prevPrice ? "up" : "down";
              }
              prevPricesRef.current[sym] = price;

              const idxPrice = Number(t.indexPrice);
              const high24 = Number(t.high24Price);
              const low24 = Number(t.lower24Price);
              const amt24 = Number(t.amount24);

              // Note: MEXC `push.tickers` only sends UTC+8 midnight-reset `riseFallRate`.
              // Omit `change24hPct` here so `mergedRows` smoothly re-anchors the true rolling 24h change against `patch.price`.
              patches[sym] = stripUndefinedPatchKeys({
                price,
                amount24: Number.isFinite(amt24) && amt24 > 0 ? amt24 : undefined,
                basisPct: idxPrice > 0 ? ((price - idxPrice) / idxPrice) * 100 : undefined,
                rangePos24h:
                  high24 > low24 && low24 > 0
                    ? Math.max(0, Math.min(100, ((price - low24) / (high24 - low24)) * 100))
                    : undefined,
                high24Price: high24 > 0 ? high24 : undefined,
                low24Price: low24 > 0 ? low24 : undefined,
                updatedAt: now,
              });
            }
          } else if (exchange === "binance") {
            const arr = JSON.parse(String(event.data)) as Array<{
              s?: string;
              c?: string;
              o?: string;
              h?: string;
              l?: string;
              q?: string;
            }>;
            if (!Array.isArray(arr)) return;
            for (const t of arr) {
              const sym = t.s;
              if (!sym || !sym.endsWith("USDT")) continue;
              const price = Number(t.c);
              if (!Number.isFinite(price) || price <= 0) continue;
              const prevPrice = prevPricesRef.current[sym];
              if (prevPrice !== undefined && prevPrice !== price) {
                flashes[sym] = price > prevPrice ? "up" : "down";
              }
              prevPricesRef.current[sym] = price;
              const open24 = Number(t.o);
              const high24 = Number(t.h);
              const low24 = Number(t.l);
              const qVol = Number(t.q);
              patches[sym] = stripUndefinedPatchKeys({
                price,
                amount24: Number.isFinite(qVol) && qVol > 0 ? qVol : undefined,
                change24hPct: open24 > 0 ? ((price - open24) / open24) * 100 : undefined,
                rangePos24h:
                  high24 > low24 && low24 > 0
                    ? Math.max(0, Math.min(100, ((price - low24) / (high24 - low24)) * 100))
                    : undefined,
                high24Price: high24 > 0 ? high24 : undefined,
                low24Price: low24 > 0 ? low24 : undefined,
                updatedAt: now,
              });
            }
          } else if (exchange === "hyperliquid") {
            const msg = JSON.parse(String(event.data)) as {
              channel?: string;
              data?: { mids?: Record<string, string> };
            };
            if (msg.channel !== "allMids" || !msg.data?.mids) return;
            for (const [sym, rawPx] of Object.entries(msg.data.mids)) {
              const price = Number(rawPx);
              if (!Number.isFinite(price) || price <= 0) continue;
              const prevPrice = prevPricesRef.current[sym];
              if (prevPrice !== undefined && prevPrice !== price) {
                flashes[sym] = price > prevPrice ? "up" : "down";
              }
              prevPricesRef.current[sym] = price;
              patches[sym] = {
                price,
                updatedAt: now,
              };
            }
          } else if (exchange === "gate") {
            const msg = JSON.parse(String(event.data)) as {
              channel?: string;
              event?: string;
              result?: Array<{
                contract?: string;
                last?: string;
                change_percentage?: string;
                volume_24h_settle?: string;
                volume_24h_quote?: string;
                index_price?: string;
                high_24h?: string;
                low_24h?: string;
              }>;
            };
            if (msg.channel !== "futures.tickers" || msg.event !== "update" || !Array.isArray(msg.result)) return;
            for (const t of msg.result) {
              const sym = t.contract;
              if (!sym || !sym.endsWith("_USDT")) continue;
              const price = Number(t.last);
              if (!Number.isFinite(price) || price <= 0) continue;
              const prevPrice = prevPricesRef.current[sym];
              if (prevPrice !== undefined && prevPrice !== price) {
                flashes[sym] = price > prevPrice ? "up" : "down";
              }
              prevPricesRef.current[sym] = price;
              const idxPrice = Number(t.index_price);
              const high24 = Number(t.high_24h);
              const low24 = Number(t.low_24h);
              const chgPct = Number(t.change_percentage);
              const amt24 = Number(t.volume_24h_settle || t.volume_24h_quote);
              patches[sym] = stripUndefinedPatchKeys({
                price,
                amount24: Number.isFinite(amt24) && amt24 > 0 ? amt24 : undefined,
                change24hPct: Number.isFinite(chgPct) ? chgPct : undefined,
                basisPct: idxPrice > 0 ? ((price - idxPrice) / idxPrice) * 100 : undefined,
                rangePos24h:
                  high24 > low24 && low24 > 0
                    ? Math.max(0, Math.min(100, ((price - low24) / (high24 - low24)) * 100))
                    : undefined,
                high24Price: high24 > 0 ? high24 : undefined,
                low24Price: low24 > 0 ? low24 : undefined,
                updatedAt: now,
              });
            }
          } else if (exchange === "bybit") {
            const msg = JSON.parse(String(event.data)) as {
              topic?: string;
              data?: {
                symbol?: string;
                lastPrice?: string;
                turnover24h?: string;
                price24hPcnt?: string;
                indexPrice?: string;
                highPrice24h?: string;
                lowPrice24h?: string;
              };
            };
            if (!msg.topic?.startsWith("tickers.") || !msg.data?.symbol) return;
            const sym = msg.data.symbol;
            const price = Number(msg.data.lastPrice || prevPricesRef.current[sym]);
            if (Number.isFinite(price) && price > 0) {
              const prevPrice = prevPricesRef.current[sym];
              if (prevPrice !== undefined && prevPrice !== price) {
                flashes[sym] = price > prevPrice ? "up" : "down";
              }
              prevPricesRef.current[sym] = price;
              const t24 = Number(msg.data.turnover24h);
              const p24 = Number(msg.data.price24hPcnt);
              const rawIdxPrice = Number(msg.data.indexPrice);
              const rawHigh24 = Number(msg.data.highPrice24h);
              const rawLow24 = Number(msg.data.lowPrice24h);
              const known = (bybitLastKnown[sym] ??= {});
              if (Number.isFinite(rawHigh24) && rawHigh24 > 0) known.high24 = rawHigh24;
              if (Number.isFinite(rawLow24) && rawLow24 > 0) known.low24 = rawLow24;
              if (Number.isFinite(rawIdxPrice) && rawIdxPrice > 0) known.indexPrice = rawIdxPrice;
              const high24 = known.high24 ?? 0;
              const low24 = known.low24 ?? 0;
              const idxPrice = known.indexPrice ?? 0;
              patches[sym] = stripUndefinedPatchKeys({
                price,
                amount24: Number.isFinite(t24) && t24 > 0 ? t24 : undefined,
                change24hPct:
                  msg.data.price24hPcnt !== undefined && msg.data.price24hPcnt !== "" && Number.isFinite(p24)
                    ? p24 * 100
                    : undefined,
                basisPct: idxPrice > 0 ? ((price - idxPrice) / idxPrice) * 100 : undefined,
                high24Price: Number.isFinite(rawHigh24) && rawHigh24 > 0 ? rawHigh24 : undefined,
                low24Price: Number.isFinite(rawLow24) && rawLow24 > 0 ? rawLow24 : undefined,
                rangePos24h:
                  high24 > low24 && low24 > 0
                    ? Math.max(0, Math.min(100, ((price - low24) / (high24 - low24)) * 100))
                    : undefined,
                updatedAt: now,
              });
            }
          }

          if (Object.keys(patches).length > 0) {
            const histMap = clientPriceHistoryRef.current;
            for (const [sym, p] of Object.entries(patches)) {
              if (!Number.isFinite(p.price) || p.price <= 0) continue;
              let arr = histMap.get(sym);
              if (!arr) {
                arr = [{ ts: now, price: p.price }];
                histMap.set(sym, arr);
              } else {
                const last = arr[arr.length - 1];
                if (!last || now - last.ts >= 10_000) {
                  arr.push({ ts: now, price: p.price });
                  if (arr.length > 360) arr.shift();
                }
              }
              const prevPending = pendingPatches[sym];
              pendingPatches[sym] = prevPending
                ? { ...prevPending, ...stripUndefinedPatchKeys(p) }
                : stripUndefinedPatchKeys(p);
            }
            hasPending = true;
          }
          if (Object.keys(flashes).length > 0) {
            Object.assign(pendingFlashes, flashes);
            hasPending = true;
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (bybitWsRef.current === ws) {
          bybitWsRef.current = null;
        }
        setWsConnected(false);
        if (pingTimer) clearInterval(pingTimer);
        if (alive) {
          setWsReconnects((c) => c + 1);
          reconnectTimer = setTimeout(connect, 3_000);
        }
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      alive = false;
      if (bybitWsRef.current === ws) {
        bybitWsRef.current = null;
      }
      if (pingTimer) clearInterval(pingTimer);
      if (flushTimer) clearInterval(flushTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [exchange, wsEnabled]);

  // Clear flash highlights periodically
  useEffect(() => {
    if (Object.keys(priceFlashes).length === 0) return;
    const timer = setTimeout(() => {
      setPriceFlashes({});
    }, 650);
    return () => clearTimeout(timer);
  }, [priceFlashes]);

  // Merge server rows with live WebSocket patches (only applying patches newer than data.asOf)
  // Every timeframe has its own distinct baseline (`row.changePct[tf]`) so live price ticks re-anchor
  // against each timeframe's distinct historical open price rather than applying a uniform delta from 0%.
  const mergedRows = useMemo(() => {
    if (!data || dataExchangeRef.current !== exchange) return [];
    if (Object.keys(livePatches).length === 0) return data.rows;
    const histMap = clientPriceHistoryRef.current;

    return data.rows.map((row) => {
      const patch = livePatches[row.symbol];
      if (!patch || patch.updatedAt <= data.asOf) return row;
      const priceRatio = row.price > 0 ? patch.price / row.price : 1;
      const liveOiUsd = row.oiUsd !== null ? row.oiUsd * priceRatio : null;
      const liveVol1d = patch.amount24 ?? row.volume["1d"];

      const tickDeltaUsd = patch.price - row.price;
      const reanchorPct = (oldPct: number | null): number | null => {
        if (oldPct === null || !Number.isFinite(oldPct) || row.price <= 0) return oldPct;
        const denom = 1 + oldPct / 100;
        if (denom <= 0.01) return oldPct;
        const anchorPrice = row.price / denom;
        return ((patch.price - anchorPrice) / anchorPrice) * 100;
      };
      const liveChg1d = patch.change24hPct ?? reanchorPct(row.changePct["1d"]);

      let chg5mPct = reanchorPct(row.changePct["5m"]);
      let chg5mUsd = row.changeUsd["5m"] !== null ? row.changeUsd["5m"] + tickDeltaUsd : null;
      let chg15mPct = reanchorPct(row.changePct["15m"]);
      let chg15mUsd = row.changeUsd["15m"] !== null ? row.changeUsd["15m"] + tickDeltaUsd : null;
      let chg1hPct = reanchorPct(row.changePct["1h"]);
      let chg1hUsd = row.changeUsd["1h"] !== null ? row.changeUsd["1h"] + tickDeltaUsd : null;
      const symHist = histMap.get(row.symbol);
      if (
        symHist &&
        symHist.length >= 2 &&
        row.hasKlines === false &&
        (chg5mPct === null || chg15mPct === null || chg1hPct === null)
      ) {
        const findHistAnchor = (windowMs: number, maxToleranceMs: number) => {
          const targetTs = patch.updatedAt - windowMs;
          let best: { ts: number; price: number } | null = null;
          let bestDiff = Infinity;
          for (const pt of symHist) {
            const d = Math.abs(pt.ts - targetTs);
            if (d < bestDiff) {
              bestDiff = d;
              best = pt;
            }
          }
          return best && bestDiff <= maxToleranceMs && best.price > 0 ? best.price : null;
        };
        if (chg5mPct === null) {
          const p5 = findHistAnchor(300_000, 15_000);
          if (p5 !== null) {
            chg5mPct = ((patch.price - p5) / p5) * 100;
            chg5mUsd = patch.price - p5;
          }
        }
        if (chg15mPct === null) {
          const p15 = findHistAnchor(900_000, 30_000);
          if (p15 !== null) {
            chg15mPct = ((patch.price - p15) / p15) * 100;
            chg15mUsd = patch.price - p15;
          }
        }
        if (chg1hPct === null) {
          const p1h = findHistAnchor(3_600_000, 60_000);
          if (p1h !== null) {
            chg1hPct = ((patch.price - p1h) / p1h) * 100;
            chg1hUsd = patch.price - p1h;
          }
        }
      }

      return {
        ...row,
        price: patch.price,
        oiUsd: liveOiUsd,
        basisPct: patch.basisPct !== undefined ? patch.basisPct : row.basisPct,
        rangePos24h: patch.rangePos24h !== undefined ? patch.rangePos24h : row.rangePos24h,
        high24Price: patch.high24Price ?? row.high24Price,
        low24Price: patch.low24Price ?? row.low24Price,
        oiToMcapPct: liveOiUsd && row.mcap && row.mcap > 0 ? (liveOiUsd / row.mcap) * 100 : row.oiToMcapPct,
        volToOi: liveOiUsd && liveOiUsd > 0 && liveVol1d ? liveVol1d / liveOiUsd : row.volToOi,
        changePct: {
          ...row.changePct,
          "5m": chg5mPct,
          "15m": chg15mPct,
          "1h": chg1hPct,
          "4h": reanchorPct(row.changePct["4h"]),
          "8h": reanchorPct(row.changePct["8h"]),
          "12h": reanchorPct(row.changePct["12h"]),
          "1d": liveChg1d,
        },
        changeUsd: {
          ...row.changeUsd,
          "5m": chg5mUsd,
          "15m": chg15mUsd,
          "1h": chg1hUsd,
          "4h": row.changeUsd["4h"] !== null ? row.changeUsd["4h"] + tickDeltaUsd : null,
          "8h": row.changeUsd["8h"] !== null ? row.changeUsd["8h"] + tickDeltaUsd : null,
          "12h": row.changeUsd["12h"] !== null ? row.changeUsd["12h"] + tickDeltaUsd : null,
          "1d": row.changeUsd["1d"] !== null ? row.changeUsd["1d"] + tickDeltaUsd : null,
        },
        volume: (() => {
          const volDelta =
            liveVol1d !== null && row.volume["1d"] !== null && liveVol1d > row.volume["1d"]
              ? liveVol1d - row.volume["1d"]
              : 0;
          if (volDelta <= 0) {
            return {
              ...row.volume,
              "1d": liveVol1d,
            };
          }
          return {
            ...row.volume,
            "5m": row.volume["5m"] !== null ? row.volume["5m"] + volDelta : null,
            "15m": row.volume["15m"] !== null ? row.volume["15m"] + volDelta : null,
            "1h": row.volume["1h"] !== null ? row.volume["1h"] + volDelta : null,
            "4h": row.volume["4h"] !== null ? row.volume["4h"] + volDelta : null,
            "8h": row.volume["8h"] !== null ? row.volume["8h"] + volDelta : null,
            "12h": row.volume["12h"] !== null ? row.volume["12h"] + volDelta : null,
            "1d": liveVol1d,
          };
        })(),
      };
    });
  }, [data, exchange, livePatches]);

  const enabledAlertRules = useMemo(() => alertRules.filter((r) => r.enabled), [alertRules]);

  // Live Alert Rule Evaluator (evaluates active rules against mergedRows with 1s scan throttle & per-coin cooldown)
  useEffect(() => {
    if (!enabledAlertRules.length || !mergedRows.length) return;

    const now = Date.now();
    if (now - lastAlertScanAtRef.current < 1_000) return;
    lastAlertScanAtRef.current = now;
    const newEvents: TriggeredAlertEvent[] = [];
    let soundToPlay: AlertConditionRule["sound"] | null = null;

    for (const rule of enabledAlertRules) {
      const label = FILTER_FIELD_OPTIONS.find((f) => f.value === rule.field)?.label ?? rule.field;
      const cmpOp: CompareOp = rule.op === "gt" ? ">" : rule.op === "lt" ? "<" : "abs_gt";
      const requiresVerifiedKlines = isKlineDependentSortKey(rule.field);
      const isLowThresholdRule =
        (rule.field.startsWith("volume:") || rule.field === "mcap" || rule.field === "oiUsd") &&
        (rule.op === "lt" || rule.value < 100_000);
      for (const row of mergedRows) {
        if (!isLowThresholdRule && (row.volume["1d"] ?? 0) < 100_000) continue; // Ignore ultra-illiquid dust
        if (requiresVerifiedKlines && row.hasKlines === false) continue;
        const val = readField(row, rule.field as NumericField);
        if (val === null || !Number.isFinite(val)) continue;
        if (compare(val, cmpOp, rule.value)) {
          const cdKey = `${rule.id}:${exchange}:${row.symbol}`;
          const lastFired = alertCooldownMapRef.current.get(cdKey) ?? 0;
          if (now - lastFired >= (rule.cooldownMs || 180_000)) {
            alertCooldownMapRef.current.set(cdKey, now);
            const formattedVal =
              rule.field.includes("Pct") || rule.field.includes("changePct") || rule.field.includes("oiChangePct")
                ? `${val >= 0 ? "+" : ""}${val.toFixed(2)}%`
                : rule.field === "rvol"
                  ? `${val.toFixed(2)}x`
                  : formatFilterThreshold(rule.field, val);
            newEvents.push({
              id: `${now}-${rule.id}-${row.symbol}`,
              ts: now,
              exchange,
              symbol: row.symbol,
              ruleName: rule.name,
              detail: `${label}: ${formattedVal}`,
              price: row.price,
              isBullish: val >= 0,
            });
            soundToPlay = rule.sound;
            if (newEvents.length >= 6) break;
          }
        }
      }
      if (newEvents.length >= 6) break;
    }

    if (newEvents.length > 0) {
      setAlertEvents((prev) => [...newEvents, ...prev].slice(0, 60));
      if (soundEnabled && soundToPlay) {
        playAlertSound(soundToPlay);
      }
    }
  }, [mergedRows, enabledAlertRules, exchange, soundEnabled]);

  // Available sectors / categories across exchange contracts
  const availableSectors = useMemo(() => {
    if (!data) return [];
    const counts = new Map<string, number>();
    for (const r of data.rows) {
      for (const s of r.sectors ?? []) {
        counts.set(s, (counts.get(s) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 22)
      .map(([sec, count]) => ({ sector: sec, count }));
  }, [data]);

  const { usStockCount, tradFiCount } = useMemo(() => {
    if (!data) return { usStockCount: 0, tradFiCount: 0 };
    let us = 0;
    let tf = 0;
    for (const r of data.rows) {
      if (isUsStockRow(r)) us++;
      if (isTradFiRow(r)) tf++;
    }
    return { usStockCount: us, tradFiCount: tf };
  }, [data]);

  const toggleExcludedSector = (sector: string) => {
    setExcludedSectors((prev) => {
      const next = new Set(prev);
      if (next.has(sector)) next.delete(sector);
      else next.add(sector);
      return next;
    });
  };

  const readSortValue = useCallback(
    (row: Row, key: string): number | string | null => {
      if (key === "symbol") {
        return toDisplaySymbol(exchange, row.symbol);
      }
      if (key === "fundingRate1h") {
        const f1h = row.fundingRate1h ?? row.funding / (row.fundingIntervalHours || 8);
        return Number.isFinite(f1h) ? f1h * 100 : null;
      }
      if (key.includes(":")) {
        const [group, timeframe] = key.split(":") as [GroupKey, string];
        const val = getMetricValue(row, group, timeframe);
        return typeof val === "number" && Number.isFinite(val) ? val : null;
      }
      const val = row[key as CoreKey];
      return typeof val === "number" && Number.isFinite(val) ? val : null;
    },
    [exchange],
  );

  const parsedDraftPrimary = useMemo(() => parseFilterInput(builderValue), [builderValue]);
  const effectiveDraftOp = parsedDraftPrimary?.opOverride ?? builderOp;
  const needsSecondDraftInput =
    effectiveDraftOp === "between" && parsedDraftPrimary?.value2 === undefined;
  const parsedDraftSecondary = useMemo(
    () =>
      effectiveDraftOp === "between"
        ? parsedDraftPrimary?.value2 !== undefined
          ? { value: parsedDraftPrimary.value2 }
          : parseFilterInput(builderValue2)
        : null,
    [effectiveDraftOp, parsedDraftPrimary, builderValue2],
  );

  const liveDraftFilter = useMemo<ManualFilter | null>(() => {
    if (!parsedDraftPrimary) return null;
    if (effectiveDraftOp === "between") {
      const v2 = parsedDraftSecondary?.value;
      if (v2 === undefined || !Number.isFinite(v2)) return null;
      return {
        id: "__live_draft__",
        field: builderField,
        op: "between",
        value: parsedDraftPrimary.value,
        value2: v2,
      };
    }
    return {
      id: "__live_draft__",
      field: builderField,
      op: effectiveDraftOp,
      value: parsedDraftPrimary.value,
    };
  }, [builderField, effectiveDraftOp, parsedDraftPrimary, parsedDraftSecondary]);

  const effectiveManualFilters = useMemo<ManualFilter[]>(() => {
    if (!liveDraftFilter) return manualFilters;
    const duplicate = manualFilters.some(
      (f) =>
        f.field === liveDraftFilter.field &&
        f.op === liveDraftFilter.op &&
        Math.abs(f.value - liveDraftFilter.value) < 1e-9 &&
        (f.value2 ?? undefined) === (liveDraftFilter.value2 ?? undefined),
    );
    return duplicate ? manualFilters : [...manualFilters, liveDraftFilter];
  }, [manualFilters, liveDraftFilter]);

  const visibleColumns = useMemo(() => {
    const activeFilterFields = new Set<string>(effectiveManualFilters.map((f) => f.field));
    const core = CORE_COLUMNS.filter((c) => visible.has(c.key) || activeFilterFields.has(c.key));
    const metrics = ALL_METRIC_COLUMNS.filter((c) => visible.has(c.key) || activeFilterFields.has(c.key));
    return [...core, ...metrics];
  }, [visible, effectiveManualFilters]);

  // Compute filtered & sorted symbol order:
  // - On explicit sort/filter changes or server data updates, filter & sort live `mergedRows` so sorting by CHG % immediately reflects live values.
  // - During passive 450ms WebSocket ticks or when an inline dropdown chart is open during a background poll, lock the current row order so rows do not jump under the user's cursor.
  const sortedSymbolOrder = useMemo(() => {
    if (!data || dataExchangeRef.current !== exchange) return [];

    const sortFilterKey = JSON.stringify({
      exchange,
      q: query.trim(),
      exSym: excludedSymbolsInput,
      exKw: excludedKeywordsInput,
      sec: selectedSector,
      exSec: [...excludedSectors],
      hideUsStocks,
      hideAllTradFi,
      scopeMode,
      enabledPresets,
      presetThresholds,
      effectiveManualFilters,
      sortBy,
      sortDir,
      watchOnly,
      pinWatchedFirst,
      wl: pinWatchedFirst || watchOnly ? [...watchlistKeys] : [],
    });

    const isExplicitSortOrFilterChange =
      sortFilterKey !== lastSortFilterKeyRef.current || userSortTriggerRef.current;
    const isServerDataUpdate = data !== lastSortedDataRef.current;
    const isDropdownOpen = dockMode === "dropdown" && Boolean(selectedSymbol);
    const shouldResortAfterDropdownClose = !isDropdownOpen && wasDropdownLockedRef.current;

    if (
      !isExplicitSortOrFilterChange &&
      !isServerDataUpdate &&
      !shouldResortAfterDropdownClose &&
      stableSortedSymbolsRef.current.length > 0
    ) {
      return stableSortedSymbolsRef.current;
    }

    const baseRows = mergedRows.length > 0 ? mergedRows : data.rows;
    if (!baseRows.length) return [];
    let out = baseRows;

    const searching = query.trim().length > 0;
    const bypassActiveVolumeFloor =
      searching ||
      watchOnly ||
      enabledPresets.zeroFee ||
      enabledPresets.newHot ||
      selectedSector !== "all" ||
      effectiveManualFilters.length > 0;

    if (scopeMode === "active" && !bypassActiveVolumeFloor) {
      out = out.filter((r) => (r.volume["1d"] ?? 0) >= 25_000 || (selectedSymbol !== null && r.symbol === selectedSymbol));
    }

    const excludedSymbols = new Set(
      excludedSymbolsInput
        .split(",")
        .map((x) => x.trim().toUpperCase())
        .filter(Boolean)
        .map((x) => normalizeInputToExchangeSymbol(exchange, x)),
    );
    const excludedKeywords = excludedKeywordsInput
      .split(",")
      .map((x) => x.trim().toUpperCase())
      .filter(Boolean);

    const hasKlineMetrics = (r: Row) => r.hasKlines !== false || r.changePct["12h"] !== null;

    out = out.filter((r) => {
      if (excludedSymbols.has(r.symbol)) return false;
      if (excludedKeywords.some((k) => r.symbol.includes(k))) return false;
      if (hideAllTradFi && isTradFiRow(r)) return false;
      if (hideUsStocks && isUsStockRow(r)) return false;
      if (excludedSectors.size > 0 && (r.sectors ?? []).some((s) => excludedSectors.has(s))) return false;
      if (searching && !r.symbol.toLowerCase().includes(query.trim().toLowerCase())) return false;
      if (selectedSymbol && r.symbol === selectedSymbol && !searching && effectiveManualFilters.length === 0) return true;
      if (watchOnly && !watchlistKeys.has(toWatchKey(exchange, r.symbol))) return false;
      if (selectedSector !== "all" && !(r.sectors ?? []).includes(selectedSector)) return false;

      if (enabledPresets.pumpAlert) {
        if (!hasKlineMetrics(r)) return false;
        const c5 = r.changePct["5m"] ?? -Infinity;
        const c15 = r.changePct["15m"] ?? -Infinity;
        const rv = r.rvol ?? 0;
        if (!((c5 >= 1.2 || c15 >= 2.0) && rv >= 1.1)) return false;
      }
      if (enabledPresets.oiSpike) {
        if (!hasKlineMetrics(r)) return false;
        const oi5 = r.oiChangePct["5m"] ?? -Infinity;
        const oi15 = r.oiChangePct["15m"] ?? -Infinity;
        const oi1h = r.oiChangePct["1h"] ?? -Infinity;
        if (Math.max(oi5, oi15, oi1h) <= presetThresholds.oiSpike) return false;
      }
      if (enabledPresets.shortSqueeze) {
        const fundPct = (r.funding ?? 0) * 100;
        const basis = r.basisPct ?? 0;
        const c5 = r.changePct["5m"] ?? -Infinity;
        const c15 = r.changePct["15m"] ?? -Infinity;
        const c1h = r.changePct["1h"] ?? r.changePct["1d"] ?? -Infinity;
        if (!((fundPct <= -0.015 || basis <= -0.15) && (c5 > 0.3 || c15 > 0.5 || c1h > 0.5))) return false;
      }
      if (enabledPresets.highVolume) {
        if (!hasKlineMetrics(r)) return false;
        const rvolThreshold = presetThresholds.highVolume > 500 ? 2 : presetThresholds.highVolume;
        if (!compare(r.rvol, ">", rvolThreshold)) return false;
      }
      if (enabledPresets.bigMovers) {
        if (!hasKlineMetrics(r)) return false;
        if (
          !compare(
            Math.max(
              Math.abs(r.changePct["5m"] ?? 0),
              Math.abs(r.changePct["15m"] ?? 0),
              Math.abs(r.changePct["1h"] ?? 0),
            ),
            ">",
            presetThresholds.bigMovers,
          )
        ) {
          return false;
        }
      }
      if (enabledPresets.highFunding) {
        const cycleFundPct = Math.abs((r.funding ?? 0) * 100);
        const f1hPct = Math.abs((r.fundingRate1h ?? r.funding / (r.fundingIntervalHours || 8)) * 100);
        if (!compare(Math.max(cycleFundPct, f1hPct * 8), ">", presetThresholds.highFunding)) {
          return false;
        }
      }
      if (enabledPresets.zeroFee && !(r.isZeroFee || (r.sectors ?? []).includes("0fees"))) return false;
      if (enabledPresets.newHot && !(r.isNew || r.isHot || (r.sectors ?? []).includes("contract-new"))) return false;

      for (const f of effectiveManualFilters) {
        const value = readField(r, f.field);
        if (!compare(value, f.op, f.value, f.value2)) return false;
      }
      return true;
    });

    // When an inline dropdown chart is open and a background poll or on-demand kline enrichment arrives,
    // lock the current row order so the open chart does not jump to a different row index under the user.
    if (
      !isExplicitSortOrFilterChange &&
      dockMode === "dropdown" &&
      selectedSymbol &&
      stableSortedSymbolsRef.current.length > 0 &&
      stableSortedSymbolsRef.current.includes(selectedSymbol)
    ) {
      lastSortedDataRef.current = data;
      wasDropdownLockedRef.current = true;
      const allowedSet = new Set(out.map((r) => r.symbol));
      const preserved = stableSortedSymbolsRef.current.filter((sym) => allowedSet.has(sym));
      const preservedSet = new Set(preserved);
      for (const r of out) {
        if (!preservedSet.has(r.symbol)) {
          preserved.push(r.symbol);
        }
      }
      stableSortedSymbolsRef.current = preserved;
      return preserved;
    }

    const preferVerifiedKlines =
      isKlineDependentSortKey(sortBy) ||
      effectiveManualFilters.some((f) => isKlineDependentSortKey(f.field));

    const sorted = [...out].sort((a, b) => {
      if (pinWatchedFirst) {
        const aPinned = watchlistKeys.has(toWatchKey(exchange, a.symbol));
        const bPinned = watchlistKeys.has(toWatchKey(exchange, b.symbol));
        if (aPinned !== bPinned) return aPinned ? -1 : 1;
      }

      if (preferVerifiedKlines) {
        const aHasKlines = hasKlineMetrics(a);
        const bHasKlines = hasKlineMetrics(b);
        if (aHasKlines !== bHasKlines) return aHasKlines ? -1 : 1;
      }

      const av = readSortValue(a, sortBy);
      const bv = readSortValue(b, sortBy);

      if (av === null && bv === null) {
        return (b.volume["1d"] ?? 0) - (a.volume["1d"] ?? 0) || a.symbol.localeCompare(b.symbol);
      }
      if (av === null) return 1;
      if (bv === null) return -1;

      if (typeof av === "string" && typeof bv === "string") {
        const cmp = av.localeCompare(bv, undefined, { numeric: true, sensitivity: "base" });
        return sortDir === "desc" ? -cmp : cmp;
      }

      const an = Number(av);
      const bn = Number(bv);
      if (an !== bn) {
        return sortDir === "desc" ? bn - an : an - bn;
      }
      return (b.volume["1d"] ?? 0) - (a.volume["1d"] ?? 0) || a.symbol.localeCompare(b.symbol);
    });

    const nextOrder = sorted.map((r) => r.symbol);
    stableSortedSymbolsRef.current = nextOrder;
    lastSortFilterKeyRef.current = sortFilterKey;
    lastSortedDataRef.current = data;
    wasDropdownLockedRef.current = false;
    userSortTriggerRef.current = false;
    return nextOrder;
  }, [
    data,
    mergedRows,
    query,
    excludedSymbolsInput,
    excludedKeywordsInput,
    selectedSector,
    excludedSectors,
    hideUsStocks,
    hideAllTradFi,
    scopeMode,
    enabledPresets,
    presetThresholds,
    effectiveManualFilters,
    sortBy,
    sortDir,
    watchOnly,
    pinWatchedFirst,
    watchlistKeys,
    exchange,
    readSortValue,
    dockMode,
    selectedSymbol,
  ]);

  // Dynamically subscribe newly visible top symbols on Bybit WebSocket when sort/filter order changes
  useEffect(() => {
    if (exchange !== "bybit" || !wsConnected) return;
    const ws = bybitWsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const topSyms = sortedSymbolOrder.slice(0, 120);
    const newSyms = topSyms.filter((s) => !bybitSubscribedRef.current.has(s));
    if (newSyms.length === 0) return;
    for (const s of newSyms) {
      bybitSubscribedRef.current.add(s);
    }
    for (let i = 0; i < newSyms.length; i += 10) {
      const chunk = newSyms.slice(i, i + 10);
      ws.send(JSON.stringify({ op: "subscribe", args: chunk.map((s) => `tickers.${s}`) }));
    }
  }, [exchange, sortedSymbolOrder, wsConnected]);

  const rows = useMemo(() => {
    if (!mergedRows.length || !sortedSymbolOrder.length) return [];
    const bySymbol = new Map<string, Row>();
    for (const r of mergedRows) {
      bySymbol.set(r.symbol, r);
    }
    const result: Row[] = [];
    for (const sym of sortedSymbolOrder) {
      const r = bySymbol.get(sym);
      if (r) result.push(r);
    }
    return result;
  }, [mergedRows, sortedSymbolOrder]);

  const latestSelectionOrderRef = useRef<{
    dockMode: DockMode;
    selectedSymbol: string | null;
    sortedSymbolOrder: string[];
  }>({
    dockMode,
    selectedSymbol,
    sortedSymbolOrder,
  });
  latestSelectionOrderRef.current = {
    dockMode,
    selectedSymbol,
    sortedSymbolOrder,
  };

  const selectedRow = useMemo(
    () =>
      selectedSymbol
        ? (rows.find((r) => r.symbol === selectedSymbol) ?? mergedRows.find((r) => r.symbol === selectedSymbol) ?? null)
        : null,
    [rows, mergedRows, selectedSymbol],
  );

  // Real-time Exchange Market Pulse & Breadth Strip
  const marketPulse = useMemo(() => {
    if (!mergedRows.length) return null;
    let totalVol24h = 0;
    let totalOiUsd = 0;
    let bullCount = 0;
    let bearCount = 0;
    let fundingSum = 0;
    let fundingCount = 0;
    let top5mGainer: Row | null = null;
    let top5mLoser: Row | null = null;
    let top15mOiSpike: Row | null = null;

    for (const r of mergedRows) {
      const v24 = r.volume["1d"] ?? 0;
      totalVol24h += v24;
      if (r.oiUsd && Number.isFinite(r.oiUsd)) totalOiUsd += r.oiUsd;
      const c1d = r.changePct["1d"] ?? 0;
      if (c1d > 0) bullCount += 1;
      else if (c1d < 0) bearCount += 1;

      const f1h = r.fundingRate1h ?? r.funding / (r.fundingIntervalHours || 8);
      if (Number.isFinite(f1h)) {
        fundingSum += f1h;
        fundingCount += 1;
      }

      if (v24 >= 100_000 && (r.hasKlines !== false || r.changePct["12h"] !== null)) {
        const c5m = r.changePct["5m"];
        if (c5m !== null && Number.isFinite(c5m)) {
          if (!top5mGainer || c5m > (top5mGainer.changePct["5m"] ?? -Infinity)) top5mGainer = r;
          if (!top5mLoser || c5m < (top5mLoser.changePct["5m"] ?? Infinity)) top5mLoser = r;
        }
        const oi15 = r.oiChangePct["15m"];
        if (oi15 !== null && Number.isFinite(oi15)) {
          if (!top15mOiSpike || oi15 > (top15mOiSpike.oiChangePct["15m"] ?? -Infinity)) top15mOiSpike = r;
        }
      }
    }

    const totalActive = bullCount + bearCount || 1;
    const bullPct = Math.round((bullCount / totalActive) * 100);
    const avgFunding1h = fundingCount > 0 ? fundingSum / fundingCount : 0;

    return {
      totalVol24h,
      totalOiUsd,
      bullCount,
      bearCount,
      bullPct,
      avgFunding1h,
      top5mGainer,
      top5mLoser,
      top15mOiSpike,
    };
  }, [mergedRows]);

  const applyTimeframeFocus = (tf: string) => {
    setActiveTfFocus(tf);
    prePresetVisibleRef.current = null;
    if (tf === "default") {
      setShowSparkline(true);
      setVisible(new Set(COLUMN_PRESETS.orionDefault));
      return;
    }
    if (tf === "all") {
      setShowSparkline(true);
      setVisible(new Set([...CORE_COLUMNS.map((c) => c.key), ...ALL_METRIC_COLUMNS.map((c) => c.key)]));
      return;
    }
    // Focus on a single timeframe (5m, 15m, 1h, 4h, 8h, 12h, 1d) across all metric groups + core columns
    const cols = new Set<string>([
      "symbol",
      "price",
      `changePct:${tf}`,
      `oiChangePct:${tf}`,
      `volume:${tf}`,
      `cvd:${tf}`,
      `volChangePct:${tf}`,
      `volatility:${tf}`,
      `trades:${tf}`,
      `btcCorr:${tf}`,
      "oiUsd",
      "rvol",
      "fundingRate1h",
      "mcap",
    ]);
    userSortTriggerRef.current = true;
    setVisible(cols);
    setSortBy(`changePct:${tf}`);
    setSortDir("desc");
  };

  const activeDropdownSizeKey = `${dropdownHeightMode}:${showChartMatrix ? 1 : 0}:${tableViewport.height}`;

  const getVirtualRowKey = useCallback(
    (index: number) => {
      const sym = rows[index]?.symbol ?? String(index);
      if (dockMode === "dropdown" && selectedSymbol && sym === selectedSymbol) {
        return `${sym}::open::${activeDropdownSizeKey}`;
      }
      return sym;
    },
    [rows, dockMode, selectedSymbol, activeDropdownSizeKey],
  );

  const estimateVirtualRowSize = useCallback(
    (index: number) => {
      if (dockMode === "dropdown" && selectedSymbol && rows[index]?.symbol === selectedSymbol) {
        const ch =
          dropdownHeightMode === "tall"
            ? Math.max(540, Math.round((tableViewport.height || 760) * 0.82))
            : dropdownHeightMode === "medium"
              ? Math.max(440, Math.round((tableViewport.height || 720) * 0.65))
              : Math.max(320, Math.min(740, (tableViewport.height || 720) - (showChartMatrix ? 336 : 210)));
        return ROW_HEIGHT + ch + (showChartMatrix ? 290 : 140);
      }
      return ROW_HEIGHT;
    },
    [dockMode, selectedSymbol, rows, dropdownHeightMode, tableViewport.height, showChartMatrix],
  );

  const extractVirtualRange = useCallback(
    (range: Range) => {
      const next = defaultRangeExtractor(range);
      if (dockMode === "dropdown" && selectedSymbol) {
        const selIdx = rows.findIndex((r) => r.symbol === selectedSymbol);
        if (selIdx >= 0 && !next.includes(selIdx)) {
          next.push(selIdx);
          next.sort((a, b) => a - b);
        }
      }
      return next;
    },
    [dockMode, selectedSymbol, rows],
  );

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => tableBodyRef.current,
    getItemKey: getVirtualRowKey,
    estimateSize: estimateVirtualRowSize,
    rangeExtractor: extractVirtualRange,
    overscan: 14,
  });
  rowVirtualizer.shouldAdjustScrollPositionOnItemSizeChange = () => false;

  // Keep scroll position at the top (scrollTop = 0) when filters or sort change, even if a dropdown chart is open
  useEffect(() => {
    if (!tableBodyRef.current) return;
    rowVirtualizer.scrollToOffset(0, { align: "start", behavior: "auto" });
    tableBodyRef.current.scrollTop = 0;
    const raf = window.requestAnimationFrame(() => {
      if (tableBodyRef.current) {
        rowVirtualizer.scrollToOffset(0, { align: "start", behavior: "auto" });
        tableBodyRef.current.scrollTop = 0;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [
    query,
    excludedSymbolsInput,
    excludedKeywordsInput,
    selectedSector,
    excludedSectors,
    hideUsStocks,
    hideAllTradFi,
    scopeMode,
    enabledPresets,
    presetThresholds,
    effectiveManualFilters,
    sortBy,
    sortDir,
    rowVirtualizer,
  ]);

  const virtualItems = rowVirtualizer.getVirtualItems();
  const virtualRangeKey =
    virtualItems.length > 0
      ? `${virtualItems[0].index}-${virtualItems[virtualItems.length - 1].index}`
      : "0-0";

  const activeSortHydrationKey = `${exchange}:${sortBy}:${sortDir}:${JSON.stringify(enabledPresets)}:${effectiveManualFilters.length}`;

  // Paced sequential multi-wave delta hydrator:
  // 1. Hydrates currently visible viewport rows (0ms delay if rate-limit window is open, or 1.85s paced wave).
  // 2. Hydrates the top 90 active rows in 17-symbol partial=1 delta waves (~20 KB each) and stops completely once hydrated.
  // 3. When sorting/filtering by any sub-24h column (5m, 15m, 1h, 4h, 8h, 12h, Vol, OI CHG, RVOL, Trades, CVD, Corr),
  //    also hydrates the first 34 un-enriched candidate rows beyond the preferVerifiedKlines partition so true top movers surface immediately.
  useEffect(() => {
    if (!rows.length || !isClientActiveForPolling()) return;
    if (inFlightDeltaRef.current) return;

    const now = Date.now();
    const maxBatch = exchange === "mexc" ? 17 : 22;
    const candidateSymbols = new Set<string>();
    const candidateRows: Row[] = [];
    let viewportNeedsHydration = false;

    const isEligible = (r: Row | undefined) => {
      if (!r || r.hasKlines !== false || candidateSymbols.has(r.symbol)) return false;
      const lastReq = requestedKlinesRef.current.get(r.symbol) ?? 0;
      return now - lastReq > 90_000;
    };

    // Priority 1: Visible viewport rows
    for (const vItem of rowVirtualizer.getVirtualItems()) {
      const r = rows[vItem.index];
      if (isEligible(r)) {
        candidateSymbols.add(r.symbol);
        candidateRows.push(r);
        viewportNeedsHydration = true;
      }
    }

    // Priority 2: Top 90 rows of the active table
    for (const r of rows.slice(0, 90)) {
      if (isEligible(r)) {
        candidateSymbols.add(r.symbol);
        candidateRows.push(r);
      }
    }

    // Priority 3: When sorted/filtered by a kline-dependent metric (5m, 15m, 1h, 4h, 8h, 12h, etc.),
    // preferVerifiedKlines places existing hasKlines:true rows first, so the #1 un-enriched mover for the new sort
    // may sit just after index 90. Hydrate up to 34 un-enriched top candidates for each distinct sort/filter selection.
    const alreadyHydratedForSort = sortHydrationCountByKeyRef.current.get(activeSortHydrationKey) ?? 0;
    if (alreadyHydratedForSort < 34) {
      let addedFromSortTail = 0;
      for (const r of rows) {
        if (isEligible(r)) {
          candidateSymbols.add(r.symbol);
          candidateRows.push(r);
          addedFromSortTail++;
          if (addedFromSortTail >= 34 - alreadyHydratedForSort) break;
        }
      }
    }

    const missingTop = candidateRows.slice(0, maxBatch).map((r) => r.symbol);
    if (missingTop.length === 0) return;

    const minWaveGapMs = exchange === "mexc" ? 1_850 : 550;
    const elapsedSinceLastWave = now - lastKlineWaveAtRef.current;
    const delayMs =
      viewportNeedsHydration && elapsedSinceLastWave >= minWaveGapMs
        ? 15
        : Math.max(25, minWaveGapMs - elapsedSinceLastWave);

    const timer = setTimeout(() => {
      if (inFlightDeltaRef.current || !isClientActiveForPolling()) return;
      const fireNow = Date.now();
      for (const sym of missingTop) {
        requestedKlinesRef.current.set(sym, fireNow);
      }
      sortHydrationCountByKeyRef.current.set(
        activeSortHydrationKey,
        (sortHydrationCountByKeyRef.current.get(activeSortHydrationKey) ?? 0) + missingTop.length,
      );
      void fetchScreenerData(missingTop);
    }, delayMs);

    return () => clearTimeout(timer);
  }, [
    exchange,
    rows,
    virtualRangeKey,
    activeSortHydrationKey,
    rowVirtualizer,
    fetchScreenerData,
    isClientActiveForPolling,
  ]);

  // Measure the open inline dropdown row directly so itemSizeCache always matches its exact expanded DOM height
  // even while smooth scrolling is in progress, while collapsed rows always use their exact ROW_HEIGHT (37px).
  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      const container = tableBodyRef.current;
      if (!container) return;
      const openNode = container.querySelector<HTMLElement>('[data-inline-dropdown="true"]');
      if (openNode) {
        rowVirtualizer.measureElement(openNode);
        const idx = Number(openNode.getAttribute("data-index"));
        if (Number.isFinite(idx) && idx >= 0 && openNode.offsetHeight > ROW_HEIGHT) {
          rowVirtualizer.resizeItem(idx, openNode.offsetHeight);
        }
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [selectedSymbol, dockMode, showChartMatrix, dropdownHeightMode, tableViewport.height, rows, rowVirtualizer]);

  // Track exact visible width and height of the table scroll viewport
  useEffect(() => {
    const el = tableBodyRef.current;
    if (!el) return;
    const updateViewport = () => {
      setTableViewport({
        width: el.clientWidth,
        height: el.clientHeight,
      });
    };
    updateViewport();
    const ro = new ResizeObserver(updateViewport);
    ro.observe(el);
    window.addEventListener("resize", updateViewport);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", updateViewport);
    };
  }, [data, loading, visibleColumns.length, showSparkline]);

  // Keyboard shortcuts (`/` or `Cmd/Ctrl+K` to focus search, `Escape` to close modals/drawers/chart, `↑`/`↓` to step rows)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || target?.isContentEditable) {
        if (e.key === "Escape") {
          target?.blur();
        }
        return;
      }

      if (
        (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) ||
        ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")
      ) {
        if (showFilters || showColumns || showAlerts) return;
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (e.key === "Escape") {
        if (showFilters) {
          e.preventDefault();
          setShowFilters(false);
          return;
        }
        if (showColumns) {
          e.preventDefault();
          setShowColumns(false);
          return;
        }
        if (showAlerts) {
          e.preventDefault();
          setShowAlerts(false);
          return;
        }
        if (selectedSymbol) {
          e.preventDefault();
          setSelectedSymbol(null);
          return;
        }
      }

      if (!rows.length || !selectedSymbol) return;

      if (e.key === "ArrowDown" || e.key === "j") {
        e.preventDefault();
        const idx = rows.findIndex((r) => r.symbol === selectedSymbol);
        const nextIdx = Math.min(rows.length - 1, idx + 1);
        if (rows[nextIdx]) {
          setSelectedSymbol(rows[nextIdx].symbol);
          rowVirtualizer.scrollToIndex(nextIdx, { align: "auto" });
        }
      } else if (e.key === "ArrowUp" || e.key === "k") {
        e.preventDefault();
        const idx = rows.findIndex((r) => r.symbol === selectedSymbol);
        const prevIdx = Math.max(0, idx - 1);
        if (rows[prevIdx]) {
          setSelectedSymbol(rows[prevIdx].symbol);
          rowVirtualizer.scrollToIndex(prevIdx, { align: "auto" });
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [rows, selectedSymbol, rowVirtualizer, showFilters, showColumns, showAlerts]);

  const tv = useMemo(() => {
    if (!selectedSymbol) return null;
    const base = toDisplaySymbol(exchange, selectedSymbol);
    if (tvFeedOverride === "mexc_spot") {
      return { prefix: "MEXC", symbol: `${base}USDT` };
    }
    if (tvFeedOverride === "bybit") {
      return { prefix: "BYBIT", symbol: `${base}USDT.P` };
    }
    if (tvFeedOverride === "binance") {
      return { prefix: "BINANCE", symbol: `${base}USDT.P` };
    }
    return toTradingViewSymbol(exchange, selectedSymbol);
  }, [exchange, selectedSymbol, tvFeedOverride]);

  const chartSrc = useMemo(() => {
    if (!tv) return "";
    const studyParams = Array.from(tvStudies)
      .map((s) => (s === "MA36" || s === "MA60" ? "MASimple@tv-basicstudies" : s))
      .map((s) => `&studies=${encodeURIComponent(s)}`)
      .join("");
    const sideToolbar = tvShowDrawingTools ? "0" : "1";
    return `https://s.tradingview.com/widgetembed/?symbol=${encodeURIComponent(`${tv.prefix}:${tv.symbol}`)}&interval=${tvInterval}&hidesidetoolbar=${sideToolbar}&symboledit=1&saveimage=0&toolbarbg=090b10&theme=dark&style=${tvStyle}&locale=en${studyParams}`;
  }, [tv, tvInterval, tvStyle, tvStudies, tvShowDrawingTools]);

  const toggleTvStudy = (studyId: string) => {
    setTvStudies((prev) => {
      const next = new Set(prev);
      if (next.has(studyId)) next.delete(studyId);
      else next.add(studyId);
      return next;
    });
  };

  const stepSelectedSymbol = (delta: -1 | 1) => {
    if (!rows.length || !selectedSymbol) return;
    const idx = rows.findIndex((r) => r.symbol === selectedSymbol);
    if (idx === -1) return;
    const nextIdx = Math.max(0, Math.min(rows.length - 1, idx + delta));
    if (rows[nextIdx]) {
      setSelectedSymbol(rows[nextIdx].symbol);
      if (dockMode === "dropdown" && tableBodyRef.current) {
        const targetTop = Math.max(0, nextIdx * ROW_HEIGHT - ROW_HEIGHT);
        window.requestAnimationFrame(() => {
          tableBodyRef.current?.scrollTo({ top: targetTop, behavior: "smooth" });
        });
      } else {
        rowVirtualizer.scrollToIndex(nextIdx, { align: "auto" });
      }
    }
  };

  const toggleColumn = (key: string) => {
    setVisible((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      if (prePresetVisibleRef.current) {
        if (next.has(key)) prePresetVisibleRef.current.add(key);
        else prePresetVisibleRef.current.delete(key);
      }
      return next;
    });
  };

  const applyColumnPreset = (preset: ColumnPresetId) => {
    prePresetVisibleRef.current = null;
    if (preset === "all") {
      setShowSparkline(true);
      setVisible(new Set([...CORE_COLUMNS.map((c) => c.key), ...ALL_METRIC_COLUMNS.map((c) => c.key)]));
    } else if (preset === "coreOnly") {
      setShowSparkline(false);
      setVisible(new Set(COLUMN_PRESETS.coreOnly));
    } else {
      if (preset === "orionDefault") setShowSparkline(true);
      setVisible(new Set(COLUMN_PRESETS[preset]));
    }
  };

  const groupAllOn = (groupKey: string) =>
    ALL_METRIC_COLUMNS.filter((c) => c.type === "metric" && c.group === groupKey).every((c) => visible.has(c.key));

  const toggleGroup = (group: GroupKey, on: boolean) => {
    setVisible((prev) => {
      const next = new Set(prev);
      for (const col of ALL_METRIC_COLUMNS) {
        if (col.type === "metric" && col.group === group) {
          if (on) {
            next.add(col.key);
            prePresetVisibleRef.current?.add(col.key);
          } else {
            next.delete(col.key);
            prePresetVisibleRef.current?.delete(col.key);
          }
        }
      }
      return next;
    });
  };

  const handleSort = (key: string, explicitDir?: "asc" | "desc") => {
    userSortTriggerRef.current = true;
    setVisible((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });

    if (tableBodyRef.current) {
      rowVirtualizer.scrollToOffset(0, { align: "start", behavior: "auto" });
      tableBodyRef.current.scrollTop = 0;
    }

    if (explicitDir) {
      setSortBy(key);
      setSortDir(explicitDir);
      return;
    }

    if (sortBy === key) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortBy(key);
      setSortDir(key === "symbol" ? "asc" : "desc");
    }
  };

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

  const togglePreset = (presetId: PresetId) => {
    const turningOn = !enabledPresets[presetId];
    const nextPresets = { ...enabledPresets, [presetId]: turningOn };
    setEnabledPresets(nextPresets);
    userSortTriggerRef.current = true;

    const sortOverridingPresets: PresetId[] = [
      "highVolume",
      "oiSpike",
      "pumpAlert",
      "bigMovers",
      "highFunding",
      "shortSqueeze",
    ];

    if (!turningOn) {
      const anyRemainingSortPreset = sortOverridingPresets.some((id) => nextPresets[id]);
      if (prePresetVisibleRef.current) {
        const baseVisible = new Set(prePresetVisibleRef.current);
        for (const id of sortOverridingPresets) {
          if (nextPresets[id]) {
            for (const colKey of getColumnsAddedByPreset(id)) {
              baseVisible.add(colKey);
            }
          }
        }
        setVisible(baseVisible);
        if (!anyRemainingSortPreset) {
          prePresetVisibleRef.current = null;
        }
      }
      if (!anyRemainingSortPreset && prePresetSortRef.current) {
        setSortBy(prePresetSortRef.current.sortBy);
        setSortDir(prePresetSortRef.current.sortDir);
        prePresetSortRef.current = null;
      }
      return;
    }

    if (sortOverridingPresets.includes(presetId)) {
      if (!prePresetSortRef.current) {
        prePresetSortRef.current = { sortBy, sortDir };
      }
      if (!prePresetVisibleRef.current) {
        prePresetVisibleRef.current = new Set(visible);
      }
    }

    const addedCols = getColumnsAddedByPreset(presetId);
    if (addedCols.length > 0) {
      setVisible((prev) => {
        const next = new Set(prev);
        for (const colKey of addedCols) {
          next.add(colKey);
        }
        return next;
      });
    }

    if (presetId === "highVolume") {
      setSortBy("rvol");
      setSortDir("desc");
    } else if (presetId === "oiSpike") {
      setSortBy("oiChangePct:15m");
      setSortDir("desc");
    } else if (presetId === "pumpAlert") {
      setSortBy("changePct:5m");
      setSortDir("desc");
    } else if (presetId === "bigMovers") {
      setSortBy("changePct:15m");
      setSortDir("desc");
    } else if (presetId === "highFunding") {
      setSortBy("fundingRate1h");
      setSortDir("desc");
    } else if (presetId === "shortSqueeze") {
      setSortBy("fundingRate1h");
      setSortDir("asc");
    }
  };

  const addManualFilter = () => {
    const parsed1 = parseFilterInput(builderValue);
    if (!parsed1) return;
    const effectiveOp = parsed1.opOverride ?? builderOp;
    let parsed2: number | undefined;
    if (effectiveOp === "between") {
      parsed2 =
        parsed1.value2 !== undefined ? parsed1.value2 : parseFilterInput(builderValue2)?.value;
      if (parsed2 === undefined || !Number.isFinite(parsed2)) return;
    }
    const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    setManualFilters((prev) => {
      const filteredPrev = prev.filter(
        (f) =>
          !(
            f.field === builderField &&
            f.op === effectiveOp &&
            Math.abs(f.value - parsed1.value) < 1e-9 &&
            (f.value2 ?? undefined) === (parsed2 ?? undefined)
          ),
      );
      return [
        ...filteredPrev,
        {
          id,
          field: builderField,
          op: effectiveOp,
          value: parsed1.value,
          value2: parsed2,
        },
      ];
    });
    setVisible((prev) => {
      if (prev.has(builderField)) return prev;
      const next = new Set(prev);
      next.add(builderField);
      return next;
    });
    setBuilderValue("");
    setBuilderValue2("");
  };

  const applyQuickManualRule = (field: NumericField, op: CompareOp, rawValue: string) => {
    const parsed = parseFilterInput(rawValue);
    if (!parsed) return;
    const effectiveOp = parsed.opOverride ?? op;
    const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    setBuilderField(field);
    setBuilderOp(effectiveOp);
    setBuilderValue("");
    setBuilderValue2("");
    setManualFilters((prev) => {
      const withoutSameFieldOp = prev.filter((f) => !(f.field === field && f.op === effectiveOp));
      return [
        ...withoutSameFieldOp,
        {
          id,
          field,
          op: effectiveOp,
          value: parsed.value,
          value2: parsed.value2,
        },
      ];
    });
    setVisible((prev) => {
      if (prev.has(field)) return prev;
      const next = new Set(prev);
      next.add(field);
      return next;
    });
  };

  const editManualFilter = (f: ManualFilter) => {
    const toShorthand = (n: number): string => {
      const abs = Math.abs(n);
      const sign = n < 0 ? "-" : "";
      if (abs >= 1_000_000_000 && abs % 1_000_000 === 0) return `${sign}${abs / 1_000_000_000}b`;
      if (abs >= 1_000_000 && abs % 1_000 === 0) return `${sign}${abs / 1_000_000}m`;
      if (abs >= 1_000 && abs % 100 === 0) return `${sign}${abs / 1_000}k`;
      return String(n);
    };
    setBuilderField(f.field);
    setBuilderOp(f.op);
    setBuilderValue(toShorthand(f.value));
    setBuilderValue2(f.value2 !== undefined ? toShorthand(f.value2) : "");
    setManualFilters((prev) => prev.filter((x) => x.id !== f.id));
  };

  const saveCurrentFilterPreset = () => {
    const name = newPresetName.trim();
    if (!name) return;
    const rulesToSave = effectiveManualFilters.map((f, idx) => ({
      ...f,
      id: f.id === "__live_draft__" ? `${Date.now()}-${idx}` : f.id,
    }));
    const preset: SavedFilterPreset = {
      id: `${Date.now()}`,
      name,
      filters: rulesToSave,
    };
    setSavedFilterPresets((prev) => [...prev, preset]);
    setNewPresetName("");
  };

  const applySavedFilterPreset = (preset: SavedFilterPreset) => {
    setBuilderValue("");
    setBuilderValue2("");
    setManualFilters([...(preset.filters ?? [])]);
  };

  const deleteSavedFilterPreset = (id: string) => {
    setSavedFilterPresets((prev) => prev.filter((p) => p.id !== id));
  };

  const clearAllFilters = () => {
    setQuery("");
    setExcludedSymbolsInput("");
    setExcludedKeywordsInput("");
    setWatchOnly(false);
    setScopeMode("all");
    setManualFilters([]);
    setBuilderValue("");
    setBuilderValue2("");
    setSelectedSector("all");
    setExcludedSectors(new Set());
    setHideUsStocks(false);
    setHideAllTradFi(false);
    setEnabledPresets({
      pumpAlert: false,
      oiSpike: false,
      shortSqueeze: false,
      highVolume: false,
      bigMovers: false,
      highFunding: false,
      zeroFee: false,
      newHot: false,
    });
    if (prePresetVisibleRef.current) {
      setVisible(new Set(prePresetVisibleRef.current));
      prePresetVisibleRef.current = null;
    }
    if (prePresetSortRef.current) {
      userSortTriggerRef.current = true;
      setSortBy(prePresetSortRef.current.sortBy);
      setSortDir(prePresetSortRef.current.sortDir);
      prePresetSortRef.current = null;
    }
  };

  const activeFilterCount =
    effectiveManualFilters.length +
    Object.values(enabledPresets).filter(Boolean).length +
    (query.trim() ? 1 : 0) +
    (excludedSymbolsInput.trim() ? 1 : 0) +
    (excludedKeywordsInput.trim() ? 1 : 0) +
    (selectedSector !== "all" ? 1 : 0) +
    excludedSectors.size +
    (hideUsStocks ? 1 : 0) +
    (hideAllTradFi ? 1 : 0) +
    (watchOnly ? 1 : 0) +
    (scopeMode === "active" ? 1 : 0);

  const activeFilterReasons = useMemo(() => {
    const reasons: string[] = [];
    if (query.trim()) reasons.push(`Search "${query.trim()}"`);
    if (watchOnly) reasons.push("Watchlist Only");
    if (scopeMode === "active") reasons.push("Scope: Active (>= $25K 24h Vol)");
    if (selectedSector !== "all") reasons.push(`Sector: ${formatSectorLabel(selectedSector)}`);
    if (excludedSectors.size > 0) reasons.push(`${excludedSectors.size} excluded sector(s)`);
    if (hideUsStocks) reasons.push("US Stocks hidden");
    if (hideAllTradFi) reasons.push("TradFi hidden");
    const activeScannerKeys = (Object.keys(enabledPresets) as PresetId[]).filter((k) => enabledPresets[k]);
    if (activeScannerKeys.length > 0) reasons.push(`Scanners: ${activeScannerKeys.join(", ")}`);
    if (effectiveManualFilters.length > 0) reasons.push(`${effectiveManualFilters.length} custom rule(s)`);
    if (excludedSymbolsInput.trim()) reasons.push(`Hidden symbols: ${excludedSymbolsInput.trim()}`);
    if (excludedKeywordsInput.trim()) reasons.push(`Excluded text: ${excludedKeywordsInput.trim()}`);
    return reasons;
  }, [
    query,
    watchOnly,
    scopeMode,
    selectedSector,
    excludedSectors.size,
    hideUsStocks,
    hideAllTradFi,
    enabledPresets,
    effectiveManualFilters.length,
    excludedSymbolsInput,
    excludedKeywordsInput,
  ]);

  const renderChartAndInspector = () => {
    if (!selectedSymbol) return null;
    const dispSym = toDisplaySymbol(exchange, selectedSymbol);
    const isStarred = watchlistKeys.has(toWatchKey(exchange, selectedSymbol));
    const currentIdx = rows.findIndex((r) => r.symbol === selectedSymbol);
    const chg24h = selectedRow?.changePct["1d"] ?? null;
    const chg15m = selectedRow?.changePct["15m"] ?? null;
    const f1h = selectedRow ? (selectedRow.fundingRate1h ?? selectedRow.funding / (selectedRow.fundingIntervalHours || 8)) : null;

    const chartHeightClass =
      dockMode === "dropdown"
        ? ""
        : dockMode === "top"
          ? showChartMatrix
            ? "h-[240px] sm:h-[260px]"
            : "h-[300px] sm:h-[340px]"
          : chartWidthMode === "max"
            ? showChartMatrix
              ? "h-[420px]"
              : "h-[520px]"
            : showChartMatrix
              ? "h-[490px] 2xl:h-[540px]"
              : "h-[640px] 2xl:h-[700px]";

    const dropdownChartHeightPx =
      dockMode === "dropdown"
        ? dropdownHeightMode === "tall"
          ? Math.max(540, Math.round((tableViewport.height || 760) * 0.82))
          : dropdownHeightMode === "medium"
            ? Math.max(440, Math.round((tableViewport.height || 720) * 0.65))
            : Math.max(
                320,
                Math.min(
                  740,
                  (tableViewport.height || 720) - (showChartMatrix ? 336 : 210),
                ),
              )
        : undefined;

    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex flex-col overflow-hidden rounded-lg border border-[#242424] bg-[#0a0a0a]"
      >
        {/* Top Bar 1: Symbol Identity, Live Price, Stepper & Panel Controls */}
        <div className="border-b border-[#1a1a1a] bg-[#0f0f0f] px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Left: Prev/Next Stepper + Star + Avatar + Symbol + Copy + Live Price */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center overflow-hidden rounded-md border border-[#242424] bg-[#0a0a0a]">
                <button
                  type="button"
                  onClick={() => stepSelectedSymbol(-1)}
                  disabled={currentIdx <= 0}
                  aria-label="Previous ticker"
                  className="px-1.5 py-1 text-[#a3a3a3] transition-colors hover:bg-[#171717] hover:text-[#e5e5e5] disabled:opacity-30"
                  title="Previous ticker in table (↑ / k)"
                >
                  <ChevronUpIcon className="h-3 w-3" />
                </button>
                <span className="border-x border-[#1a1a1a] px-1.5 font-mono text-[10px] text-[#a3a3a3]">
                  {currentIdx >= 0 ? `#${currentIdx + 1}` : "—"}
                </span>
                <button
                  type="button"
                  onClick={() => stepSelectedSymbol(1)}
                  disabled={currentIdx < 0 || currentIdx >= rows.length - 1}
                  aria-label="Next ticker"
                  className="px-1.5 py-1 text-[#a3a3a3] transition-colors hover:bg-[#171717] hover:text-[#e5e5e5] disabled:opacity-30"
                  title="Next ticker in table (↓ / j)"
                >
                  <ChevronDownIcon className="h-3 w-3" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => toggleWatch(selectedSymbol)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors ${
                  isStarred
                    ? "border-[#f59e0b]/40 bg-[#f59e0b]/15 text-[#f59e0b] hover:bg-[#f59e0b]/25"
                    : "border-[#242424] bg-[#141414] text-[#a3a3a3] hover:border-[#383838] hover:bg-[#171717] hover:text-[#e5e5e5]"
                }`}
                title={isStarred ? "Remove from Watchlist" : "Add to Watchlist / Pin"}
              >
                <StarIcon filled={isStarred} className="h-3.5 w-3.5" />
                <span>{isStarred ? "Starred" : "Star"}</span>
              </button>

              <div className="flex items-center gap-1.5">
                <TokenAvatar symbol={dispSym} iconUrl={selectedRow?.iconUrl} />
                <span className="text-base font-bold tracking-tight text-[#e5e5e5]">{dispSym}</span>
                <button
                  type="button"
                  onClick={(e) => copyTicker(e, dispSym, `inspector:${selectedSymbol}`)}
                  aria-label={`Copy ${dispSym} ticker`}
                  title={`Copy ${dispSym}`}
                  className="inline-flex items-center gap-1 rounded border border-[#242424] bg-[#141414] px-1.5 py-0.5 text-[10px] font-medium text-[#a3a3a3] transition-colors hover:border-[#383838] hover:text-[#e5e5e5]"
                >
                  {copiedSymbol === `inspector:${selectedSymbol}` ? (
                    <>
                      <CheckIcon className="h-3 w-3 text-[#3ee0a1]" />
                      <span className="text-[#3ee0a1]">Copied</span>
                    </>
                  ) : (
                    <CopyIcon className="h-3 w-3" />
                  )}
                </button>
                <span className="rounded border border-[#242424] bg-[#141414] px-1.5 py-0.5 text-[10px] font-semibold text-[#a3a3a3]">
                  {EXCHANGE_LABEL[exchange]}
                </span>
              </div>

              {selectedRow && (
                <div className="flex items-center gap-1.5 pl-1 tabular-nums">
                  <span className="text-base font-bold text-[#e5e5e5]">
                    {formatPriceDisplay(selectedRow.price, selectedRow.priceScale)}
                  </span>
                  {chg24h !== null && (
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[11px] font-bold ${
                        chg24h >= 0
                          ? "border-[#3ee0a1]/30 bg-[#3ee0a1]/10 text-[#3ee0a1]"
                          : "border-[#ff6b81]/30 bg-[#ff6b81]/10 text-[#ff6b81]"
                      }`}
                      title="24h Change %"
                    >
                      {formatPercent(chg24h)}
                    </span>
                  )}
                </div>
              )}

              {selectedRow?.maxLeverage && (
                <span className="rounded border border-[#242424] bg-[#141414] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#a3a3a3]">
                  {selectedRow.maxLeverage}x
                </span>
              )}
              {selectedRow?.isZeroFee && (
                <span className="rounded border border-[#3ee0a1]/30 bg-[#3ee0a1]/10 px-1.5 py-0.5 text-[10px] font-bold text-[#3ee0a1]">
                  0% FEE
                </span>
              )}
            </div>

            {/* Right: Chart Placement Mode + Panel Size Presets + External Links + Close */}
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Quick Chart Placement Mode Switcher (Dropdown vs Top vs Sidebar) */}
              <div
                className="flex items-center overflow-hidden rounded-md border border-[#242424] bg-[#0a0a0a] p-0.5"
                title="Switch how the chart opens: Inline Row Dropdown, Top Drawer, or Right Sidebar"
              >
                {(
                  [
                    { id: "dropdown", label: "Row Dropdown", Icon: DockDownIcon },
                    { id: "top", label: "Top Drawer", Icon: DockTopIcon },
                    { id: "right", label: "Sidebar", Icon: DockSideIcon },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setDockMode(mode.id)}
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                      dockMode === mode.id
                        ? "border border-[#383838] bg-[#171717] text-[#e5e5e5]"
                        : "border border-transparent text-[#737373] hover:text-[#e5e5e5]"
                    }`}
                  >
                    <mode.Icon className="h-3 w-3" />
                    <span>{mode.label}</span>
                  </button>
                ))}
              </div>

              {dockMode === "dropdown" && (
                <div
                  className="flex items-center overflow-hidden rounded-md border border-[#242424] bg-[#0a0a0a] p-0.5"
                  title="Dropdown chart height preset (Fit Screen automatically sizes the chart to fit your monitor height)"
                >
                  {(
                    [
                      { id: "fit", label: "Fit Screen" },
                      { id: "medium", label: "Medium" },
                      { id: "tall", label: "Tall" },
                    ] as const
                  ).map((hMode) => (
                    <button
                      key={hMode.id}
                      type="button"
                      onClick={() => setDropdownHeightMode(hMode.id)}
                      className={`rounded px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                        dropdownHeightMode === hMode.id
                          ? "border border-[#383838] bg-[#171717] text-[#e5e5e5]"
                          : "border border-transparent text-[#737373] hover:text-[#e5e5e5]"
                      }`}
                    >
                      {hMode.label}
                    </button>
                  ))}
                </div>
              )}

              {dockMode === "right" && (
                <div
                  className="flex items-center overflow-hidden rounded-md border border-[#242424] bg-[#0a0a0a] p-0.5"
                  title="Chart panel width"
                >
                  {(
                    [
                      { id: "std", label: "Compact" },
                      { id: "wide", label: "Wide" },
                      { id: "half", label: "50 / 50" },
                      { id: "max", label: "Max" },
                    ] as const
                  ).map((sz) => (
                    <button
                      key={sz.id}
                      type="button"
                      onClick={() => setChartWidthMode(sz.id)}
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                        chartWidthMode === sz.id
                          ? "border border-[#383838] bg-[#171717] text-[#e5e5e5]"
                          : "border border-transparent text-[#737373] hover:text-[#e5e5e5]"
                      }`}
                    >
                      {sz.id === "max" && <MaximizeIcon className="h-3 w-3" />}
                      <span>{sz.label}</span>
                    </button>
                  ))}
                </div>
              )}
              <a
                href={toExchangeTradeUrl(exchange, selectedSymbol)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-[#3ee0a1]/40 bg-[#3ee0a1]/10 px-2.5 py-1 text-[11px] font-semibold text-[#3ee0a1] transition-colors hover:bg-[#3ee0a1]/20"
              >
                <span>Trade {EXCHANGE_LABEL[exchange]}</span>
                <ExternalLinkIcon className="h-3 w-3" />
              </a>
              <a
                href={toTradingViewChartUrl(exchange, selectedSymbol)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-[#242424] bg-[#141414] px-2 py-1 text-[11px] text-[#a3a3a3] transition-colors hover:border-[#383838] hover:text-[#e5e5e5]"
                title="Open in full TradingView tab"
              >
                <span>TV</span>
                <ExternalLinkIcon className="h-3 w-3" />
              </a>
              <button
                type="button"
                onClick={() => setSelectedSymbol(null)}
                className="inline-flex items-center gap-1 rounded-md border border-[#ff6b81]/40 bg-[#ff6b81]/10 px-2.5 py-1 text-[11px] font-semibold text-[#ff6b81] transition-colors hover:bg-[#ff6b81]/20"
                title="Close chart panel (Esc or click ticker row again)"
              >
                <CloseIcon className="h-3 w-3" />
                <span>Close Chart</span>
              </button>
            </div>
          </div>

          {/* Top Bar 2: Timeframes (1m, 5m, 15m, 1h, 4h, 1D), Chart Style, Studies & Feed Source */}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#1a1a1a] pt-2">
            {/* Timeframe Switcher */}
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="flex items-center rounded-md border border-[#242424] bg-[#0a0a0a] p-0.5">
                <span className="px-1.5 text-[10px] font-semibold uppercase text-[#737373]">TF</span>
                {TV_INTERVALS.map((intv) => (
                  <button
                    key={intv.value}
                    type="button"
                    onClick={() => setTvInterval(intv.value)}
                    title={intv.title}
                    className={`rounded px-2.5 py-0.5 font-mono text-[11px] font-bold transition-colors ${
                      tvInterval === intv.value
                        ? "border border-[#383838] bg-[#171717] text-[#e5e5e5]"
                        : "border border-transparent text-[#737373] hover:bg-[#141414] hover:text-[#e5e5e5]"
                    }`}
                  >
                    {intv.label}
                  </button>
                ))}
              </div>

              {/* Candle Type Switcher */}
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
                    onClick={() => setTvStyle(st.id)}
                    className={`rounded px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                      tvStyle === st.id
                        ? "bg-[#171717] text-[#e5e5e5]"
                        : "text-[#737373] hover:text-[#e5e5e5]"
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>

              {/* 1-Click Indicator Overlays (Including MA36 & MA60 Manual Toggles) */}
              <div className="flex items-center gap-1 rounded-md border border-[#242424] bg-[#0a0a0a] p-0.5">
                <span className="px-1 text-[10px] font-semibold uppercase text-[#737373]">Indicators</span>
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
                  const active = tvStudies.has(ind.id);
                  return (
                    <button
                      key={ind.id}
                      type="button"
                      onClick={() => toggleTvStudy(ind.id)}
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

            {/* Right: Chart Engine (% Crosshair vs TV Widget), Drawing Tools Toggle & TV Feed Source Fallback */}
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Engine Toggle: Live % Crosshair Chart vs TradingView Embed */}
              <div
                className="flex items-center overflow-hidden rounded-md border border-[#242424] bg-[#0a0a0a] p-0.5"
                title="Switch between Live % Crosshair Chart (shows exact +10% / -10% cursor distance on price scale) and Classic TradingView Widget"
              >
                <button
                  type="button"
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

              {chartEngine === "tv" && (
                <>
                  <button
                    type="button"
                    onClick={() => setTvShowDrawingTools((v) => !v)}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                      tvShowDrawingTools
                        ? "border-[#383838] bg-[#171717] text-[#e5e5e5]"
                        : "border-[#242424] bg-[#0a0a0a] text-[#737373] hover:text-[#a3a3a3]"
                    }`}
                    title="Show / hide left drawing tools bar inside TradingView"
                  >
                    <PencilIcon className="h-3 w-3" />
                    <span>Draw Tools</span>
                  </button>

                  <div
                    className="flex items-center rounded-md border border-[#242424] bg-[#0a0a0a] px-1.5 py-0.5 text-[10px]"
                    title="Switch TradingView chart data source if a newly listed perpetual is not yet indexed on TV"
                  >
                    <span className="mr-1 text-[#737373]">Feed:</span>
                    <select
                      id="screener-tv-feed"
                      name="tvFeed"
                      aria-label="TradingView chart data source"
                      value={tvFeedOverride}
                      onChange={(e) =>
                        setTvFeedOverride(e.target.value as "auto" | "mexc_spot" | "bybit" | "binance")
                      }
                      className="bg-transparent font-semibold text-[#e5e5e5] outline-none"
                    >
                      <option value="auto" className="bg-[#0f0f0f]">
                        Auto ({tv?.prefix}:{tv?.symbol})
                      </option>
                      <option value="mexc_spot" className="bg-[#0f0f0f]">
                        MEXC Spot ({dispSym}USDT)
                      </option>
                      <option value="bybit" className="bg-[#0f0f0f]">
                        Bybit Perp ({dispSym}USDT.P)
                      </option>
                      <option value="binance" className="bg-[#0f0f0f]">
                        Binance Perp ({dispSym}USDT.P)
                      </option>
                    </select>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Compact Single-Line Microstructure Telemetry Strip */}
          {selectedRow && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#1a1a1a] bg-[#0a0a0a] px-2.5 py-1.5 text-[11px] tabular-nums">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-[#737373]">OI:</span>
                <span className="font-semibold text-[#e5e5e5]">
                  {selectedRow.oiUsd ? `$${formatNumber(selectedRow.oiUsd)}` : "—"}
                </span>
                {selectedRow.oiToMcapPct ? (
                  <span className="text-[10px] text-[#f59e0b]" title="OI / Market Cap %">
                    ({selectedRow.oiToMcapPct.toFixed(1)}% MC)
                  </span>
                ) : null}
              </div>

              <div className="h-3 w-px bg-[#1a1a1a]" />

              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-[#737373]">Fund/h:</span>
                <span className={`font-semibold ${isNeutralFunding(f1h) ? "text-[#737373]" : colorForSigned(f1h)}`}>
                  {f1h !== null ? formatFundingPerHour(f1h) : "—"}
                </span>
                <span className="text-[#525252]">/</span>
                <span className="text-[10px] text-[#737373]">Basis:</span>
                <span className={`font-semibold ${colorForSigned(selectedRow.basisPct)}`}>
                  {selectedRow.basisPct !== null && selectedRow.basisPct !== undefined
                    ? `${selectedRow.basisPct >= 0 ? "+" : ""}${selectedRow.basisPct.toFixed(2)}%`
                    : "—"}
                </span>
              </div>

              <div className="h-3 w-px bg-[#1a1a1a]" />

              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-[#737373]">24h Vol:</span>
                <span className="font-semibold text-[#e5e5e5]">${formatNumber(selectedRow.volume["1d"])}</span>
                {selectedRow.rvol !== null && (
                  <span
                    className={`rounded border px-1 py-0.5 text-[10px] font-bold ${
                      selectedRow.rvol >= 2
                        ? "border-[#f59e0b]/35 bg-[#f59e0b]/15 text-[#f59e0b]"
                        : "border-[#242424] bg-[#141414] text-[#a3a3a3]"
                    }`}
                  >
                    {selectedRow.rvol.toFixed(2)}x RVOL
                  </span>
                )}
              </div>

              <div className="h-3 w-px bg-[#1a1a1a]" />

              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-[#737373]">15m:</span>
                <span className={`font-semibold ${colorForSigned(chg15m)}`}>{formatPercent(chg15m)}</span>
              </div>

              <div className="h-3 w-px bg-[#1a1a1a]" />

              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-[#737373]">24h Range:</span>
                <div className="h-1.5 w-14 overflow-hidden rounded-full bg-[#1a1a1a]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#ff4466] via-[#f59e0b] to-[#00ff88]"
                    style={{ width: `${Math.max(4, Math.min(100, selectedRow.rangePos24h ?? 50))}%` }}
                  />
                </div>
                <span className="text-[10px] font-semibold text-[#e5e5e5]">
                  {selectedRow.rangePos24h !== null && selectedRow.rangePos24h !== undefined
                    ? `${selectedRow.rangePos24h.toFixed(0)}%`
                    : "—"}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Chart Canvas: Live % Crosshair Chart (Default) or Classic TradingView Embed */}
        <div
          className={`${chartHeightClass} w-full bg-[#0a0a0a] transition-all`}
          style={dropdownChartHeightPx ? { height: `${dropdownChartHeightPx}px` } : undefined}
        >
          {chartEngine === "pro" ? (
            <PerpChart
              exchange={exchange}
              symbol={selectedSymbol}
              displaySymbol={dispSym}
              interval={tvInterval}
              chartStyle={tvStyle === "8" ? "8" : tvStyle === "3" ? "3" : "1"}
              livePrice={selectedRow?.price ?? null}
              priceScale={selectedRow?.priceScale}
              studies={tvStudies}
              onToggleStudy={toggleTvStudy}
            />
          ) : (
            <iframe
              key={`${exchange}:${selectedSymbol}:${tv?.prefix}:${tv?.symbol}:${tvInterval}:${tvStyle}:${tvShowDrawingTools}:${Array.from(tvStudies).join(",")}`}
              title={`TradingView ${selectedSymbol}`}
              src={chartSrc}
              className="h-full w-full border-0"
              allow="clipboard-write; fullscreen"
            />
          )}
        </div>

        {/* Collapsible Multi-Timeframe Horizon Matrix for Selected Coin */}
        {selectedRow && (
          <div className="border-t border-[#1a1a1a] bg-[#0f0f0f]">
            <div className="flex items-center justify-between px-3 py-1.5 text-[10px] text-[#a3a3a3]">
              <button
                type="button"
                onClick={() => setShowChartMatrix((v) => !v)}
                className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-[#e5e5e5] transition-colors hover:text-white"
              >
                {showChartMatrix ? (
                  <ChevronDownIcon className="h-3 w-3 text-[#737373]" />
                ) : (
                  <ChevronUpIcon className="h-3 w-3 text-[#737373]" />
                )}
                <span>Multi-Timeframe Orderflow Matrix ({dispSym})</span>
                <span className="font-normal normal-case text-[#737373]">
                  {showChartMatrix ? "(Click to collapse & expand chart)" : "(Click to expand 5m–1d metrics)"}
                </span>
              </button>
              {selectedRow.sectors && selectedRow.sectors.length > 0 && (
                <div className="flex gap-1">
                  {selectedRow.sectors.slice(0, 4).map((sec) => (
                    <span
                      key={sec}
                      className="rounded border border-[#242424] bg-[#141414] px-1.5 py-0.5 text-[9.5px] font-medium text-[#a3a3a3]"
                    >
                      {formatSectorLabel(sec)}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {showChartMatrix && (
              <div className="terminal-scrollbar overflow-x-auto border-t border-[#1a1a1a] px-2 pb-2 pt-1">
                <table className="w-full text-[11px] tabular-nums">
                  <thead>
                    <tr className="border-b border-[#1a1a1a] text-right text-[10px] text-[#737373]">
                      <th className="py-1 text-left font-semibold uppercase">Metric</th>
                      {TIMEFRAMES.map((tf) => (
                        <th key={tf} className="px-1.5 py-1 font-semibold uppercase text-[#a3a3a3]">
                          {tf}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1a1a1a]">
                    <tr>
                      <td className="py-1 text-left text-[#a3a3a3]">Chg %</td>
                      {TIMEFRAMES.map((tf) => {
                        const v = selectedRow.changePct[tf];
                        const k = `changePct:${tf}`;
                        return (
                          <td
                            key={tf}
                            onClick={() => handleSort(k)}
                            title={`Click to sort table by Chg % ${tf} (${sortBy === k && sortDir === "desc" ? "Ascending" : "Descending"})`}
                            className={`cursor-pointer px-1.5 py-1 text-right font-medium hover:bg-[#171717] ${colorForSigned(v)} ${heatBgForPct(v)} ${
                              sortBy === k ? "underline decoration-[#e5e5e5]" : ""
                            }`}
                          >
                            {formatPercent(v)}
                          </td>
                        );
                      })}
                    </tr>
                    <tr>
                      <td className="py-1 text-left text-[#a3a3a3]">OI Chg %</td>
                      {TIMEFRAMES.map((tf) => {
                        const v = selectedRow.oiChangePct[tf];
                        const k = `oiChangePct:${tf}`;
                        return (
                          <td
                            key={tf}
                            onClick={() => handleSort(k)}
                            title={`Click to sort table by OI Chg % ${tf} (${sortBy === k && sortDir === "desc" ? "Ascending" : "Descending"})`}
                            className={`cursor-pointer px-1.5 py-1 text-right font-medium hover:bg-[#171717] ${colorForSigned(v)} ${heatBgForPct(v)} ${
                              sortBy === k ? "underline decoration-[#e5e5e5]" : ""
                            }`}
                          >
                            {formatPercent(v)}
                          </td>
                        );
                      })}
                    </tr>
                    <tr>
                      <td className="py-1 text-left text-[#a3a3a3]">VDelta $</td>
                      {TIMEFRAMES.map((tf) => {
                        const v = selectedRow.cvd[tf];
                        const k = `cvd:${tf}`;
                        return (
                          <td
                            key={tf}
                            onClick={() => handleSort(k)}
                            title={`Click to sort table by VDelta $ ${tf} (${sortBy === k && sortDir === "desc" ? "Ascending" : "Descending"})`}
                            className={`cursor-pointer px-1.5 py-1 text-right hover:bg-[#171717] ${colorForSigned(v)} ${
                              sortBy === k ? "underline decoration-[#e5e5e5]" : ""
                            }`}
                          >
                            {v === null ? "-" : `${v >= 0 ? "+" : ""}$${formatNumber(v, 1)}`}
                          </td>
                        );
                      })}
                    </tr>
                    <tr>
                      <td className="py-1 text-left text-[#a3a3a3]">Vol $</td>
                      {TIMEFRAMES.map((tf) => {
                        const v = selectedRow.volume[tf];
                        const k = `volume:${tf}`;
                        return (
                          <td
                            key={tf}
                            onClick={() => handleSort(k)}
                            title={`Click to sort table by Vol $ ${tf} (${sortBy === k && sortDir === "desc" ? "Ascending" : "Descending"})`}
                            className={`cursor-pointer px-1.5 py-1 text-right text-[#e5e5e5] hover:bg-[#171717] ${
                              sortBy === k ? "underline decoration-[#e5e5e5]" : ""
                            }`}
                          >
                            {v === null ? "-" : `$${formatNumber(v, 1)}`}
                          </td>
                        );
                      })}
                    </tr>
                    <tr>
                      <td className="py-1 text-left text-[#a3a3a3]">Volatility</td>
                      {TIMEFRAMES.map((tf) => {
                        const v = selectedRow.volatility[tf];
                        const k = `volatility:${tf}`;
                        return (
                          <td
                            key={tf}
                            onClick={() => handleSort(k)}
                            title={`Click to sort table by Volatility ${tf} (${sortBy === k && sortDir === "desc" ? "Ascending" : "Descending"})`}
                            className={`cursor-pointer px-1.5 py-1 text-right text-[#a3a3a3] hover:bg-[#171717] ${
                              sortBy === k ? "underline decoration-[#e5e5e5]" : ""
                            }`}
                          >
                            {v === null ? "-" : v < 0.1 && v > 0 ? `${v.toFixed(3)}%` : `${v.toFixed(2)}%`}
                          </td>
                        );
                      })}
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const wsStatusLabel = wsConnected ? "Connected" : wsEnabled ? "Reconnecting" : "Paused";
  const wsDiagnosticTitle = [
    `WebSocket: ${wsStatusLabel} (${EXCHANGE_LABEL[exchange]})`,
    `Active/Total Pairs: ${rows.length} / ${data?.totalContracts ?? data?.rows.length ?? 0}`,
    `Multi-TF Enriched: ${data?.klineSymbolsCount ?? 0}`,
    `Live Patched Tickers: ${Object.keys(livePatches).length}`,
    `Reconnects: ${wsReconnects}`,
    `Last Sync: ${mounted && data ? new Date(data.asOf).toLocaleTimeString() : "--:--:--"}`,
    `Click to ${wsEnabled ? "pause" : "resume"} real-time stream`,
  ].join(" | ");

  return (
    <div className="flex min-h-dvh w-full max-w-[100vw] flex-col overflow-x-clip bg-[#0a0a0a] text-[#e5e5e5] xl:h-dvh xl:overflow-hidden">
      <div className="flex min-h-0 w-full max-w-full flex-1 flex-col px-2 py-1 sm:px-3">
        {/* Top Terminal Bar */}
        <header className="relative z-40 shrink-0 rounded-lg border border-[#1a1a1a] bg-[#0f0f0f] px-2.5 py-1 md:sticky md:top-0">
          {/* TIER 1: Brand & Live Status (Left) | Exchange Switcher (Center) | Navigation & Chart Dock (Right) */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 xl:flex-nowrap">
            {/* Brand + Status + Telemetry (single inline strip) */}
            <div className="flex min-w-0 shrink-0 flex-nowrap items-center gap-1.5">
              <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-[#242424] bg-[#141414]">
                <ExchangeBadgeIcon exchange={exchange} size="sm" />
              </div>
              <h1 className="whitespace-nowrap text-[13px] font-bold tracking-tight text-[#e5e5e5]">
                {EXCHANGE_LABEL[exchange]} <span className="font-medium text-[#737373]">Screener</span>
              </h1>
              <button
                type="button"
                onClick={() => setWsEnabled((v) => !v)}
                className={`inline-flex h-5 shrink-0 items-center gap-1 rounded-full border px-1.5 text-[9.5px] font-semibold tracking-wide transition-colors ${
                  wsConnected
                    ? "border-[#00ff88]/35 bg-[#00ff88]/10 text-[#3ee0a1]"
                    : "border-[#242424] bg-[#141414] text-[#737373] hover:text-[#a3a3a3]"
                }`}
                title={wsDiagnosticTitle}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    wsConnected ? "animate-pulse bg-[#00ff88]" : "bg-[#737373]"
                  }`}
                />
                {wsConnected ? "WS LIVE" : wsEnabled ? "CONNECTING" : "PAUSED"}
              </button>
              <button
                type="button"
                onClick={() => void fetchScreenerData(selectedSymbol ? [selectedSymbol] : [])}
                disabled={refreshing}
                className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full border border-[#242424] bg-[#141414] px-1.5 text-[9.5px] font-medium text-[#a3a3a3] transition-colors hover:border-[#383838] hover:bg-[#171717] hover:text-[#e5e5e5] disabled:opacity-50"
                title="Force refresh kline & ticker metrics"
              >
                <RefreshIcon className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`} />
                <span>{refreshing ? "Syncing" : "Sync"}</span>
              </button>
              <div className="hidden items-center gap-1 border-l border-[#1a1a1a] pl-1.5 text-[10px] text-[#737373] sm:flex">
                <span className="whitespace-nowrap">
                  <strong className="font-semibold text-[#e5e5e5] tabular-nums">{rows.length}</strong>
                  <span className="text-[#525252]">/</span>
                  <span className="tabular-nums">{data?.totalContracts ?? data?.rows.length ?? 0}</span>
                  <span className="hidden 2xl:inline"> pairs</span>
                </span>
                <span className="hidden 2xl:inline text-[#383838]">•</span>
                <span className="hidden 2xl:inline tabular-nums">{data?.klineSymbolsCount ?? 0} multi-TF</span>
                {data?.oiHistoryMinutes ? (
                  <>
                    <span className="hidden 2xl:inline text-[#383838]">•</span>
                    <span className="hidden 2xl:inline tabular-nums">OI {data.oiHistoryMinutes}m</span>
                  </>
                ) : null}
                <span className="hidden xl:inline text-[#383838]">•</span>
                <span className="hidden xl:inline text-[10px] text-[#a3a3a3] tabular-nums">
                  {mounted && data ? new Date(data.asOf).toLocaleTimeString() : "--:--:--"}
                </span>
                {quality === "fast" && (
                  <span className="rounded border border-[#242424] bg-[#141414] px-1 py-px text-[9px] font-medium text-[#a3a3a3]">
                    enriching...
                  </span>
                )}
              </div>
            </div>

            {/* Center: Orion Exchange Switcher */}
            <div className="scrollbar-none flex max-w-full items-center gap-0.5 overflow-x-auto rounded-md border border-[#1a1a1a] bg-[#0a0a0a] p-0.5">
              {(["mexc", "bybit", "gate", "binance", "hyperliquid"] as ExchangeId[]).map((ex) => {
                const isActive = exchange === ex;
                return (
                  <Link
                    key={ex}
                    href={exchangePath(ex)}
                    className={`inline-flex h-[22px] shrink-0 items-center gap-1 rounded border px-1.5 text-[10.5px] font-semibold tracking-tight transition-colors ${
                      isActive
                        ? "border-[#383838] bg-[#171717] text-[#e5e5e5]"
                        : "border-transparent text-[#737373] hover:bg-[#141414] hover:text-[#e5e5e5]"
                    }`}
                  >
                    <ExchangeBadgeIcon exchange={ex} />
                    <span>{EXCHANGE_LABEL[ex]}</span>
                  </Link>
                );
              })}
            </div>

            {/* Right: Grouped Page Views + Chart Layout Switcher */}
            <div className="scrollbar-none flex max-w-full items-center gap-1 overflow-x-auto">
              <nav className="flex shrink-0 items-center gap-0.5 rounded-md border border-[#1a1a1a] bg-[#0a0a0a] p-0.5 text-[10.5px]">
                <Link
                  href="/screener/performers"
                  className="inline-flex h-[22px] items-center rounded px-1.5 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
                >
                  Performers
                </Link>
                <Link
                  href={exchangeSpaghettiPath(exchange, "price")}
                  className="inline-flex h-[22px] items-center rounded px-1.5 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
                >
                  Price Spag
                </Link>
                <Link
                  href={exchangeSpaghettiPath(exchange, "volume")}
                  className="inline-flex h-[22px] items-center rounded px-1.5 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
                >
                  Vol Spag
                </Link>
                <Link
                  href="/screener/watchlist"
                  className="inline-flex h-[22px] items-center gap-1 rounded px-1.5 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
                >
                  <StarIcon filled className="h-3 w-3 text-[#f59e0b]" />
                  <span>Watchlist</span>
                  <span className="rounded bg-[#171717] px-1 text-[9.5px] text-[#a3a3a3] tabular-nums">
                    {watchlistKeys.size}
                  </span>
                </Link>
                <Link
                  href="/screener/journal"
                  className="inline-flex h-[22px] items-center rounded px-1.5 font-medium text-[#a3a3a3] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
                >
                  Journal
                </Link>
              </nav>

              {/* Layout Dock Switcher */}
              <div
                className="flex shrink-0 items-center rounded-md border border-[#1a1a1a] bg-[#0a0a0a] p-0.5"
                title="Choose how clicking a ticker opens the chart"
              >
                <span className="hidden 2xl:inline px-1 text-[9.5px] font-bold uppercase tracking-wider text-[#737373]">Chart</span>
                {(
                  [
                    { id: "dropdown", label: "Dropdown", Icon: DockDownIcon, tip: "Open chart inline as a dropdown directly under the clicked ticker row" },
                    { id: "top", label: "Top", Icon: DockTopIcon, tip: "Open chart in a full-width collapsible drawer above the table" },
                    { id: "right", label: "Sidebar", Icon: DockSideIcon, tip: "Open chart in a right-hand split sidebar" },
                    { id: "hidden", label: "Off", Icon: CloseIcon, tip: "Close chart and keep table only" },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    title={m.tip}
                    onClick={() => {
                      if (m.id === "hidden") {
                        setSelectedSymbol(null);
                      }
                      setDockMode(m.id);
                    }}
                    className={`inline-flex h-[22px] items-center gap-1 rounded px-1.5 text-[10.5px] font-medium transition-colors ${
                      dockMode === m.id
                        ? "border border-[#383838] bg-[#171717] text-[#e5e5e5]"
                        : "border border-transparent text-[#737373] hover:text-[#e5e5e5]"
                    }`}
                  >
                    <m.Icon className="h-3 w-3" />
                    <span>{m.label}</span>
                  </button>
                ))}
              </div>

              {selectedSymbol && (
                <button
                  type="button"
                  onClick={() => setSelectedSymbol(null)}
                  className="inline-flex h-[22px] shrink-0 items-center gap-1 rounded-md border border-[#ff6b81]/40 bg-[#ff6b81]/10 px-1.5 text-[10.5px] font-semibold text-[#ff6b81] transition-colors hover:bg-[#ff6b81]/20"
                  title="Close open chart (Esc)"
                >
                  <CloseIcon className="h-3 w-3" />
                  <span>{toDisplaySymbol(exchange, selectedSymbol)}</span>
                </button>
              )}
            </div>
          </div>

          {/* TIER 2: Search, Exclusions & Asset/Watch Filters (Left) | Sort, Scope, Filters, Columns & Alerts (Right) */}
          <div className="mt-1 flex flex-wrap items-center justify-between gap-1 border-t border-[#1a1a1a] pt-1 xl:flex-nowrap">
            {/* Left: Unified Search Capsule + Asset/Watchlist Toggles */}
            <div className="scrollbar-none flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto md:flex-wrap xl:flex-nowrap">
              {/* Unified Search & Exclude Bar */}
              <div className="flex h-6 shrink-0 items-center rounded-md border border-[#242424] bg-[#0a0a0a] px-1.5 focus-within:border-[#383838]">
                <SearchIcon className="mr-1 h-3.5 w-3.5 text-[#737373]" />
                <div className="relative flex items-center">
                  <input
                    ref={searchInputRef}
                    id="screener-search"
                    name="symbolSearch"
                    aria-label="Search symbols"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search symbols..."
                    className="w-24 bg-transparent text-xs text-[#e5e5e5] outline-none placeholder:text-[#737373]"
                  />
                  {!query && (
                    <kbd className="ml-1 hidden rounded border border-[#242424] bg-[#141414] px-1 font-mono text-[9.5px] text-[#737373] 2xl:inline-block">
                      /
                    </kbd>
                  )}
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      className="ml-1 text-[#737373] hover:text-[#e5e5e5]"
                      title="Clear search"
                      aria-label="Clear search"
                    >
                      <CloseIcon className="h-3 w-3" />
                    </button>
                  )}
                </div>
                <span className="mx-1 h-3 w-px bg-[#1a1a1a]" />
                <span className="mr-1 text-[10px] font-medium text-[#737373]">Hide:</span>
                <input
                  id="screener-hide-symbols"
                  name="hideSymbols"
                  aria-label="Hide symbols"
                  value={excludedSymbolsInput}
                  onChange={(e) => setExcludedSymbolsInput(e.target.value)}
                  placeholder="BTC,ETH"
                  className="w-12 bg-transparent text-xs text-[#e5e5e5] outline-none placeholder:text-[#525252]"
                  title="Comma-separated symbols to hide"
                />
                <span className="mx-1 h-3 w-px bg-[#1a1a1a]" />
                <span className="mr-1 text-[10px] font-medium text-[#737373]">Excl:</span>
                <input
                  id="screener-exclude-keywords"
                  name="excludeKeywords"
                  aria-label="Exclude symbol substrings"
                  value={excludedKeywordsInput}
                  onChange={(e) => setExcludedKeywordsInput(e.target.value)}
                  placeholder="1000"
                  className="w-10 bg-transparent text-xs text-[#e5e5e5] outline-none placeholder:text-[#525252]"
                  title="Exclude symbols matching substring"
                />
              </div>

              {/* 1-Click Turn Off US Stocks & TradFi Toggles */}
              {usStockCount > 0 && (
                <button
                  type="button"
                  onClick={() => setHideUsStocks((v) => !v)}
                  className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[10.5px] font-medium transition-colors ${
                    hideUsStocks
                      ? "border-[#ff6b81]/40 bg-[#ff6b81]/10 text-[#ff6b81]"
                      : "border-[#242424] bg-[#141414] text-[#a3a3a3] hover:border-[#383838] hover:bg-[#171717] hover:text-[#e5e5e5]"
                  }`}
                  title="Turn OFF US Stocks, Stock Indices & ETFs from the screener"
                >
                  {hideUsStocks ? <BanIcon className="h-3 w-3" /> : <GlobeIcon className="h-3 w-3" />}
                  <span>{hideUsStocks ? "US Stocks: OFF" : "Hide US Stocks"}</span>
                  <span className="text-[9.5px] opacity-70 tabular-nums">({usStockCount})</span>
                </button>
              )}

              {tradFiCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setHideAllTradFi((v) => {
                      const next = !v;
                      if (next) setHideUsStocks(true);
                      return next;
                    });
                  }}
                  className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[10.5px] font-medium transition-colors ${
                    hideAllTradFi
                      ? "border-[#3ee0a1]/40 bg-[#3ee0a1]/10 text-[#3ee0a1]"
                      : "border-[#242424] bg-[#141414] text-[#a3a3a3] hover:border-[#383838] hover:bg-[#171717] hover:text-[#e5e5e5]"
                  }`}
                  title="Pure Crypto Only — Turn OFF all Stocks, Indices, ETFs, Forex, Commodities & Metals"
                >
                  {hideAllTradFi ? <BoltIcon className="h-3 w-3" /> : <BanIcon className="h-3 w-3" />}
                  <span>{hideAllTradFi ? "Pure Crypto" : "Hide TradFi"}</span>
                  <span className="text-[9.5px] opacity-70 tabular-nums">({tradFiCount})</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setWatchOnly((v) => !v)}
                className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[10.5px] font-medium transition-colors ${
                  watchOnly
                    ? "border-[#f59e0b]/45 bg-[#f59e0b]/15 text-[#f59e0b]"
                    : "border-[#242424] bg-[#141414] text-[#a3a3a3] hover:border-[#383838] hover:bg-[#171717] hover:text-[#e5e5e5]"
                }`}
                title="Show only your starred / watched contracts"
              >
                <StarIcon filled={watchOnly} className={`h-3 w-3 ${watchOnly ? "text-[#f59e0b]" : "text-[#a3a3a3]"}`} />
                <span>Watch Only</span>
              </button>

              <button
                type="button"
                onClick={() => setPinWatchedFirst((v) => !v)}
                className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[10.5px] font-medium transition-colors ${
                  pinWatchedFirst
                    ? "border-[#f59e0b]/45 bg-[#f59e0b]/15 text-[#f59e0b]"
                    : "border-[#242424] bg-[#141414] text-[#a3a3a3] hover:border-[#383838] hover:bg-[#171717] hover:text-[#e5e5e5]"
                }`}
                title="Pin starred / watched contracts to the top of the table while keeping active sort order"
              >
                <PinIcon filled={pinWatchedFirst} className="h-3 w-3" />
                <span>Pin Starred</span>
              </button>

              {availableSectors.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowCategoryBar((v) => !v)}
                  className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[10.5px] font-medium transition-colors ${
                    showCategoryBar || excludedSectors.size > 0 || selectedSector !== "all"
                      ? "border-[#383838] bg-[#171717] text-[#e5e5e5]"
                      : "border-[#242424] bg-[#141414] text-[#a3a3a3] hover:border-[#383838] hover:text-[#e5e5e5]"
                  }`}
                  title="Show or hide the Categories / Sectors filter bar"
                >
                  <TagIcon className="h-3 w-3" />
                  <span>Categories</span>
                  {excludedSectors.size > 0 && (
                    <span className="rounded bg-[#ff6b81]/20 px-1 text-[9.5px] font-bold text-[#ff6b81] tabular-nums">
                      -{excludedSectors.size}
                    </span>
                  )}
                </button>
              )}

              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-[#ff6b81]/35 bg-[#ff6b81]/10 px-1.5 text-[10.5px] font-semibold text-[#ff6b81] transition-colors hover:bg-[#ff6b81]/20"
                >
                  <RefreshIcon className="h-3 w-3" />
                  <span>Reset ({activeFilterCount})</span>
                </button>
              )}
            </div>

            {/* Right: Sort, Scope, Filters, Columns, Alerts */}
            <div className="scrollbar-none flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto md:flex-wrap xl:flex-nowrap">
              {/* Quick Sort Field + Explicit Ascending / Descending Toggle */}
              <div className="flex h-6 shrink-0 items-center rounded-md border border-[#242424] bg-[#0a0a0a] p-0.5 text-[10.5px]">
                <span className="hidden 2xl:inline px-1 text-[9.5px] font-bold uppercase tracking-wider text-[#737373]">Sort</span>
                <select
                  id="screener-sort-by"
                  name="sortBy"
                  aria-label="Sort table by column"
                  value={sortBy}
                  onChange={(e) => handleSort(e.target.value, e.target.value === "symbol" ? "asc" : sortDir)}
                  className="h-5 max-w-[118px] rounded bg-[#141414] px-1 text-[10.5px] font-medium text-[#e5e5e5] outline-none"
                  title="Choose column to sort by"
                >
                  <option value="symbol" className="bg-[#0f0f0f]">Symbol (A-Z)</option>
                  {FILTER_FIELD_OPTIONS.map((f) => (
                    <option key={f.value} value={f.value} className="bg-[#0f0f0f]">
                      {f.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => handleSort(sortBy, "desc")}
                  className={`ml-0.5 inline-flex h-5 items-center gap-0.5 rounded px-1 text-[10px] font-semibold transition-colors ${
                    sortDir === "desc"
                      ? "border border-[#383838] bg-[#171717] text-[#e5e5e5]"
                      : "text-[#737373] hover:text-[#e5e5e5]"
                  }`}
                  title="Sort Descending (High → Low / Top Gainers)"
                >
                  <ChevronDownIcon className="h-3 w-3" />
                  <span>Desc</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSort(sortBy, "asc")}
                  className={`inline-flex h-5 items-center gap-0.5 rounded px-1 text-[10px] font-semibold transition-colors ${
                    sortDir === "asc"
                      ? "border border-[#383838] bg-[#171717] text-[#e5e5e5]"
                      : "text-[#737373] hover:text-[#e5e5e5]"
                  }`}
                  title="Sort Ascending (Low → High / Top Losers)"
                >
                  <ChevronUpIcon className="h-3 w-3" />
                  <span>Asc</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setScopeMode((m) => (m === "active" ? "all" : "active"))}
                className={`h-6 shrink-0 rounded-md border px-1.5 text-[10.5px] font-medium transition-colors tabular-nums ${
                  scopeMode === "all"
                    ? "border-[#383838] bg-[#171717] text-[#e5e5e5]"
                    : "border-[#242424] bg-[#141414] text-[#a3a3a3] hover:text-[#e5e5e5]"
                }`}
                title="Switch between Active coins vs All exchange contracts"
              >
                {scopeMode === "all" ? `All (${data?.rows.length ?? 0})` : `Active (${rows.length})`}
              </button>

              {/* Orion Filter Button (Funnel Icon) */}
              <button
                type="button"
                onClick={() => setShowFilters((v) => !v)}
                className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[10.5px] font-medium transition-colors ${
                  showFilters || effectiveManualFilters.length > 0
                    ? "border-[#383838] bg-[#171717] text-[#e5e5e5]"
                    : "border-[#242424] bg-[#141414] text-[#a3a3a3] hover:border-[#383838] hover:bg-[#171717] hover:text-[#e5e5e5]"
                }`}
                title="Custom Filter Builder & Preset Thresholds"
              >
                <FilterIcon className="h-3 w-3" />
                <span>Filters{effectiveManualFilters.length > 0 ? ` (${effectiveManualFilters.length})` : ""}</span>
              </button>

              {/* Orion Column Visibility Button */}
              <button
                type="button"
                onClick={() => setShowColumns(true)}
                className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[10.5px] font-medium transition-colors ${
                  showColumns
                    ? "border-[#383838] bg-[#171717] text-[#e5e5e5]"
                    : "border-[#242424] bg-[#141414] text-[#a3a3a3] hover:border-[#383838] hover:bg-[#171717] hover:text-[#e5e5e5]"
                }`}
                title="Column Visibility"
              >
                <ColumnsIcon className="h-3.5 w-3.5" />
                <span>Columns ({visibleColumns.length + (showSparkline ? 1 : 0)})</span>
              </button>

              {/* Orion Real-Time Alerts Button + Quick Mute Toggle */}
              <div className="inline-flex h-6 shrink-0 items-center overflow-hidden rounded-md border border-[#242424] bg-[#141414]">
                <button
                  type="button"
                  onClick={() => setShowAlerts(true)}
                  className={`relative inline-flex h-full items-center gap-1 px-1.5 text-[10.5px] font-medium transition-colors ${
                    showAlerts || alertEvents.length > 0
                      ? "bg-[#f59e0b]/15 text-[#f59e0b]"
                      : "text-[#a3a3a3] hover:text-[#e5e5e5]"
                  }`}
                  title="Open Real-Time Condition Alerts Drawer"
                >
                  <BellIcon className="h-3.5 w-3.5" />
                  <span>Alerts</span>
                  {alertEvents.length > 0 && (
                    <span className="ml-0.5 rounded-full bg-[#f59e0b]/25 px-1 text-[9.5px] font-bold text-[#f59e0b] tabular-nums">
                      {alertEvents.length}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setSoundEnabled((v) => !v)}
                  aria-label={soundEnabled ? "Mute alert sound" : "Unmute alert sound"}
                  className={`inline-flex h-full items-center border-l border-[#242424] px-1.5 transition-colors ${
                    soundEnabled
                      ? "bg-[#3ee0a1]/15 text-[#3ee0a1] hover:bg-[#3ee0a1]/25"
                      : "bg-[#0a0a0a] text-[#737373] hover:text-[#e5e5e5]"
                  }`}
                  title={soundEnabled ? "Alert sound is ON — Click to mute" : "Alert sound is OFF (Muted by default) — Click to enable sound"}
                >
                  {soundEnabled ? <VolumeUpIcon className="h-3.5 w-3.5" /> : <VolumeOffIcon className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>
          </div>

          {/* TIER 3: Quick Alpha Scanners (Left) | Live Exchange Market Pulse Strip (Right) */}
          <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5 border-t border-[#1a1a1a] pt-1">
            {/* Left: Quick Scanner Presets */}
            <div className="scrollbar-none flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto md:flex-wrap">
              <span className="mr-0.5 inline-flex shrink-0 items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#737373]">
                <BoltIcon className="h-3 w-3 text-[#a3a3a3]" />
                <span>Scanners:</span>
              </span>
              {(
                [
                  { id: "highVolume", label: "High Volume", Icon: null },
                  { id: "oiSpike", label: "OI Spike", Icon: null },
                  { id: "bigMovers", label: "Big Movers", Icon: null },
                  { id: "highFunding", label: "High Funding", Icon: null },
                  { id: "pumpAlert", label: "Pump", Icon: FlameIcon },
                  { id: "shortSqueeze", label: "Squeeze", Icon: MagnetIcon },
                  ...(exchange === "mexc"
                    ? ([
                        { id: "zeroFee", label: "0-Fee", Icon: TagIcon },
                        { id: "newHot", label: "New/Hot", Icon: SparklesIcon },
                      ] as const)
                    : []),
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => togglePreset(p.id)}
                  className={`inline-flex h-[22px] shrink-0 items-center gap-1 rounded border px-2 text-[10.5px] font-medium transition-colors ${
                    enabledPresets[p.id]
                      ? "border-[#383838] bg-[#171717] text-[#e5e5e5]"
                      : "border-[#1a1a1a] bg-[#0a0a0a] text-[#a3a3a3] hover:border-[#242424] hover:bg-[#141414] hover:text-[#e5e5e5]"
                  }`}
                >
                  {p.Icon && <p.Icon className="h-3 w-3" />}
                  <span>{p.label}</span>
                </button>
              ))}

              {/* User Saved Filter Presets */}
              {savedFilterPresets.map((sp) => (
                <div key={sp.id} className="inline-flex h-[22px] shrink-0 items-center rounded border border-[#242424] bg-[#141414]">
                  <button
                    type="button"
                    onClick={() => applySavedFilterPreset(sp)}
                    className="inline-flex items-center gap-1 px-1.5 text-[10.5px] font-medium text-[#e5e5e5] hover:text-white"
                    title="Apply saved filter preset"
                  >
                    <StarIcon filled className="h-2.5 w-2.5 text-[#f59e0b]" />
                    <span>{sp.name}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteSavedFilterPreset(sp.id)}
                    className="pr-1 text-[#737373] hover:text-[#ff6b81]"
                    title="Delete preset"
                    aria-label={`Delete preset ${sp.name}`}
                  >
                    <CloseIcon className="h-2.5 w-2.5" />
                  </button>
                </div>
              ))}
            </div>

            {/* Right: Live Exchange Market Pulse & Breadth Strip */}
            {marketPulse && (
              <div className="scrollbar-none flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto text-[10.5px] tabular-nums md:flex-wrap">
                <div className="flex h-[22px] shrink-0 items-center gap-1 rounded border border-[#1a1a1a] bg-[#0a0a0a] px-1.5">
                  <span className="text-[10px] font-medium text-[#737373]">24h Vol</span>
                  <span className="font-semibold text-[#e5e5e5]">${formatNumber(marketPulse.totalVol24h)}</span>
                </div>
                <div className="flex h-[22px] shrink-0 items-center gap-1 rounded border border-[#1a1a1a] bg-[#0a0a0a] px-1.5">
                  <span className="text-[10px] font-medium text-[#737373]">Total OI</span>
                  <span className="font-semibold text-[#e5e5e5]">${formatNumber(marketPulse.totalOiUsd)}</span>
                </div>
                <div
                  className="flex h-[22px] shrink-0 items-center gap-1 rounded border border-[#1a1a1a] bg-[#0a0a0a] px-1.5"
                  title={`${marketPulse.bullCount} advancing vs ${marketPulse.bearCount} declining contracts (24h)`}
                >
                  <span className="text-[10px] font-medium text-[#737373]">Breadth</span>
                  <div className="flex h-1.5 w-10 overflow-hidden rounded-full bg-[#ff4466]/35">
                    <div
                      className="h-full bg-[#00ff88]"
                      style={{ width: `${marketPulse.bullPct}%` }}
                    />
                  </div>
                  <span className="inline-flex items-center text-[10px] font-semibold text-[#3ee0a1]">
                    {marketPulse.bullCount}
                    <ArrowUpIcon className="ml-0.5 h-2.5 w-2.5" />
                  </span>
                  <span className="inline-flex items-center text-[10px] font-semibold text-[#ff6b81]">
                    {marketPulse.bearCount}
                    <ArrowDownIcon className="ml-0.5 h-2.5 w-2.5" />
                  </span>
                </div>
                {marketPulse.top5mGainer && (
                  <button
                    type="button"
                    onClick={() => setSelectedSymbol(marketPulse.top5mGainer!.symbol)}
                    className="flex h-[22px] shrink-0 items-center gap-1 rounded border border-[#3ee0a1]/30 bg-[#3ee0a1]/10 px-1.5 text-[10px] transition-colors hover:border-[#3ee0a1]/50 hover:bg-[#3ee0a1]/15"
                    title="Click to open chart for Top 5m Gainer"
                  >
                    <span className="text-[#a3a3a3]">5m Top:</span>
                    <span className="font-bold text-[#e5e5e5]">
                      {toDisplaySymbol(exchange, marketPulse.top5mGainer.symbol)}
                    </span>
                    <span className="font-bold text-[#3ee0a1]">
                      {formatPercent(marketPulse.top5mGainer.changePct["5m"])}
                    </span>
                  </button>
                )}
                {marketPulse.top15mOiSpike && (
                  <button
                    type="button"
                    onClick={() => setSelectedSymbol(marketPulse.top15mOiSpike!.symbol)}
                    className="flex h-[22px] shrink-0 items-center gap-1 rounded border border-[#242424] bg-[#141414] px-1.5 text-[10px] transition-colors hover:border-[#383838] hover:bg-[#171717]"
                    title="Click to open chart for Top 15m OI Spike"
                  >
                    <span className="text-[#a3a3a3]">15m OI:</span>
                    <span className="font-bold text-[#e5e5e5]">
                      {toDisplaySymbol(exchange, marketPulse.top15mOiSpike.symbol)}
                    </span>
                    <span className="font-bold text-[#3ee0a1]">
                      {formatPercent(marketPulse.top15mOiSpike.oiChangePct["15m"])}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* TIER 3.5: Always-Visible Inline Quick Manual Filter Bar */}
          <div
            data-testid="quick-filter-bar"
            className="mt-1 flex flex-wrap items-center justify-between gap-1 border-t border-[#1a1a1a] pt-1 text-[11px]"
          >
            <div className="scrollbar-none flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto">
              <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#a3a3a3]">
                <FilterIcon className="h-3 w-3 text-[#a3a3a3]" />
                <span>Quick Filter:</span>
              </span>

              {/* Quick 1-Click Metric Selector Pills */}
              <div className="flex shrink-0 flex-nowrap items-center gap-1">
                {(
                  [
                    { field: "volume:1d", label: "Vol 24h" },
                    { field: "volume:1h", label: "Vol 1h" },
                    { field: "volume:15m", label: "Vol 15m" },
                    { field: "volume:5m", label: "Vol 5m" },
                    { field: "mcap", label: "MCAP $" },
                    { field: "oiUsd", label: "OI $" },
                    { field: "trades:15m", label: "Trades 15m" },
                    { field: "changePct:15m", label: "CHG 15m%" },
                    { field: "oiChangePct:15m", label: "OI 15m%" },
                    { field: "rvol", label: "RVOL" },
                    { field: "price", label: "Price $" },
                  ] as { field: NumericField; label: string }[]
                ).map((m) => (
                  <button
                    key={m.field}
                    type="button"
                    onClick={() => setBuilderField(m.field)}
                    className={`h-[22px] shrink-0 rounded border px-1 text-[10px] font-medium transition-colors ${
                      builderField === m.field
                        ? "border-[#383838] bg-[#171717] text-[#e5e5e5]"
                        : "border-[#1a1a1a] bg-[#0a0a0a] text-[#a3a3a3] hover:border-[#242424] hover:text-[#e5e5e5]"
                    }`}
                    title={`Select ${m.label} for manual filtering`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {/* Manual Filter Form: Metric Dropdown + Operator + Shorthand Input (1k, 50k, 10m) + Add Button */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  addManualFilter();
                }}
                className="flex shrink-0 flex-nowrap items-center gap-1"
              >
                <select
                  id="quick-filter-field"
                  name="quickFilterField"
                  aria-label="Filter Metric"
                  data-testid="quick-filter-field"
                  value={builderField}
                  onChange={(e) => setBuilderField(e.target.value as NumericField)}
                  className="h-[22px] max-w-[104px] rounded border border-[#242424] bg-[#0a0a0a] px-1 text-[10.5px] font-medium text-[#e5e5e5] outline-none focus:border-[#383838]"
                >
                  {renderGroupedFieldOptions(FILTER_FIELD_OPTIONS)}
                </select>

                <select
                  id="quick-filter-op"
                  name="quickFilterOp"
                  aria-label="Filter Operator"
                  data-testid="quick-filter-op"
                  value={builderOp}
                  onChange={(e) => setBuilderOp(e.target.value as CompareOp)}
                  className="h-[22px] rounded border border-[#242424] bg-[#0a0a0a] px-1 font-mono text-[10.5px] font-semibold text-[#e5e5e5] outline-none focus:border-[#383838]"
                >
                  <option value=">">&gt;</option>
                  <option value=">=">&gt;=</option>
                  <option value="<">&lt;</option>
                  <option value="<=">&lt;=</option>
                  <option value="=">=</option>
                  <option value="between">Between</option>
                  <option value="abs_gt">|x| &gt;</option>
                </select>

                <div className="relative flex items-center">
                  <input
                    id="quick-filter-value"
                    name="quickFilterValue"
                    type="text"
                    inputMode="text"
                    aria-label="Filter Threshold Value"
                    data-testid="quick-filter-input"
                    value={builderValue}
                    onChange={(e) => setBuilderValue(e.target.value)}
                    placeholder="1k, 50k, 10m"
                    className="h-[22px] w-24 rounded border border-[#242424] bg-[#0a0a0a] px-1.5 pr-4 font-mono text-[10.5px] text-[#e5e5e5] placeholder:font-sans placeholder:text-[#737373] outline-none focus:border-[#383838]"
                  />
                  {builderValue && (
                    <button
                      type="button"
                      onClick={() => {
                        setBuilderValue("");
                        setBuilderValue2("");
                      }}
                      className="absolute right-1 text-[#737373] hover:text-[#e5e5e5]"
                      title="Clear input"
                      aria-label="Clear filter input"
                    >
                      <CloseIcon className="h-2.5 w-2.5" />
                    </button>
                  )}
                </div>

                {needsSecondDraftInput && (
                  <>
                    <span className="text-[10px] text-[#737373]">to</span>
                    <input
                      id="quick-filter-value-max"
                      name="quickFilterValueMax"
                      type="text"
                      inputMode="text"
                      aria-label="Filter Max Threshold Value"
                      data-testid="quick-filter-input-max"
                      value={builderValue2}
                      onChange={(e) => setBuilderValue2(e.target.value)}
                      placeholder="max (e.g. 50m)"
                      className="h-[22px] w-20 rounded border border-[#242424] bg-[#0a0a0a] px-1.5 font-mono text-[10.5px] text-[#e5e5e5] placeholder:font-sans placeholder:text-[#737373] outline-none focus:border-[#383838]"
                    />
                  </>
                )}

                <button
                  type="submit"
                  data-testid="quick-filter-add"
                  disabled={!liveDraftFilter}
                  className="h-[22px] shrink-0 rounded border border-[#383838] bg-[#171717] px-1.5 text-[10.5px] font-semibold text-[#e5e5e5] transition-colors hover:border-[#525252] hover:bg-[#1f1f1f] disabled:cursor-not-allowed disabled:opacity-40"
                  title="Lock this filter rule so you can stack multiple filters"
                >
                  + Add Filter
                </button>
              </form>

              {/* Contextual 1-Click Shorthand Threshold Buttons */}
              <div className="flex shrink-0 flex-nowrap items-center gap-1">
                {(builderField === "mcap" || builderField === "oiUsd" || builderField.startsWith("volume:")
                  ? ["1k", "10k", "50k", "100k", "1m", "10m", "50m"]
                  : builderField.startsWith("trades:")
                    ? ["100", "500", "1k", "5k", "10k"]
                    : builderField === "rvol"
                      ? ["1.5", "2", "3", "5"]
                      : builderField === "fundingRate1h"
                        ? ["0.01", "0.05", "0.1", "-0.05"]
                        : builderField === "price"
                          ? ["0.1", "1", "10", "100", "1k"]
                          : ["1", "2", "5", "10", "-5"]
                ).map((presetStr) => {
                  const parsed = parseFilterInput(presetStr);
                  if (!parsed) return null;
                  const targetOp: CompareOp = parsed.value < 0 ? "<" : ">";
                  const isRuleActive = manualFilters.some(
                    (f) => f.field === builderField && f.op === targetOp && f.value === parsed.value,
                  );
                  return (
                    <button
                      key={presetStr}
                      type="button"
                      onClick={() => {
                        applyQuickManualRule(builderField, targetOp, presetStr);
                      }}
                      className={`h-[22px] shrink-0 rounded border px-1 font-mono text-[10px] font-semibold transition-colors ${
                        isRuleActive
                          ? "border-[#383838] bg-[#171717] text-[#e5e5e5]"
                          : "border-[#1a1a1a] bg-[#0a0a0a] text-[#a3a3a3] hover:border-[#242424] hover:text-[#e5e5e5]"
                      }`}
                      title={`Filter ${formatFilterFieldLabel(builderField)} ${targetOp} ${formatFilterThreshold(builderField, parsed.value)}`}
                    >
                      {targetOp}
                      {presetStr.toUpperCase()}
                    </button>
                  );
                })}
              </div>

              {/* Live Draft Filter Feedback Badge */}
              {liveDraftFilter && (
                <span
                  data-testid="quick-filter-live-preview"
                  className="inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded border border-[#3ee0a1]/35 bg-[#3ee0a1]/10 px-2 font-mono text-[10px] font-semibold text-[#3ee0a1]"
                >
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#00ff88]" />
                  <span>
                    Live: {formatFilterRuleSummary(liveDraftFilter.field, liveDraftFilter.op, liveDraftFilter.value, liveDraftFilter.value2)} ({rows.length} matches)
                  </span>
                </span>
              )}
              {builderValue.trim().length > 0 && !liveDraftFilter && (
                <span className="inline-flex h-[22px] shrink-0 items-center rounded border border-[#ff6b81]/35 bg-[#ff6b81]/10 px-2 text-[10px] text-[#ff6b81]">
                  Enter a number like 1k, 50k, 10m, 2.5
                </span>
              )}
            </div>

            {/* Right / Active Filter Chips Row */}
            {manualFilters.length > 0 && (
              <div className="flex flex-wrap items-center gap-1" data-testid="active-manual-filter-chips">
                {manualFilters.map((f) => (
                  <div
                    key={f.id}
                    className="inline-flex h-[22px] items-center gap-1 rounded border border-[#383838] bg-[#141414] pl-2 pr-1 font-mono text-[10.5px] font-semibold text-[#e5e5e5]"
                  >
                    <button
                      type="button"
                      onClick={() => editManualFilter(f)}
                      className="hover:underline"
                      title="Click to edit this filter rule"
                    >
                      {formatFilterRuleSummary(f.field, f.op, f.value, f.value2)}
                    </button>
                    <button
                      type="button"
                      onClick={() => setManualFilters((prev) => prev.filter((x) => x.id !== f.id))}
                      className="ml-0.5 rounded p-0.5 text-[#a3a3a3] hover:bg-[#171717] hover:text-[#ff6b81]"
                      title="Remove filter"
                      aria-label={`Remove filter ${formatFilterRuleSummary(f.field, f.op, f.value, f.value2)}`}
                    >
                      <CloseIcon className="h-2.5 w-2.5" />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setManualFilters([]);
                    setBuilderValue("");
                    setBuilderValue2("");
                  }}
                  className="h-[22px] rounded border border-[#ff6b81]/35 bg-[#ff6b81]/10 px-2 text-[10px] font-semibold text-[#ff6b81] hover:bg-[#ff6b81]/20"
                >
                  Clear All
                </button>
              </div>
            )}
          </div>

          {/* TIER 4: Timeframe Focus Tabs (Left) | Core Column Quick-Toggles (Right) */}
          <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5 border-t border-[#1a1a1a] pt-1 text-[11px]">
            {/* Left: Segmented Timeframe Focus Tabs */}
            <div className="scrollbar-none flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto md:flex-wrap">
              <span className="mr-0.5 shrink-0 text-[10px] font-bold uppercase tracking-wider text-[#737373]">TF View:</span>
              <div className="flex shrink-0 items-center gap-0.5 rounded-md border border-[#1a1a1a] bg-[#0a0a0a] p-0.5">
                {(
                  [
                    { id: "default", label: "Orion Default" },
                    { id: "5m", label: "5m" },
                    { id: "15m", label: "15m" },
                    { id: "1h", label: "1h" },
                    { id: "4h", label: "4h" },
                    { id: "8h", label: "8h" },
                    { id: "12h", label: "12h" },
                    { id: "1d", label: "1d" },
                    { id: "all", label: "All 77 Cols" },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => applyTimeframeFocus(t.id)}
                    className={`h-[20px] shrink-0 rounded px-2 text-[10.5px] font-semibold transition-colors ${
                      activeTfFocus === t.id
                        ? "border border-[#383838] bg-[#171717] text-[#e5e5e5]"
                        : "border border-transparent text-[#737373] hover:bg-[#141414] hover:text-[#e5e5e5]"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Right: Orion Core Quick-Toggle Checkboxes */}
            <div className="scrollbar-none flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto md:flex-wrap">
              <span className="mr-0.5 shrink-0 text-[10px] font-bold uppercase tracking-wider text-[#737373]">Core Cols:</span>
              <button
                type="button"
                onClick={() => setShowSparkline((v) => !v)}
                className={`inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded border px-2 text-[10.5px] font-medium transition-colors ${
                  showSparkline
                    ? "border-[#383838] bg-[#141414] text-[#e5e5e5]"
                    : "border-[#1a1a1a] bg-[#0a0a0a] text-[#737373] hover:text-[#a3a3a3]"
                }`}
                title="Toggle 24h Trend sparkline column"
              >
                <span
                  className={`flex h-3 w-3 items-center justify-center rounded-[3px] border ${
                    showSparkline
                      ? "border-[#e5e5e5] bg-[#e5e5e5] text-[#0a0a0a]"
                      : "border-[#2e2e2e] bg-[#0a0a0a] text-transparent"
                  }`}
                >
                  <CheckIcon className="h-2.5 w-2.5" />
                </span>
                <span>24h trend</span>
              </button>

              {(
                [
                  { key: "price", label: "Price" },
                  { key: "oiUsd", label: "OI $" },
                  { key: "fundingRate1h", label: "Funding/h" },
                  { key: "rvol", label: "RVOL" },
                  { key: "mcap", label: "MCAP" },
                  { key: "oiToMcapPct", label: "OI/MCAP" },
                ] as const
              ).map((c) => {
                const isOn = visible.has(c.key);
                return (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => toggleColumn(c.key)}
                    className={`inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded border px-2 text-[10.5px] font-medium transition-colors ${
                      isOn
                        ? "border-[#383838] bg-[#141414] text-[#e5e5e5]"
                        : "border-[#1a1a1a] bg-[#0a0a0a] text-[#737373] hover:text-[#a3a3a3]"
                    }`}
                    title={`Click to ${isOn ? "hide" : "show"} ${c.label} column`}
                  >
                    <span
                      className={`flex h-3 w-3 items-center justify-center rounded-[3px] border ${
                        isOn
                          ? "border-[#e5e5e5] bg-[#e5e5e5] text-[#0a0a0a]"
                          : "border-[#2e2e2e] bg-[#0a0a0a] text-transparent"
                      }`}
                    >
                      <CheckIcon className="h-2.5 w-2.5" />
                    </span>
                    <span>{c.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* TIER 5: Categories / Sectors Bar */}
          {showCategoryBar && availableSectors.length > 0 && (
            <div className="scrollbar-none mt-1 flex items-center gap-1 overflow-x-auto border-t border-[#1a1a1a] pt-1 text-[10px]">
              {/* Mode Toggle: Turn Off Categories (Exclude) vs Only Category (Include) */}
              <div className="mr-1 flex shrink-0 items-center rounded border border-[#1a1a1a] bg-[#0a0a0a] p-0.5">
                <button
                  type="button"
                  onClick={() => setSectorFilterMode("exclude")}
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                    sectorFilterMode === "exclude"
                      ? "border border-[#ff6b81]/35 bg-[#ff6b81]/10 text-[#ff6b81]"
                      : "text-[#737373] hover:text-[#e5e5e5]"
                  }`}
                  title="Click any category chip to turn it OFF (exclude it from the table)"
                >
                  <BanIcon className="h-2.5 w-2.5" />
                  <span>Turn Off</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSectorFilterMode("include")}
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                    sectorFilterMode === "include"
                      ? "border border-[#383838] bg-[#171717] text-[#e5e5e5]"
                      : "text-[#737373] hover:text-[#e5e5e5]"
                  }`}
                  title="Click a category chip to show ONLY that category"
                >
                  <TargetIcon className="h-2.5 w-2.5" />
                  <span>Only</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setSelectedSector("all");
                  setExcludedSectors(new Set());
                  setHideUsStocks(false);
                  setHideAllTradFi(false);
                }}
                className={`shrink-0 rounded border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                  selectedSector === "all" && excludedSectors.size === 0 && !hideUsStocks && !hideAllTradFi
                    ? "border-[#383838] bg-[#171717] text-[#e5e5e5]"
                    : "border-[#1a1a1a] bg-[#0a0a0a] text-[#a3a3a3] hover:text-[#e5e5e5]"
                }`}
                title="Reset all category filters and show everything"
              >
                All On
              </button>

              {availableSectors.map(({ sector, count }) => {
                const isExcluded =
                  excludedSectors.has(sector) ||
                  (hideUsStocks && US_STOCK_SECTORS.has(sector)) ||
                  (hideAllTradFi && TRADFI_SECTORS.has(sector));
                const isSelectedOnly = selectedSector === sector;
                const displayLabel = formatSectorLabel(sector);

                return (
                  <button
                    key={sector}
                    type="button"
                    onClick={() => {
                      if (sectorFilterMode === "exclude") {
                        setSelectedSector("all");
                        if (hideUsStocks && US_STOCK_SECTORS.has(sector)) setHideUsStocks(false);
                        if (hideAllTradFi && TRADFI_SECTORS.has(sector)) setHideAllTradFi(false);
                        toggleExcludedSector(sector);
                      } else {
                        setSelectedSector((prev) => (prev === sector ? "all" : sector));
                      }
                    }}
                    title={
                      sectorFilterMode === "exclude"
                        ? isExcluded
                          ? `Category '${displayLabel}' is OFF — Click to turn back ON`
                          : `Click to turn OFF '${displayLabel}' (${count} contracts)`
                        : `Click to show ONLY '${displayLabel}' (${count} contracts)`
                    }
                    className={`inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded border px-1.5 py-0.5 text-[10px] font-medium tracking-tight transition-colors ${
                      isExcluded
                        ? "border-[#ff6b81]/35 bg-[#ff6b81]/10 text-[#ff6b81] line-through opacity-80 hover:opacity-100"
                        : isSelectedOnly
                          ? "border-[#383838] bg-[#171717] text-[#e5e5e5]"
                          : "border-[#1a1a1a] bg-[#0a0a0a] text-[#a3a3a3] hover:border-[#242424] hover:bg-[#141414] hover:text-[#e5e5e5]"
                    }`}
                  >
                    {isExcluded && <CloseIcon className="h-2.5 w-2.5" />}
                    <span>{displayLabel}</span>
                    <span className="ml-0.5 font-normal text-[#737373] tabular-nums">({count})</span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setShowCategoryBar(false)}
                className="ml-auto inline-flex shrink-0 items-center gap-1 rounded border border-[#1a1a1a] bg-[#0a0a0a] px-2 py-0.5 text-[10px] font-medium text-[#737373] transition-colors hover:border-[#242424] hover:text-[#e5e5e5]"
                title="Hide categories bar (re-open anytime from the Categories button above)"
              >
                <span>Hide</span>
                <ChevronUpIcon className="h-2.5 w-2.5" />
              </button>
            </div>
          )}
        </header>

        {/* Orion Custom Filter & Scanner Thresholds Modal */}
        {showFilters && (
          <OrionFilterModal
            onClose={() => setShowFilters(false)}
            fieldOptions={FILTER_FIELD_OPTIONS}
            builderField={builderField}
            onChangeBuilderField={(f) => setBuilderField(f as NumericField)}
            builderOp={builderOp}
            onChangeBuilderOp={setBuilderOp}
            builderValue={builderValue}
            onChangeBuilderValue={setBuilderValue}
            builderValue2={builderValue2}
            onChangeBuilderValue2={setBuilderValue2}
            onAddFilter={addManualFilter}
            onApplyQuickRule={(field, op, rawValue) => {
              applyQuickManualRule(field as NumericField, op, rawValue);
            }}
            manualFilters={manualFilters}
            onRemoveFilter={(id) => setManualFilters((prev) => prev.filter((x) => x.id !== id))}
            onEditFilter={(rule) => editManualFilter(rule as ManualFilter)}
            onClearAllFilters={clearAllFilters}
            presetThresholds={presetThresholds}
            onChangePresetThresholds={setPresetThresholds}
            savedFilterPresets={savedFilterPresets}
            newPresetName={newPresetName}
            onChangeNewPresetName={setNewPresetName}
            onSavePreset={saveCurrentFilterPreset}
            onApplySavedPreset={(preset) => applySavedFilterPreset(preset as SavedFilterPreset)}
            onDeleteSavedPreset={deleteSavedFilterPreset}
            previewMatchCount={liveDraftFilter ? rows.length : null}
            activeMatchCount={rows.length}
            totalCount={data?.rows.length ?? 0}
          />
        )}

        {/* Orion Slide-Over Column Visibility Drawer (Screenshot 3 Exact Match) */}
        {showColumns && (
          <OrionColumnVisibilityDrawer
            onClose={() => setShowColumns(false)}
            showSparkline={showSparkline}
            onToggleSparkline={setShowSparkline}
            visible={visible}
            onToggleColumn={toggleColumn}
            coreColumns={CORE_COLUMNS}
            groups={GROUPS}
            groupAllOn={groupAllOn}
            onToggleGroup={(g, on) => toggleGroup(g as GroupKey, on)}
            onApplyPreset={applyColumnPreset}
          />
        )}

        {/* Orion Slide-Over Real-Time Alerts Drawer */}
        {showAlerts && (
          <OrionAlertsDrawer
            exchange={exchange}
            onClose={() => setShowAlerts(false)}
            rules={alertRules}
            events={alertEvents}
            soundEnabled={soundEnabled}
            onToggleSound={() => setSoundEnabled((v) => !v)}
            onToggleRule={(id) =>
              setAlertRules((prev) => prev.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)))
            }
            onDeleteRule={(id) => setAlertRules((prev) => prev.filter((r) => r.id !== id))}
            onAddRule={(rule) =>
              setAlertRules((prev) => [...prev, { ...rule, id: `${Date.now()}-${Math.random().toString(16).slice(2)}` }])
            }
            onClearEvents={() => setAlertEvents([])}
            onSelectSymbol={(sym) => {
              setSelectedSymbol(sym);
              setShowAlerts(false);
            }}
            fieldOptions={FILTER_FIELD_OPTIONS}
          />
        )}

        {/* Main Workspace Body */}
        {!data && loading ? (
          <div className="mt-2 flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-[#1a1a1a] bg-[#0a0a0a]">
            <div className="flex border-b border-[#242424] bg-[#0f0f0f] text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#737373]">
              {visibleColumns.map((col) => {
                const isSymbol = col.key === "symbol";
                return (
                  <div key={col.key} className="contents">
                    <div
                      className={`flex items-center whitespace-nowrap px-2.5 py-2 ${
                        isSymbol
                          ? "justify-start border-r border-[#242424] text-left"
                          : "justify-end text-right"
                      }`}
                      style={cellStyle(col.key)}
                    >
                      {col.label}
                    </div>
                    {isSymbol && showSparkline && (
                      <div
                        className="px-2.5 py-2 text-center"
                        style={{ minWidth: "112px", width: "112px", flex: "0 0 112px" }}
                      >
                        24H TREND
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="flex-1 overflow-hidden">
              {Array.from({ length: 12 }).map((_, rIdx) => (
                <div
                  key={rIdx}
                  className="flex h-[37px] animate-pulse items-center border-b border-[#1a1a1a]"
                >
                  {visibleColumns.map((col, cIdx) => {
                    const isSymbol = col.key === "symbol";
                    const barW =
                      cIdx % 3 === 0 ? "w-14" : cIdx % 3 === 1 ? "w-12" : "w-10";
                    return (
                      <div key={col.key} className="contents">
                        <div
                          className={`flex h-full items-center px-2.5 ${
                            isSymbol
                              ? "justify-start gap-2 border-r border-[#1a1a1a]"
                              : "justify-end"
                          }`}
                          style={cellStyle(col.key)}
                        >
                          {isSymbol ? (
                            <>
                              <span className="h-3 w-4 rounded bg-[#141414]" />
                              <span className="h-4 w-4 rounded-full bg-[#1a1a1a]" />
                              <span className="h-3 w-20 rounded bg-[#1a1a1a]" />
                            </>
                          ) : (
                            <span className={`h-3 rounded bg-[#141414] ${barW}`} />
                          )}
                        </div>
                        {isSymbol && showSparkline && (
                          <div
                            className="flex h-full items-center justify-center px-2"
                            style={{ minWidth: "112px", width: "112px", flex: "0 0 112px" }}
                          >
                            <span className="h-3 w-20 rounded bg-[#141414]" />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        ) : error ? (
          <div className="mt-2 flex items-center justify-between gap-3 rounded-lg border border-[#ff6b81]/30 bg-[#ff6b81]/10 px-3 py-2.5 text-sm text-[#ff6b81]">
            <span>Failed to load {EXCHANGE_LABEL[exchange]} market data: {error}</span>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setLoading(true);
                void fetchScreenerData();
              }}
              disabled={refreshing}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[#ff6b81]/40 bg-[#141414] px-2.5 py-1 text-xs font-semibold text-[#e5e5e5] transition-colors hover:bg-[#171717] disabled:opacity-50"
            >
              <RefreshIcon className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`} />
              <span>Retry</span>
            </button>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            {warning && (
              <div className="mt-2 shrink-0 rounded-md border border-[#f59e0b]/30 bg-[#f59e0b]/10 px-3 py-1.5 text-xs text-[#f59e0b]">
                {warning}
              </div>
            )}

            {(dockMode === "top" || (dockMode === "right" && chartWidthMode === "max")) && selectedSymbol && (
              <div className="terminal-scrollbar mt-2 max-h-[40vh] shrink-0 overflow-y-auto">
                {renderChartAndInspector()}
              </div>
            )}

            <div
              className={`mt-2 grid min-h-0 flex-1 gap-2 ${
                dockMode === "right" && selectedSymbol && chartWidthMode !== "max"
                  ? chartWidthMode === "half"
                    ? "xl:grid-cols-2"
                    : chartWidthMode === "wide"
                      ? "xl:grid-cols-[1fr_680px] 2xl:grid-cols-[1fr_800px]"
                      : "xl:grid-cols-[1fr_560px] 2xl:grid-cols-[1fr_640px]"
                  : "grid-cols-1"
              }`}
            >
              {/* Virtualized Screener Table */}
              <div className="flex min-h-0 min-w-0 w-full flex-1 flex-col overflow-hidden rounded-lg border border-[#1a1a1a] bg-[#0a0a0a]">
                <div
                  className={`terminal-scrollbar w-full flex-1 overflow-auto max-h-[58vh] xl:max-h-none ${
                    (dockMode === "top" || (dockMode === "right" && chartWidthMode === "max")) && selectedSymbol
                      ? "min-h-[140px]"
                      : "min-h-[360px]"
                  }`}
                  ref={tableBodyRef}
                >
                  <div className="min-w-max text-[12.5px] tabular-nums">
                    {/* Table Header */}
                    <div className="sticky top-0 z-40 flex border-b border-[#242424] bg-[#0f0f0f]">
                      {visibleColumns.map((col) => {
                        const isSymbol = col.key === "symbol";
                        const isSorted = sortBy === col.key;
                        return (
                          <div key={col.key} className="contents">
                            <div
                              onClick={() => handleSort(col.key)}
                              title={
                                col.type === "core" && col.shortTip
                                  ? `${col.shortTip} — Click to toggle Descending / Ascending`
                                  : `Click to sort by ${col.label} (${isSorted && sortDir === "desc" ? "Ascending" : "Descending"})`
                              }
                              className={`group/hdr flex cursor-pointer select-none items-center whitespace-nowrap px-2.5 py-2 font-sans text-[10.5px] font-semibold uppercase tracking-[0.06em] transition-colors ${headerAccentClass(col.key)} ${
                                isSymbol
                                  ? "sticky left-0 z-40 justify-start border-r border-[#242424] bg-[#0f0f0f] text-left"
                                  : "justify-end text-right"
                              } ${
                                isSorted
                                  ? "border-b-2 border-b-[#e5e5e5] bg-[#141414] text-[#e5e5e5]"
                                  : "text-[#737373] hover:bg-[#141414] hover:text-[#e5e5e5]"
                              }`}
                              style={cellStyle(col.key)}
                            >
                              <span>{col.label}</span>
                              {isSorted ? (
                                <span className="ml-1 inline-flex items-center rounded bg-[#171717] px-1 py-0.5 text-[#e5e5e5]">
                                  {sortDir === "desc" ? (
                                    <ChevronDownIcon className="h-2.5 w-2.5" />
                                  ) : (
                                    <ChevronUpIcon className="h-2.5 w-2.5" />
                                  )}
                                </span>
                              ) : (
                                <span className="ml-1 inline-flex items-center text-[#525252] opacity-0 group-hover/hdr:opacity-100">
                                  <ChevronDownIcon className="h-2.5 w-2.5" />
                                </span>
                              )}
                            </div>

                            {/* Orion 24H TREND Mini Sparkline Column Header immediately after SYMBOL */}
                            {isSymbol && showSparkline && (
                              <div
                                onClick={() => handleSort("changePct:1d")}
                                title="24h price trend mini-sparkline — Click to sort by 24h Change %"
                                className="cursor-pointer select-none whitespace-nowrap px-2.5 py-2 text-center font-sans text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#737373] transition-colors hover:bg-[#141414] hover:text-[#e5e5e5]"
                                style={{ minWidth: "112px", width: "112px", flex: "0 0 112px" }}
                              >
                                24H TREND
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Empty State when filters exclude all rows */}
                    {rows.length === 0 ? (
                      <div
                        data-testid="screener-empty-state"
                        className="sticky left-0 flex min-h-[280px] flex-col items-center justify-center px-4 py-12 text-center"
                        style={{
                          width: tableViewport.width > 0 ? `${tableViewport.width}px` : "100%",
                        }}
                      >
                        <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-[#242424] bg-[#141414] text-[#737373]">
                          <SearchIcon className="h-4 w-4" />
                        </div>
                        <h2 className="text-sm font-semibold text-[#e5e5e5]">No matching contracts found</h2>
                        <p className="mt-1 max-w-md text-xs text-[#737373]">
                          0 of {data?.rows.length ?? 0} {EXCHANGE_LABEL[exchange]} contracts match your active filters.
                          {activeFilterReasons.length > 0 ? ` Active: ${activeFilterReasons.join(" • ")}` : ""}
                        </p>
                        <button
                          type="button"
                          onClick={clearAllFilters}
                          className="mt-4 inline-flex items-center gap-1.5 rounded-md border border-[#383838] bg-[#141414] px-3 py-1.5 text-xs font-semibold text-[#e5e5e5] transition-colors hover:border-[#525252] hover:bg-[#171717]"
                        >
                          <RefreshIcon className="h-3.5 w-3.5" />
                          <span>Reset all filters</span>
                        </button>
                      </div>
                    ) : (
                      /* Virtualized Rows */
                      <div style={{ height: `${rowVirtualizer.getTotalSize()}px`, position: "relative" }}>
                        {(() => {
                          const vItems = rowVirtualizer.getVirtualItems();
                          const orderedItems =
                            dockMode === "dropdown" && selectedSymbol
                              ? [
                                  ...vItems.filter((v) => rows[v.index]?.symbol !== selectedSymbol),
                                  ...vItems.filter((v) => rows[v.index]?.symbol === selectedSymbol),
                                ]
                              : vItems;
                          return orderedItems.map((virtualRow) => {
                            const row = rows[virtualRow.index];
                            if (!row) return null;
                            const idx = virtualRow.index;
                            const isSelected = selectedSymbol === row.symbol;
                            const isInlineDropdown = dockMode === "dropdown" && isSelected;
                            const flash = priceFlashes[row.symbol];
                            const rowBg = isSelected ? "bg-[#141414]" : "bg-[#0a0a0a]";

                            return (
                              <div
                                key={String(virtualRow.key)}
                                data-index={virtualRow.index}
                                data-inline-dropdown={isInlineDropdown ? "true" : undefined}
                                ref={isInlineDropdown ? rowVirtualizer.measureElement : undefined}
                                className="flex flex-col will-change-transform"
                                style={{
                                  position: "absolute",
                                  top: 0,
                                  left: 0,
                                  right: 0,
                                  zIndex: isInlineDropdown ? 30 : 1,
                                  transform: `translate3d(0, ${virtualRow.start}px, 0)`,
                                }}
                              >
                                <div
                                  onClick={() => {
                                    const nextDock = dockMode === "hidden" ? "dropdown" : dockMode;
                                    if (dockMode === "hidden") setDockMode("dropdown");
                                    const opening = selectedSymbol !== row.symbol;
                                    setSelectedSymbol(opening ? row.symbol : null);
                                    if (opening && nextDock === "dropdown" && tableBodyRef.current) {
                                      const targetTop = Math.max(0, idx * ROW_HEIGHT - ROW_HEIGHT);
                                      window.requestAnimationFrame(() => {
                                        tableBodyRef.current?.scrollTo({
                                          top: targetTop,
                                          behavior: "smooth",
                                        });
                                      });
                                    }
                                  }}
                                  className={`group flex h-[37px] cursor-pointer items-center border-b border-[#1a1a1a] ${rowBg} hover:bg-[#121212]`}
                                >
                                  {visibleColumns.map((col) => {
                                    if (col.type === "core") {
                                      switch (col.key) {
                                        case "symbol": {
                                          const dispSym = toDisplaySymbol(exchange, row.symbol);
                                          const isWatched = watchlistKeys.has(toWatchKey(exchange, row.symbol));
                                          const isCopied = copiedSymbol === row.symbol;
                                          return (
                                            <div key={col.key} className="contents">
                                              <div
                                                className={`sticky left-0 z-20 flex h-full items-center gap-[3px] border-l-2 border-r border-r-[#1a1a1a] px-1 font-sans font-semibold text-[#e5e5e5] sm:gap-1 sm:px-1.5 ${
                                                  isSelected
                                                    ? "border-l-[#e5e5e5]"
                                                    : isWatched
                                                      ? "border-l-[#f59e0b]"
                                                      : "border-l-transparent"
                                                } ${rowBg} group-hover:bg-[#121212]`}
                                                style={cellStyle(col.key)}
                                              >
                                                <span
                                                  className={`inline-flex w-[18px] shrink-0 items-center justify-end text-[10px] font-medium tabular-nums ${
                                                    isSelected ? "text-[#e5e5e5]" : "text-[#737373]"
                                                  }`}
                                                  title={isSelected ? "Click row to close chart" : undefined}
                                                >
                                                  {isSelected ? <ChevronUpIcon className="h-3 w-3" /> : idx + 1}
                                                </span>
                                                <button
                                                  type="button"
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    toggleWatch(row.symbol);
                                                  }}
                                                  className={`flex h-5 w-[18px] shrink-0 items-center justify-center rounded transition-colors ${
                                                    isWatched
                                                      ? "text-[#f59e0b] hover:text-amber-300"
                                                      : "text-[#525252] hover:text-[#a3a3a3]"
                                                  }`}
                                                  title={isWatched ? "Starred / Pinned in Watchlist (Click to unstar)" : "Click to Star / Add to Watchlist"}
                                                  aria-label={isWatched ? `Remove ${dispSym} from watchlist` : `Add ${dispSym} to watchlist`}
                                                >
                                                  <StarIcon filled={isWatched} className="h-3.5 w-3.5" />
                                                </button>
                                                <TokenAvatar symbol={dispSym} iconUrl={row.iconUrl} />
                                                <span
                                                  className={`min-w-0 truncate text-[12.5px] tracking-tight sm:text-[13px] ${isSelected ? "text-white" : "text-[#e5e5e5]"}`}
                                                  title={dispSym}
                                                >
                                                  {dispSym}
                                                </span>
                                                <button
                                                  type="button"
                                                  onClick={(e) => copyTicker(e, dispSym, row.symbol)}
                                                  aria-label={`Copy ${dispSym} ticker`}
                                                  title={isCopied ? "Copied" : `Copy ${dispSym}`}
                                                  className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded transition-opacity ${
                                                    isCopied
                                                      ? "text-[#3ee0a1] opacity-100"
                                                      : "text-[#737373] opacity-0 hover:bg-[#171717] hover:text-[#e5e5e5] group-hover:opacity-100 focus-visible:opacity-100"
                                                  }`}
                                                >
                                                  {isCopied ? (
                                                    <CheckIcon className="h-3 w-3" />
                                                  ) : (
                                                    <CopyIcon className="h-3 w-3" />
                                                  )}
                                                </button>
                                                {(row.isZeroFee || row.isNew || row.isHot) && (
                                                  <div className="ml-auto flex shrink-0 flex-col items-end justify-center gap-[2px]">
                                                    {row.isZeroFee && (
                                                      <span
                                                        className="rounded border border-[#3ee0a1]/30 bg-[#3ee0a1]/10 px-1 py-px text-[8px] font-bold leading-none text-[#3ee0a1]"
                                                        title="Zero Fee Contract"
                                                      >
                                                        0%
                                                      </span>
                                                    )}
                                                    {row.isNew && (
                                                      <span className="rounded border border-[#f59e0b]/35 bg-[#f59e0b]/15 px-1 py-px text-[8px] font-bold leading-none text-[#f59e0b]">
                                                        NEW
                                                      </span>
                                                    )}
                                                    {!row.isNew && row.isHot && (
                                                      <span className="rounded border border-[#ff6b81]/35 bg-[#ff6b81]/15 px-1 py-px text-[8px] font-bold leading-none text-[#ff6b81]">
                                                        HOT
                                                      </span>
                                                    )}
                                                  </div>
                                                )}
                                                {isCopied && (
                                                  <span
                                                    role="status"
                                                    className="pointer-events-none absolute right-1.5 top-1/2 z-30 -translate-y-1/2 whitespace-nowrap rounded border border-[#3ee0a1]/40 bg-[#141414] px-1.5 py-0.5 text-[9.5px] font-semibold leading-none text-[#3ee0a1]"
                                                  >
                                                    Copied
                                                  </span>
                                                )}
                                              </div>

                                              {/* Orion 24H TREND Sparkline Cell */}
                                              {showSparkline && (
                                                <div
                                                  className="flex h-full items-center justify-center px-2"
                                                  style={{ minWidth: "112px", width: "112px", flex: "0 0 112px" }}
                                                >
                                                  <Sparkline24h
                                                    points={row.sparkline24h}
                                                    change24hPct={row.changePct["1d"]}
                                                    complete={row.sparklineComplete}
                                                  />
                                                </div>
                                              )}
                                            </div>
                                          );
                                        }
                                        case "price": {
                                          const formatted = formatPriceDisplay(row.price, row.priceScale);
                                          return (
                                            <div
                                              key={col.key}
                                              className={`flex h-full items-center justify-end px-2.5 text-right font-semibold transition-colors duration-300 ${
                                                flash === "up"
                                                  ? "flash-up"
                                                  : flash === "down"
                                                    ? "flash-down"
                                                    : "text-[#e5e5e5]"
                                              }`}
                                              style={cellStyle(col.key)}
                                            >
                                              {formatted.startsWith("$") ? (
                                                <>
                                                  <span className="num-dim mr-px">$</span>
                                                  {formatted.slice(1)}
                                                </>
                                              ) : (
                                                formatted
                                              )}
                                            </div>
                                          );
                                        }
                                        case "rangePos24h": {
                                          const pos = row.rangePos24h;
                                          return (
                                            <div
                                              key={col.key}
                                              className="flex h-full items-center justify-end gap-1.5 px-2.5"
                                              style={cellStyle(col.key)}
                                            >
                                              {pos !== null && pos !== undefined ? (
                                                <>
                                                  <div className="h-1.5 w-10 overflow-hidden rounded-full bg-[#1a1a1a]">
                                                    <div
                                                      className={`h-full rounded-full ${
                                                        pos >= 80
                                                          ? "bg-[#3ee0a1]"
                                                          : pos <= 20
                                                            ? "bg-[#ff6b81]"
                                                            : "bg-[#a3a3a3]"
                                                      }`}
                                                      style={{ width: `${Math.max(4, Math.min(100, pos))}%` }}
                                                    />
                                                  </div>
                                                  <span
                                                    className={`w-8 text-right text-[11px] ${
                                                      pos >= 85
                                                        ? "font-semibold text-[#3ee0a1]"
                                                        : pos <= 15
                                                          ? "font-semibold text-[#ff6b81]"
                                                          : "text-[#a3a3a3]"
                                                    }`}
                                                  >
                                                    {pos.toFixed(0)}%
                                                  </span>
                                                </>
                                              ) : (
                                                <span className="text-[#737373]">—</span>
                                              )}
                                            </div>
                                          );
                                        }
                                        case "oiUsd":
                                          return (
                                            <div
                                              key={col.key}
                                              className="flex h-full items-center justify-end px-2.5 text-right text-[#e5e5e5]"
                                              style={cellStyle(col.key)}
                                            >
                                              {row.oiUsd === null ? "—" : `$${formatNumber(row.oiUsd)}`}
                                            </div>
                                          );
                                        case "fundingRate1h": {
                                          const f1h = row.fundingRate1h ?? row.funding / (row.fundingIntervalHours || 8);
                                          const f1hPct = f1h * 100;
                                          const extreme = Math.abs(f1hPct) >= 0.01;
                                          return (
                                            <div
                                              key={col.key}
                                              className={`flex h-full items-center justify-end px-2.5 text-right ${
                                                isNeutralFunding(f1h)
                                                  ? "text-[#737373]"
                                                  : `${colorForSigned(f1hPct)} ${extreme ? "font-bold" : ""}`
                                              }`}
                                              style={cellStyle(col.key)}
                                              title={`Funding Cycle: ${row.fundingIntervalHours ?? 8}h (${formatFunding(row.funding)})`}
                                            >
                                              {formatFundingPerHour(f1h)}
                                            </div>
                                          );
                                        }
                                        case "funding": {
                                          const fPct = row.funding * 100;
                                          const extreme = Math.abs(fPct) >= 0.05;
                                          return (
                                            <div
                                              key={col.key}
                                              className={`flex h-full items-center justify-end px-2.5 text-right ${
                                                isNeutralFunding(row.funding)
                                                  ? "text-[#737373]"
                                                  : `${colorForSigned(fPct)} ${extreme ? "font-bold" : ""}`
                                              }`}
                                              style={cellStyle(col.key)}
                                            >
                                              {formatFunding(row.funding)}
                                            </div>
                                          );
                                        }
                                        case "basisPct":
                                          return (
                                            <div
                                              key={col.key}
                                              className={`flex h-full items-center justify-end px-2.5 text-right ${colorForSigned(row.basisPct)}`}
                                              style={cellStyle(col.key)}
                                            >
                                              {row.basisPct === null || row.basisPct === undefined
                                                ? "—"
                                                : formatPercent(row.basisPct)}
                                            </div>
                                          );
                                        case "rvol": {
                                          const rv = row.rvol;
                                          return (
                                            <div
                                              key={col.key}
                                              className={`flex h-full items-center justify-end px-2.5 text-right ${rvolClass(rv)}`}
                                              style={cellStyle(col.key)}
                                              title="Relative volume vs. average (1.0x = normal)"
                                            >
                                              {rv === null ? "—" : `${rv.toFixed(2)}x`}
                                            </div>
                                          );
                                        }
                                        case "ticks5m":
                                          return (
                                            <div
                                              key={col.key}
                                              className="flex h-full items-center justify-end px-2.5 text-right text-[#a3a3a3]"
                                              style={cellStyle(col.key)}
                                            >
                                              {row.ticks5m === null ? "—" : formatNumber(row.ticks5m, 0)}
                                            </div>
                                          );
                                        case "mcap":
                                          return (
                                            <div
                                              key={col.key}
                                              className="flex h-full items-center justify-end px-2.5 text-right text-[#a3a3a3]"
                                              style={cellStyle(col.key)}
                                            >
                                              {row.mcap === null ? "—" : `$${formatNumber(row.mcap)}`}
                                            </div>
                                          );
                                        case "oiToMcapPct":
                                          return (
                                            <div
                                              key={col.key}
                                              className={`flex h-full items-center justify-end px-2.5 text-right ${
                                                (row.oiToMcapPct ?? 0) >= 15 ? "font-semibold text-[#f59e0b]" : "text-[#a3a3a3]"
                                              }`}
                                              style={cellStyle(col.key)}
                                            >
                                              {row.oiToMcapPct === null || row.oiToMcapPct === undefined
                                                ? "—"
                                                : `${row.oiToMcapPct.toFixed(1)}%`}
                                            </div>
                                          );
                                        case "volToOi":
                                          return (
                                            <div
                                              key={col.key}
                                              className={`flex h-full items-center justify-end px-2.5 text-right ${
                                                (row.volToOi ?? 0) >= 5 ? "font-semibold text-[#e5e5e5]" : "text-[#a3a3a3]"
                                              }`}
                                              style={cellStyle(col.key)}
                                            >
                                              {row.volToOi === null || row.volToOi === undefined
                                                ? "—"
                                                : `${row.volToOi.toFixed(1)}x`}
                                            </div>
                                          );
                                        case "change7dPct":
                                          return (
                                            <div
                                              key={col.key}
                                              className={`flex h-full items-center justify-end px-2.5 text-right ${colorForSigned(row.change7dPct)}`}
                                              style={cellStyle(col.key)}
                                            >
                                              {formatPercent(row.change7dPct)}
                                            </div>
                                          );
                                        case "change30dPct":
                                          return (
                                            <div
                                              key={col.key}
                                              className={`flex h-full items-center justify-end px-2.5 text-right ${colorForSigned(row.change30dPct)}`}
                                              style={cellStyle(col.key)}
                                            >
                                              {formatPercent(row.change30dPct)}
                                            </div>
                                          );
                                      }
                                    }

                                    const value = getMetricValue(row, col.group, col.timeframe);
                                    const text = renderMetricValue(col.group, value);
                                    const isPctGroup = col.group === "changePct" || col.group === "oiChangePct";
                                    const heatClass = isPctGroup ? heatBgForPct(value) : "";
                                    const color =
                                      col.group === "volume" || col.group === "trades"
                                        ? "text-[#e5e5e5]"
                                        : col.group === "volatility"
                                          ? (value ?? 0) >= 0.35
                                            ? "font-medium text-[#f59e0b]"
                                            : "text-[#a3a3a3]"
                                          : isPctGroup && isNoisePct(value)
                                            ? "text-[#737373]"
                                            : colorForSigned(value);
                                    return (
                                      <div
                                        key={col.key}
                                        className={`flex h-full items-center justify-end whitespace-nowrap px-2.5 text-right ${color} ${heatClass}`}
                                        style={cellStyle(col.key)}
                                      >
                                        {text}
                                      </div>
                                    );
                                  })}
                                </div>

                                {/* Inline Row Dropdown Chart */}
                                {isInlineDropdown && (
                                  <div
                                    className="sticky left-0 z-30 border-b border-[#242424] bg-[#0a0a0a] p-2"
                                    style={{
                                      width:
                                        tableViewport.width > 0
                                          ? `${tableViewport.width}px`
                                          : "calc(100vw - 28px)",
                                    }}
                                  >
                                    {renderChartAndInspector()}
                                  </div>
                                )}
                              </div>
                            );
                          });
                        })()}
                      </div>
                    )}
                  </div>
                </div>

                {/* Compact Bottom Status Bar */}
                <div className="flex shrink-0 flex-wrap items-center justify-between border-t border-[#1a1a1a] bg-[#0f0f0f] px-3 py-1.5 text-[11px] text-[#737373]">
                  <span className="tabular-nums">
                    Showing <strong className="text-[#e5e5e5]">{rows.length}</strong> of{" "}
                    {data?.totalContracts ?? data?.rows.length ?? 0} {EXCHANGE_LABEL[exchange]} contracts
                    {hideAllTradFi ? " (Pure Crypto — TradFi Off)" : hideUsStocks ? " (US Stocks Off)" : ""}
                  </span>
                  <span>
                    Tip: Press <kbd className="rounded border border-[#242424] bg-[#141414] px-1 font-mono text-[10px] text-[#a3a3a3]">/</kbd> to search, or click any row to{" "}
                    {dockMode === "dropdown" ? "drop down" : "open"} its chart (Esc to close)
                  </span>
                </div>
              </div>

              {/* Right Split Docked Chart & Inspector (Only rendered when a ticker is clicked) */}
              {dockMode === "right" && chartWidthMode !== "max" && selectedSymbol && (
                <div className="terminal-scrollbar min-h-0 overflow-y-auto xl:max-h-full">
                  {renderChartAndInspector()}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
