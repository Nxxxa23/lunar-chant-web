import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@neteasecloudmusicapienhanced/api"],
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
