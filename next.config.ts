import type { NextConfig } from "next";

const skipNextChecks = process.env.CI_SKIP_NEXT_CHECKS === "1";

const nextConfig: NextConfig = {
  transpilePackages: ["three"],
  ...(skipNextChecks
    ? {
        eslint: { ignoreDuringBuilds: true },
        typescript: { ignoreBuildErrors: true },
      }
    : {}),
};

export default nextConfig;
