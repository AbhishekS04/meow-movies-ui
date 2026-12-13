import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import tsconfigPaths from "vite-tsconfig-paths";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import path from "path";
import fs from "fs";

function resolveBuiltinWebVersion(): string {
  const fromEnv = process.env.VITE_APP_WEB_VERSION?.trim();
  if (fromEnv) return fromEnv;
  try {
    const manifestPath = path.resolve(__dirname, "public/api/app-update.json");
    if (fs.existsSync(manifestPath)) {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf-8")) as { webVersion?: string };
      if (parsed.webVersion?.trim()) return parsed.webVersion.trim();
    }
  } catch {
    /* ignore malformed manifest */
  }
  return "1.0.0";
}

export default defineConfig({
  plugins: [
    tsconfigPaths(),
    tailwindcss(),
    {
      name: "stub-mobile-server-api-routes",
      enforce: "pre",
      load(id) {
        const cleanId = id.split("?")[0].replace(/\\/g, "/");
        const apiMarker = "/src/routes/api/";
        const idx = cleanId.indexOf(apiMarker);
        if (idx === -1 || !cleanId.endsWith(".ts")) return null;
        const rel = cleanId.slice(idx + apiMarker.length);
        // movie/$id.ts and tv/$id.ts export client-callable TMDB detail helpers used by SPA routes
        if (rel === "movie/$id.ts" || rel === "tv/$id.ts") return null;
        const routePath = "/api/" + rel.replace(/\.ts$/, "").replace(/\/index$/, "");
        return `import { createFileRoute } from "@tanstack/react-router";\nexport const Route = createFileRoute(${JSON.stringify(routePath)})({});\n`;
      },
    },
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
      generatedRouteTree: ".tanstack/tmp/routeTree.mobile.gen.ts",
    }),
    react(),
    {
      name: "finalize-mobile-bundle",
      closeBundle() {
        const outDir = path.resolve(__dirname, "dist-mobile");
        const src = path.join(outDir, "index.mobile.html");
        const dest = path.join(outDir, "index.html");
        if (fs.existsSync(src)) {
          fs.renameSync(src, dest);
        }
        // Strip server-only update distribution payloads and unused web-only assets
        // copied from public/ so the mobile bundle and APK stay lean.
        for (const rel of [
          "MeowMovies.apk",
          "updates",
          "api",
          "sw.js",
          "manifest.json",
          "offline.html",
          "og-image.png",
          "screenshot-mobile.png",
          "meowmovies-transparent.svg",
          "meowmovies.svg",
          "favicon.svg",
          "meowmovies-full-transparent.svg",
          "meowmovies-full.svg",
          "meowstream.png",
          "meowmovies.png",
          "icon-512x512.png",
        ]) {
          fs.rmSync(path.join(outDir, rel), { recursive: true, force: true });
        }
      },
    },
  ],
  resolve: {
    dedupe: ["react", "react-dom", "@tanstack/react-query"],
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@tanstack/react-start-original": path.resolve(
        __dirname,
        "./node_modules/@tanstack/react-start/dist/esm/index.js",
      ),
      "@tanstack/react-start": path.resolve(__dirname, "./src/lib/tanstack-start.client.ts"),
      "@tanstack/start-fn-stubs": path.resolve(__dirname, "./src/lib/start-fn-stubs.client.ts"),
      "node:async_hooks": path.resolve(__dirname, "./src/lib/async-storage-polyfill.ts"),
      async_hooks: path.resolve(__dirname, "./src/lib/async-storage-polyfill.ts"),
    },
  },
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
    "import.meta.env.VITE_APP_WEB_VERSION": JSON.stringify(resolveBuiltinWebVersion()),
  },
  build: {
    outDir: "dist-mobile",
    emptyOutDir: true,
    target: "es2020",
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: path.resolve(__dirname, "index.mobile.html"),
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("/motion/") || id.includes("framer-motion")) {
            return "vendor-motion";
          }
          if (id.includes("lucide-react") || id.includes("@hugeicons")) {
            return "vendor-icons";
          }
          if (id.includes("@base-ui/react")) {
            return "vendor-ui";
          }
          if (id.includes("@capacitor/") || id.includes("@capgo/")) {
            return "vendor-capacitor";
          }
          return undefined;
        },
      },
    },
  },
});
