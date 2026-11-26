"use client";

import dynamic from "next/dynamic";

const PerformersNoSSR = dynamic(() => import("@/components/PerformersPage"), {
  ssr: false,
  loading: () => (
    <div className="min-h-dvh bg-[#0a0a0a] text-[#a3a3a3] flex items-center justify-center text-sm">
      Loading performers...
    </div>
  ),
});

export default function PerformersShell() {
  return <PerformersNoSSR />;
}
