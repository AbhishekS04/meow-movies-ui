import { initBulletproofDns } from "./src/lib/dns-bootstrap";
initBulletproofDns();

import { defineConfig } from "@lovable.dev/vite-tanstack-config";

const nitroPreset = (process.env.NITRO_PRESET ||
  (process.env.NETLIFY ? "netlify" : "vercel")) as string;

export default defineConfig({
  nitro: {
    preset: nitroPreset,
    ...(nitroPreset === "node-server"
      ? {
          output: {
            dir: "dist",
            serverDir: "dist/server",
            publicDir: "dist/client",
          },
          compressPublicAssets: {
            gzip: true,
            brotli: true,
          },
        }
      : {}),
  },
  tanstackStart: {
    server: { entry: "server" },
    serverFns: {
      disableCsrfMiddlewareWarning: true,
    },
  },
  vite: {
    server: {
      proxy: {
        "/api/tmdb-img": {
          target: "https://image.tmdb.org",
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/tmdb-img/, "/t/p"),
        },
      },
    },
  },
});
