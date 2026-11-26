import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    root:
      typeof __dirname !== "undefined"
        ? path.resolve(__dirname)
        : process.cwd(),
  },
};

export default nextConfig;
