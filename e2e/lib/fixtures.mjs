export const EXCHANGES = ["mexc", "bybit", "gate", "binance", "hyperliquid"];

export const TIMEFRAMES = ["5m", "15m", "1h", "4h", "8h", "12h", "1d"];

const SYMBOL_MAP = {
  mexc: {
    BTC: "BTC_USDT",
    ETH: "ETH_USDT",
    SOL: "SOL_USDT",
    SUI: "SUI_USDT",
    PEPE: "PEPE_USDT",
    DOGE: "DOGE_USDT",
    XRP: "XRP_USDT",
    HYPE: "HYPE_USDT",
    AI16Z: "AI16Z_USDT",
    NVDA: "NVDA_USDT",
    TSLA: "TSLA_USDT",
  },
  gate: {
    BTC: "BTC_USDT",
    ETH: "ETH_USDT",
    SOL: "SOL_USDT",
    SUI: "SUI_USDT",
    PEPE: "PEPE_USDT",
    DOGE: "DOGE_USDT",
    XRP: "XRP_USDT",
    HYPE: "HYPE_USDT",
    AI16Z: "AI16Z_USDT",
    NVDA: "NVDA_USDT",
    TSLA: "TSLA_USDT",
  },
  bybit: {
    BTC: "BTCUSDT",
    ETH: "ETHUSDT",
    SOL: "SOLUSDT",
    SUI: "SUIUSDT",
    PEPE: "PEPEUSDT",
    DOGE: "DOGEUSDT",
    XRP: "XRPUSDT",
    HYPE: "HYPEUSDT",
    AI16Z: "AI16ZUSDT",
    NVDA: "NVDAUSDT",
    TSLA: "TSLAUSDT",
  },
  binance: {
    BTC: "BTCUSDT",
    ETH: "ETHUSDT",
    SOL: "SOLUSDT",
    SUI: "SUIUSDT",
    PEPE: "PEPEUSDT",
    DOGE: "DOGEUSDT",
    XRP: "XRPUSDT",
    HYPE: "HYPEUSDT",
    AI16Z: "AI16ZUSDT",
    NVDA: "NVDAUSDT",
    TSLA: "TSLAUSDT",
  },
  hyperliquid: {
    BTC: "BTC",
    ETH: "ETH",
    SOL: "SOL",
    SUI: "SUI",
    PEPE: "PEPE",
    DOGE: "DOGE",
    XRP: "XRP",
    HYPE: "HYPE",
    AI16Z: "AI16Z",
    NVDA: "NVDA",
    TSLA: "TSLA",
  },
};

function makeTfMap(base, scaleFactors) {
  const out = {};
  for (let i = 0; i < TIMEFRAMES.length; i += 1) {
    const tf = TIMEFRAMES[i];
    const mult = scaleFactors ? scaleFactors[i] : i + 1;
    out[tf] = Number((base * mult).toFixed(4));
  }
  return out;
}

function buildRow(baseConfig, exchange) {
  const mappedSymbol = SYMBOL_MAP[exchange]?.[baseConfig.base] ?? `${baseConfig.base}_USDT`;
  const tfMults = [0.4, 0.7, 1, 1.4, 1.7, 2.0, 2.5];
  const volMults = [0.008, 0.02, 0.08, 0.25, 0.45, 0.65, 1];
  const tradeMults = [0.01, 0.03, 0.1, 0.3, 0.5, 0.72, 1];

  const changePct = makeTfMap(baseConfig.chg1h, tfMults);
  if (baseConfig.chgOverrides) {
    for (const [k, v] of Object.entries(baseConfig.chgOverrides)) {
      changePct[k] = v;
    }
  }

  const oiChangePct = makeTfMap(baseConfig.oiChg1h, [0.35, 0.65, 1, 1.3, 1.5, 1.8, 2.2]);
  if (baseConfig.oiChgOverrides) {
    for (const [k, v] of Object.entries(baseConfig.oiChgOverrides)) {
      oiChangePct[k] = v;
    }
  }

  const volume = makeTfMap(baseConfig.vol24, volMults);
  const trades = makeTfMap(baseConfig.trades24, tradeMults);
  const volatility = makeTfMap(baseConfig.vlt1h, [0.3, 0.55, 1, 1.5, 1.9, 2.2, 2.8]);
  const changeUsd = {};
  const oiChangeUsd = {};
  const cvd = {};
  const volChangePct = {};
  const volChangeUsd = {};
  const btcCorr = {};

  for (let i = 0; i < TIMEFRAMES.length; i += 1) {
    const tf = TIMEFRAMES[i];
    changeUsd[tf] = Number(((baseConfig.price * (changePct[tf] ?? 0)) / 100).toFixed(6));
    oiChangeUsd[tf] = Math.round(((baseConfig.oiUsd ?? 0) * (oiChangePct[tf] ?? 0)) / 100);
    cvd[tf] = Math.round((volume[tf] ?? 0) * ((changePct[tf] ?? 0) >= 0 ? 0.18 : -0.18));
    volChangePct[tf] = Number(((baseConfig.rvol ?? 1) * 14 * (i + 1) * 0.25).toFixed(2));
    volChangeUsd[tf] = Math.round((volume[tf] ?? 0) * 0.12);
    btcCorr[tf] = baseConfig.base === "BTC" ? 1 : Number((0.68 - i * 0.02).toFixed(3));
  }

  const sparkline24h = Array.from({ length: 24 }, (_, idx) => {
    const wave = Math.sin(idx * 0.45) * 0.012;
    const trend = ((changePct["1d"] ?? 0) / 100) * (idx / 23);
    return Number((baseConfig.price * (1 - (changePct["1d"] ?? 0) / 100 + trend + wave)).toFixed(6));
  });

  return {
    symbol: mappedSymbol,
    price: baseConfig.price,
    oiUsd: baseConfig.oiUsd,
    funding: baseConfig.funding,
    fundingRate1h: baseConfig.funding / 8,
    fundingIntervalHours: 8,
    ticks5m: baseConfig.ticks5m,
    rvol: baseConfig.rvol,
    mcap: baseConfig.mcap,
    basisPct: baseConfig.basisPct,
    spreadBps: baseConfig.spreadBps,
    rangePos24h: baseConfig.rangePos24h,
    high24Price: Number((baseConfig.price * 1.035).toFixed(6)),
    low24Price: Number((baseConfig.price * 0.965).toFixed(6)),
    oiToMcapPct: baseConfig.mcap ? Number((((baseConfig.oiUsd ?? 0) / baseConfig.mcap) * 100).toFixed(2)) : null,
    volToOi: baseConfig.oiUsd ? Number((baseConfig.vol24 / baseConfig.oiUsd).toFixed(2)) : null,
    change7dPct: baseConfig.change7dPct,
    change30dPct: baseConfig.change30dPct,
    maxLeverage: baseConfig.maxLeverage,
    isZeroFee: Boolean(baseConfig.isZeroFee),
    isNew: Boolean(baseConfig.isNew),
    isHot: Boolean(baseConfig.isHot),
    sectors: baseConfig.sectors,
    hasKlines: true,
    iconUrl: null,
    sparkline24h,
    sparklineComplete: true,
    changePct,
    changeUsd,
    volume,
    trades,
    volatility,
    oiChangePct,
    oiChangeUsd,
    cvd,
    volChangePct,
    volChangeUsd,
    btcCorr,
  };
}

const BASE_COINS = [
  {
    base: "BTC",
    price: 60609.5,
    oiUsd: 1_850_000_000,
    funding: 0.00012,
    ticks5m: 940,
    rvol: 1.45,
    mcap: 1_190_000_000_000,
    basisPct: 0.08,
    spreadBps: 0.4,
    rangePos24h: 74,
    vol24: 2_450_000_000,
    trades24: 680_000,
    chg1h: 0.85,
    oiChg1h: 1.2,
    vlt1h: 0.75,
    change7dPct: 5.4,
    change30dPct: 14.2,
    maxLeverage: 200,
    isZeroFee: false,
    isNew: false,
    isHot: true,
    sectors: ["LAYER1"],
  },
  {
    base: "ETH",
    price: 3245.75,
    oiUsd: 920_000_000,
    funding: 0.0000001, // near-zero funding -> muted neutral styling
    ticks5m: 620,
    rvol: 1.15,
    mcap: 390_000_000_000,
    basisPct: 0.02,
    spreadBps: 0.6,
    rangePos24h: 61,
    vol24: 1_120_000_000,
    trades24: 410_000,
    chg1h: 0.45,
    oiChg1h: 0.8,
    vlt1h: 0.9,
    change7dPct: 3.1,
    change30dPct: 9.8,
    maxLeverage: 150,
    isZeroFee: false,
    isNew: false,
    isHot: false,
    sectors: ["LAYER1", "DEFI"],
  },
  {
    base: "SOL",
    price: 185.42,
    oiUsd: 540_000_000,
    funding: 0.00018,
    ticks5m: 810,
    rvol: 3.85, // High Volume scanner (> 2)
    mcap: 87_000_000_000,
    basisPct: 0.11,
    spreadBps: 0.8,
    rangePos24h: 88,
    vol24: 980_000_000,
    trades24: 520_000,
    chg1h: 2.6,
    chgOverrides: { "5m": 1.9, "15m": 2.9, "1d": 6.8 }, // Pump & Big Movers
    oiChg1h: 5.4,
    oiChgOverrides: { "5m": 3.8, "15m": 4.9 }, // OI Spike (> 2.5)
    vlt1h: 1.85,
    change7dPct: 12.4,
    change30dPct: 28.5,
    maxLeverage: 100,
    isZeroFee: true,
    isNew: false,
    isHot: true,
    sectors: ["LAYER1"],
  },
  {
    base: "SUI",
    price: 3.42,
    oiUsd: 195_000_000,
    funding: -0.00028, // Negative funding -> Squeeze scanner
    ticks5m: 430,
    rvol: 2.45,
    mcap: 9_800_000_000,
    basisPct: -0.22,
    spreadBps: 1.2,
    rangePos24h: 79,
    vol24: 410_000_000,
    trades24: 260_000,
    chg1h: 3.4,
    chgOverrides: { "5m": 1.6, "15m": 3.2, "1d": 8.4 }, // Squeeze + Pump + Big Movers
    oiChg1h: 3.6,
    vlt1h: 2.1,
    change7dPct: 18.2,
    change30dPct: 41.0,
    maxLeverage: 75,
    isZeroFee: false,
    isNew: false,
    isHot: true,
    sectors: ["LAYER1"],
  },
  {
    base: "PEPE",
    price: 0.00001234,
    oiUsd: 142_000_000,
    funding: 0.00085, // High Funding (> 0.03%)
    ticks5m: 510,
    rvol: 2.15,
    mcap: 5_200_000_000,
    basisPct: 0.34,
    spreadBps: 1.8,
    rangePos24h: 82,
    vol24: 380_000_000,
    trades24: 310_000,
    chg1h: 4.1,
    chgOverrides: { "5m": 1.1, "15m": 2.1, "1d": 11.5 },
    oiChg1h: 4.2,
    vlt1h: 2.6,
    change7dPct: 24.0,
    change30dPct: 55.2,
    maxLeverage: 50,
    isZeroFee: false,
    isNew: true,
    isHot: true,
    sectors: ["MEME"],
  },
  {
    base: "DOGE",
    price: 0.3125,
    oiUsd: 310_000_000,
    funding: 0.00011,
    ticks5m: 340,
    rvol: 1.35,
    mcap: 45_000_000_000,
    basisPct: 0.05,
    spreadBps: 0.9,
    rangePos24h: 52,
    vol24: 290_000_000,
    trades24: 185_000,
    chg1h: -1.35,
    chgOverrides: { "5m": -0.6, "15m": -1.1, "1d": -3.8 },
    oiChg1h: -1.1,
    vlt1h: 1.4,
    change7dPct: -4.2,
    change30dPct: 8.4,
    maxLeverage: 75,
    isZeroFee: false,
    isNew: false,
    isHot: false,
    sectors: ["MEME"],
  },
  {
    base: "XRP",
    price: 1.485,
    oiUsd: 420_000_000,
    funding: 0.00009,
    ticks5m: 290,
    rvol: 0.95,
    mcap: 84_000_000_000,
    basisPct: 0.03,
    spreadBps: 0.7,
    rangePos24h: 45,
    vol24: 260_000_000,
    trades24: 140_000,
    chg1h: -0.75,
    chgOverrides: { "5m": -0.3, "15m": -0.5, "1d": -1.9 },
    oiChg1h: 0.4,
    vlt1h: 1.05,
    change7dPct: 1.8,
    change30dPct: 19.6,
    maxLeverage: 100,
    isZeroFee: false,
    isNew: false,
    isHot: false,
    sectors: ["PAYMENTS"],
  },
  {
    base: "HYPE",
    price: 24.8,
    oiUsd: 165_000_000,
    funding: 0.00022,
    ticks5m: 380,
    rvol: 1.9,
    mcap: 8_200_000_000,
    basisPct: 0.14,
    spreadBps: 1.4,
    rangePos24h: 69,
    vol24: 175_000_000,
    trades24: 120_000,
    chg1h: 1.9,
    oiChg1h: 2.1,
    vlt1h: 1.75,
    change7dPct: 15.1,
    change30dPct: 37.4,
    maxLeverage: 50,
    isZeroFee: true,
    isNew: true,
    isHot: false,
    sectors: ["DEFI"],
  },
  {
    base: "AI16Z",
    price: 0.845,
    oiUsd: 38_000_000,
    funding: 0.00014,
    ticks5m: 145,
    rvol: 1.65,
    mcap: 920_000_000,
    basisPct: 0.07,
    spreadBps: 2.1,
    rangePos24h: 58,
    vol24: 45_000_000,
    trades24: 62_000,
    chg1h: 1.25,
    oiChg1h: 1.6,
    vlt1h: 2.3,
    change7dPct: 9.4,
    change30dPct: 22.0,
    maxLeverage: 25,
    isZeroFee: false,
    isNew: true,
    isHot: false,
    sectors: ["AIAPPLICATIONLAYER"],
  },
  {
    base: "NVDA",
    price: 138.45,
    oiUsd: 18_500_000,
    funding: 0.00005,
    ticks5m: 65,
    rvol: 0.85,
    mcap: null,
    basisPct: 0.01,
    spreadBps: 2.5,
    rangePos24h: 63,
    vol24: 24_000_000,
    trades24: 18_000,
    chg1h: 0.65,
    oiChg1h: 0.5,
    vlt1h: 0.6,
    change7dPct: 2.5,
    change30dPct: 7.2,
    maxLeverage: 20,
    isZeroFee: false,
    isNew: false,
    isHot: false,
    sectors: ["US_STOCKS"],
  },
  {
    base: "TSLA",
    price: 342.1,
    oiUsd: 14_200_000,
    funding: 0.00004,
    ticks5m: 52,
    rvol: 0.78,
    mcap: null,
    basisPct: -0.02,
    spreadBps: 2.8,
    rangePos24h: 38,
    vol24: 19_000_000,
    trades24: 14_500,
    chg1h: -0.8,
    oiChg1h: -0.4,
    vlt1h: 0.85,
    change7dPct: -1.9,
    change30dPct: 4.5,
    maxLeverage: 20,
    isZeroFee: false,
    isNew: false,
    isHot: false,
    sectors: ["US_STOCKS"],
  },
];

export function createScreenerFixture(exchange = "mexc", options = {}) {
  const ex = EXCHANGES.includes(exchange) ? exchange : "mexc";
  const allRows = BASE_COINS.map((coin) => buildRow(coin, ex));
  const requestedSymbols = Array.isArray(options.symbols) && options.symbols.length > 0
    ? new Set(options.symbols.map((s) => s.toUpperCase()))
    : null;
  const rows = requestedSymbols ? allRows.filter((r) => requestedSymbols.has(r.symbol.toUpperCase())) : allRows;

  return {
    asOf: options.asOf ?? 1764145000000,
    rows,
    totalContracts: rows.length,
    klineSymbolsCount: rows.length,
    oiHistoryMinutes: 15,
    quality: "full",
    ...(options.warning ? { warning: options.warning } : {}),
  };
}

export function createKlinesFixture(options = {}) {
  const exchange = (options.exchange || "mexc").toLowerCase();
  const symbol = (options.symbol || "BTC_USDT").toUpperCase();
  const interval = String(options.interval || "15");
  const count = Number.isFinite(options.count) ? options.count : 160;

  const intervalSecondsMap = {
    "1": 60,
    "5": 300,
    "15": 900,
    "60": 3600,
    "240": 14400,
    D: 86400,
    "1D": 86400,
  };
  const intervalSeconds = intervalSecondsMap[interval] ?? 900;
  const endSec = Math.floor(1764145000 / intervalSeconds) * intervalSeconds;
  const basePrice = symbol.startsWith("BTC")
    ? 60400
    : symbol.startsWith("ETH")
      ? 3230
      : symbol.startsWith("SOL")
        ? 184
        : symbol.startsWith("PEPE")
          ? 0.0000121
          : 2.5;

  const bars = [];
  let prevClose = basePrice;
  for (let i = 0; i < count; i += 1) {
    const time = endSec - (count - 1 - i) * intervalSeconds;
    const step = Math.sin(i * 0.25) * 0.004 + 0.0005;
    const open = prevClose;
    const close = Number((open * (1 + step)).toFixed(basePrice < 0.01 ? 8 : 2));
    const high = Number((Math.max(open, close) * 1.0025).toFixed(basePrice < 0.01 ? 8 : 2));
    const low = Number((Math.min(open, close) * 0.9975).toFixed(basePrice < 0.01 ? 8 : 2));
    const volume = Number((120_000 + Math.abs(Math.cos(i * 0.3)) * 280_000).toFixed(2));
    bars.push({ time, open, high, low, close, volume });
    prevClose = close;
  }

  return {
    exchange,
    symbol,
    interval,
    intervalSeconds,
    bars,
  };
}

export function createPerformersFixture(period = "24h") {
  const validPeriods = ["24h", "7d", "30d", "90d", "1y"];
  const normalizedPeriod = validPeriods.includes(period) ? period : "24h";

  const makePerformer = (cfg, mult = 1) => ({
    symbol: `${cfg.base}_USDT`,
    price: cfg.price,
    change24h: Number((cfg.chg24 * mult).toFixed(2)),
    change7d: Number((cfg.chg7d * mult).toFixed(2)),
    change30d: Number((cfg.chg30d * mult).toFixed(2)),
    change90d: Number((cfg.chg90d * mult).toFixed(2)),
    change1y: Number((cfg.chg1y * mult).toFixed(2)),
    volume24: cfg.vol24,
    oiUsd: cfg.oiUsd,
    funding: cfg.funding,
    mcap: cfg.mcap,
    basisPct: cfg.basisPct,
    rangePos24h: cfg.rangePos24h,
    maxLeverage: cfg.maxLeverage,
    isZeroFee: Boolean(cfg.isZeroFee),
    isNew: Boolean(cfg.isNew),
    isHot: Boolean(cfg.isHot),
    sectors: cfg.sectors,
  });

  const gainersRaw = [
    { base: "PEPE", price: 0.00001234, chg24: 18.4, chg7d: 32.1, chg30d: 68.5, chg90d: 112.0, chg1y: 280.4, vol24: 380_000_000, oiUsd: 142_000_000, funding: 0.00085, mcap: 5_200_000_000, basisPct: 0.34, rangePos24h: 88, maxLeverage: 50, isZeroFee: false, isNew: true, isHot: true, sectors: ["MEME"] },
    { base: "SOL", price: 185.42, chg24: 11.2, chg7d: 21.4, chg30d: 42.8, chg90d: 74.5, chg1y: 190.2, vol24: 980_000_000, oiUsd: 540_000_000, funding: 0.00018, mcap: 87_000_000_000, basisPct: 0.11, rangePos24h: 85, maxLeverage: 100, isZeroFee: true, isNew: false, isHot: true, sectors: ["LAYER1"] },
    { base: "SUI", price: 3.42, chg24: 8.4, chg7d: 18.2, chg30d: 41.0, chg90d: 89.3, chg1y: 215.0, vol24: 410_000_000, oiUsd: 195_000_000, funding: -0.00028, mcap: 9_800_000_000, basisPct: -0.22, rangePos24h: 79, maxLeverage: 75, isZeroFee: false, isNew: false, isHot: true, sectors: ["LAYER1"] },
    { base: "BTC", price: 60609.5, chg24: 4.2, chg7d: 9.6, chg30d: 19.4, chg90d: 35.8, chg1y: 94.1, vol24: 2_450_000_000, oiUsd: 1_850_000_000, funding: 0.00012, mcap: 1_190_000_000_000, basisPct: 0.08, rangePos24h: 74, maxLeverage: 200, isZeroFee: false, isNew: false, isHot: true, sectors: ["LAYER1"] },
    { base: "MICRO", price: 0.42, chg24: 14.5, chg7d: 25.0, chg30d: 31.2, chg90d: 48.0, chg1y: 72.0, vol24: 320_000, oiUsd: 210_000, funding: 0.00002, mcap: 12_000_000, basisPct: 0.05, rangePos24h: 82, maxLeverage: 20, isZeroFee: false, isNew: true, isHot: false, sectors: ["DEFI"] },
  ];

  const losersRaw = [
    { base: "DOGE", price: 0.3125, chg24: -7.8, chg7d: -12.4, chg30d: -18.2, chg90d: -24.5, chg1y: -15.0, vol24: 290_000_000, oiUsd: 310_000_000, funding: 0.00011, mcap: 45_000_000_000, basisPct: -0.09, rangePos24h: 18, maxLeverage: 75, isZeroFee: false, isNew: false, isHot: false, sectors: ["MEME"] },
    { base: "XRP", price: 1.485, chg24: -4.6, chg7d: -8.1, chg30d: -11.5, chg90d: -14.2, chg1y: -6.4, vol24: 260_000_000, oiUsd: 420_000_000, funding: 0.00009, mcap: 84_000_000_000, basisPct: -0.04, rangePos24h: 24, maxLeverage: 100, isZeroFee: false, isNew: false, isHot: false, sectors: ["PAYMENTS"] },
    { base: "TSLA", price: 342.1, chg24: -2.9, chg7d: -5.2, chg30d: -9.8, chg90d: -11.0, chg1y: -4.2, vol24: 19_000_000, oiUsd: 14_200_000, funding: 0.00004, mcap: null, basisPct: -0.02, rangePos24h: 31, maxLeverage: 20, isZeroFee: false, isNew: false, isHot: false, sectors: ["US_STOCKS"] },
    { base: "TINY", price: 0.15, chg24: -12.4, chg7d: -22.0, chg30d: -34.0, chg90d: -42.0, chg1y: -61.0, vol24: 250_000, oiUsd: 110_000, funding: -0.0001, mcap: 5_000_000, basisPct: -0.15, rangePos24h: 12, maxLeverage: 20, isZeroFee: false, isNew: false, isHot: false, sectors: ["MEME"] },
  ];

  const keyFor = (p) => {
    if (p === "7d") return "change7d";
    if (p === "30d") return "change30d";
    if (p === "90d") return "change90d";
    if (p === "1y") return "change1y";
    return "change24h";
  };

  const k = keyFor(normalizedPeriod);
  const gainers = gainersRaw
    .map((r) => makePerformer(r, 1))
    .sort((a, b) => (b[k] ?? 0) - (a[k] ?? 0));
  const losers = losersRaw
    .map((r) => makePerformer(r, 1))
    .sort((a, b) => (a[k] ?? 0) - (b[k] ?? 0));

  return {
    asOf: 1764145000000,
    period: normalizedPeriod,
    totalContracts: 520,
    gainers,
    losers,
  };
}

export function createSpaghettiFixture(exchange = "mexc") {
  const ex = EXCHANGES.includes(exchange) ? exchange : "mexc";
  const specs = [
    { base: "BTC", amount24: 2_450_000_000, basePrice: 60000, drift: 0.0003 },
    { base: "ETH", amount24: 1_120_000_000, basePrice: 3200, drift: 0.0002 },
    { base: "SOL", amount24: 980_000_000, basePrice: 175, drift: 0.0008 },
    { base: "SUI", amount24: 410_000_000, basePrice: 3.1, drift: 0.0011 },
    { base: "PEPE", amount24: 380_000_000, basePrice: 0.000011, drift: 0.0014 },
    { base: "DOGE", amount24: 290_000_000, basePrice: 0.32, drift: -0.0004 },
    { base: "XRP", amount24: 260_000_000, basePrice: 1.5, drift: -0.0002 },
    { base: "HYPE", amount24: 175_000_000, basePrice: 23.5, drift: 0.0006 },
    { base: "AI16Z", amount24: 45_000_000, basePrice: 0.81, drift: 0.0005 },
    { base: "NVDA", amount24: 24_000_000, basePrice: 137.0, drift: 0.00015 },
    { base: "TSLA", amount24: 19_000_000, basePrice: 345.0, drift: -0.00035 },
  ];

  const bars = 180;
  const rows = specs.map((spec, idx) => {
    const symbol = SYMBOL_MAP[ex]?.[spec.base] ?? `${spec.base}_USDT`;
    const close = [];
    const vol = [];
    for (let i = 0; i < bars; i += 1) {
      const c = spec.basePrice * (1 + spec.drift * i + Math.sin(i * 0.2 + idx) * 0.004);
      const v = (spec.amount24 / bars) * (0.7 + 0.6 * Math.abs(Math.sin(i * 0.3 + idx)));
      close.push(Number(c.toFixed(spec.basePrice < 0.01 ? 8 : 4)));
      vol.push(Math.round(v));
    }
    return {
      symbol,
      amount24: spec.amount24,
      close,
      vol,
    };
  });

  return {
    asOf: 1764145000000,
    rows,
  };
}

export function createJournalEmptyFixture(range = "all") {
  return {
    overview: {
      asOf: 1764145000000,
      timezone: "UTC",
      baseCurrency: "USDT",
      rangeKey: range,
      tradeCount: 0,
      winRate: 0,
      profitFactor: 0,
      expectancy: 0,
      netPnl: 0,
      avgWin: 0,
      avgLoss: 0,
      leakBuckets: [
        { key: "POST_LOSS_CHASE", label: "Post-loss chase", tradeCount: 0, grossPnl: 0 },
        { key: "OVERTRADING_CLUSTER", label: "Overtrading cluster", tradeCount: 0, grossPnl: 0 },
        { key: "HIGH_FREQUENCY_SESSION", label: "High-frequency session", tradeCount: 0, grossPnl: 0 },
        { key: "REVENGE_STREAK", label: "Revenge streak", tradeCount: 0, grossPnl: 0 },
        { key: "NO_SETUP_PROXY", label: "No-setup proxy", tradeCount: 0, grossPnl: 0 },
      ],
      tradesWithoutLeaksPnl: 0,
      dailyLossStopTriggers: 0,
      consecutiveLossStopTriggers: 0,
      warnings: [
        "MEXC API error (402): API Key expired",
        "No closed trade history was returned by MEXC private endpoints.",
      ],
    },
    trades: [],
    symbolStats: [],
    holdTimeAnalysis: {
      avgWinHold: 0,
      avgLossHold: 0,
      holdDifference: 0,
      implication: "No closed trades available in selected range.",
    },
    periodComparison: null,
  };
}

export function createJournalAiUnavailableFixture() {
  return {
    title: "AI insights unavailable",
    confidence: "low",
    whatWeFound: {
      statement: "No Trade Data available for statistical analysis.",
      pValueText: "N/A",
      significant: false,
      effectSizeText: "N/A",
    },
    whyItMatters: "Load a Demo Session or import CSV trade history to evaluate behavioral leaks.",
    psychology: {
      biasName: "Insufficient Sample",
      explanation: "At least a few closed trades are needed to measure behavioral patterns.",
      reference: "Behavioral Finance Baseline",
    },
    whatToDo: {
      primaryAction: {
        title: "Inspect Leak Trades",
        description: "Review trades flagged by behavioral leak heuristics.",
        cta: "Filter Leak Trades",
      },
      secondaryAction: {
        title: "Review Losing Trades",
        description: "Audit loss magnitude and hold-time asymmetry.",
        cta: "Show Losing Trades",
      },
    },
    basis: {
      tradesAnalyzed: 0,
      minimumRequired: 30,
    },
  };
}

export function createTradeChartFixture(params = {}) {
  const symbol = (params.symbol || "BTC_USDT").toUpperCase();
  const openTime = Number(params.openTime) || 1764135000000;
  const closeTime = Number(params.closeTime) || openTime + 45 * 60_000;
  const windowStart = openTime - 2 * 3600_000;
  const windowEnd = closeTime + 2 * 3600_000;
  const step = 5 * 60_000;
  const basePrice = Number(params.entryPrice) || 60500;
  const exitPrice = Number(params.exitPrice) || basePrice * 1.008;

  const points = [];
  for (let ts = windowStart; ts <= windowEnd; ts += step) {
    const progress = (ts - windowStart) / Math.max(1, windowEnd - windowStart);
    const close = Number((basePrice + (exitPrice - basePrice) * progress + Math.sin(progress * 10) * (basePrice * 0.002)).toFixed(2));
    points.push({ timestamp: ts, close });
  }

  return {
    symbol,
    interval: "Min5",
    points,
    entry: { timestamp: openTime, price: basePrice },
    exit: { timestamp: closeTime, price: exitPrice },
    windowStart,
    windowEnd,
  };
}
