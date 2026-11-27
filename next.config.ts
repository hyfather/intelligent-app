import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  experimental: {
    serverActions: { bodySizeLimit: "4kb" },
  },
  // The loop's scripts live in this repo but never ship in the Vercel bundle.
  outputFileTracingExcludes: { "*": ["loop/**", ".data/**"] },
};

export default config;
