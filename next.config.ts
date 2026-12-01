import type { NextConfig } from "next";
const config: NextConfig = {
  poweredByHeader: false,
  turbopack: {
    resolveAlias: {
      "@/lib/bundled-playback-catalog": {
        browser: "./src/lib/empty-playback-catalog.ts",
      },
    },
  },
  serverExternalPackages: ["@vercel/sandbox"],
  outputFileTracingIncludes: {
    "/api/generate": [
      "./.orbsie/manifold-preflight/worker.mjs",
      "./public/modeling/manifold.wasm",
    ],
    "/api/chatgpt/*": [
      "./.orbsie/chatgpt-host/server.mjs",
      "./.orbsie/chatgpt-host/package.json",
    ],
    "/api/publish": [
      "./public/player/runtime.js",
      "./public/player/runtime.css",
      "./public/player/generated-geometry-worker.js",
      "./public/player/asset-standalone-worker.js",
      "./public/models/**/*.glb",
      "./public/materials/*.pbr",
      "./assets/catalog/licenses/**/*",
    ],
    "/api/catalog/provenance": ["./assets/catalog/licenses/**/*"],
  },
  async rewrites() {
    return {
      fallback: [
        { source: "/materials/:file", destination: "/api/materials/:file" },
      ],
    };
  },
  async headers() {
    return [
      {
        source: "/materials/:path*",
        headers: [
          { key: "Content-Type", value: "application/octet-stream" },
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(self), geolocation=()",
          },
        ],
      },
    ];
  },
};
export default config;
