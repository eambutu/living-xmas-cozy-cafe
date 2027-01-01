import type { NextConfig } from "next";

const skipNextChecks = process.env.CI_SKIP_NEXT_CHECKS === "1";

const nextConfig: NextConfig = {
  webpack(config, { isServer }) {
    // Let Next load its own native image codec instead of bundling libvips.
    if (isServer) config.externals.push({ "next/dist/server/image-optimizer": "commonjs next/dist/server/image-optimizer" });
    return config;
  },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: "frame-src 'none'; object-src 'none'; base-uri 'none'" },
        { key: "X-Content-Type-Options", value: "nosniff" },
      ],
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
