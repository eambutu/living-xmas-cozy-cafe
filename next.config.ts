import type { NextConfig } from "next";

const skipNextChecks = process.env.CI_SKIP_NEXT_CHECKS === "1";

const nextConfig: NextConfig = {
  async headers() {
    return [{
      source: "/:path*",
      headers: [{ key: "Content-Security-Policy", value: "frame-src https://www.youtube-nocookie.com" }],
    }];
  },
  transpilePackages: ["three"],
  ...(skipNextChecks
    ? {
        eslint: { ignoreDuringBuilds: true },
        typescript: { ignoreBuildErrors: true },
      }
    : {}),
};

export default nextConfig;
