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
    serverFns: {
      disableCsrfMiddlewareWarning: true,
    },
  },
});
