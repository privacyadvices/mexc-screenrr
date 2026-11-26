"use client";

import dynamic from "next/dynamic";

const WatchlistNoSSR = dynamic(() => import("@/components/WatchlistPage"), {
  ssr: false,
  loading: () => (
    <div className="min-h-dvh bg-[#0a0a0a] text-[#a3a3a3] flex items-center justify-center text-sm">
      Loading watchlist...
    </div>
  ),
});

export default function WatchlistShell() {
  return <WatchlistNoSSR />;
}
