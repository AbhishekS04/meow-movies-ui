import { createFileRoute } from "@tanstack/react-router";
import { loadCatalog } from "@/lib/load-catalog";
import { jsonWithEtag } from "@/lib/app-cache";

export const Route = createFileRoute("/api/catalog/preload")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const force = url.searchParams.get("force") === "1";
        try {
          const data = await loadCatalog(force);
          return jsonWithEtag(
            request,
            data,
            {
              "cache-control": data.isDemo
                ? "no-store"
                : "public, max-age=120, s-maxage=1800, stale-while-revalidate=86400",
              vary: "accept-encoding",
              "x-cache-source": data.isDemo ? "demo" : "live",
            },
            `catalog-preload:${data.isDemo ? "demo" : "live"}:${data.catalog.movies.length}`,
          );
        } catch (err) {
          return Response.json(
            { error: err instanceof Error ? err.message : "Failed to load catalog" },
            { status: 500, headers: { "cache-control": "no-store" } },
          );
        }
      },
    },
  },
});
