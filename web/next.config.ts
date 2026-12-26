import type { NextConfig } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { randomUUID } from "node:crypto";

export default function config(phase: string): NextConfig {
  const building = phase === PHASE_PRODUCTION_BUILD;
  return {
    env: {
      LUNAR_BUILD_ID: building ? randomUUID() : "development",
      LUNAR_RELEASED_AT: building
        ? new Date().toISOString()
        : "1970-01-01T00:00:00.000Z",
    },
    serverExternalPackages: ["@neteasecloudmusicapienhanced/api", "qqmusic-api-enhanced"],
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
}
