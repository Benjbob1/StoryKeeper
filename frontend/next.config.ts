import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

// Production is a static export served same-origin by Express (T06); rewrites are
// not allowed with output: "export", so the /api proxy exists only in `next dev`.
export default function config(phase: string): NextConfig {
  if (phase === PHASE_DEVELOPMENT_SERVER) {
    const backend = process.env.BACKEND_URL ?? "http://localhost:3000";
    return {
      rewrites: async () => [{ source: "/api/:path*", destination: `${backend}/api/:path*` }],
    };
  }
  return { output: "export", trailingSlash: true, images: { unoptimized: true } };
}
