"use client";

import dynamic from "next/dynamic";
import type { ExchangeId } from "@/lib/exchange";

const ScreenerNoSSR = dynamic(() => import("@/components/Screener"), {
  ssr: false,
  loading: () => (
    <div className="min-h-dvh bg-[#0a0a0a] text-[#a3a3a3] flex items-center justify-center text-sm">
      Loading screener...
    </div>
  ),
});

export default function ScreenerShell({ exchange = "mexc" }: { exchange?: ExchangeId }) {
  return <ScreenerNoSSR exchange={exchange} />;
}
