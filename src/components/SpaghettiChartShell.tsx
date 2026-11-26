"use client";

import dynamic from "next/dynamic";
import type { ExchangeId } from "@/lib/exchange";

const SpaghettiNoSSR = dynamic(() => import("@/components/SpaghettiChartPage"), {
  ssr: false,
  loading: () => (
    <div className="min-h-dvh bg-[#0a0a0a] text-[#a3a3a3] flex items-center justify-center text-sm">
      Loading spaghetti page...
    </div>
  ),
});

export default function SpaghettiChartShell({ mode, exchange = "mexc" }: { mode: "price" | "volume"; exchange?: ExchangeId }) {
  return <SpaghettiNoSSR mode={mode} exchange={exchange} />;
}
