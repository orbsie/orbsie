import { readdir } from "node:fs/promises";
import type { NextConfig } from "next";

const modelingWorkerFiles = [
  "./.orbsie/manifold-preflight/worker.mjs",
  "./.orbsie/manifold-preflight/emscripten-module.wasm",
  "./public/modeling/manifold.wasm",
];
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
    "/api/generate": modelingWorkerFiles,
    "/api/generate/review": modelingWorkerFiles,
    "/api/generate/review/queue": modelingWorkerFiles,
    "/api/chatgpt/*": [
      "./.orbsie/chatgpt-host/server.mjs",
      "./.orbsie/chatgpt-host/package.json",
    ],
    "/api/chatgpt/review": modelingWorkerFiles,
    "/api/publish": [
      "./public/player/runtime.js",
      "./public/player/runtime.css",
      "./public/player/generated-geometry-worker.js",
      "./public/player/asset-standalone-worker.js",
      "./public/player/rigid-body.js",
      "./public/player/rigid-body-LICENSE.txt",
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
    const staticMaterials = (await readdir("public/materials"))
      .filter((file) => /^[a-f0-9]{64}\.pbr$/.test(file))
      .map((file) => ({
        source: `/materials/${file}`,
        headers: [
          { key: "Content-Type", value: "application/octet-stream" },
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      }));
    return [
      ...staticMaterials,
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
