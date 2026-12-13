import { createFileRoute } from "@tanstack/react-router";
import { getPublicPlayerOrigin } from "@/lib/backend";

export const Route = createFileRoute("/api/runtime-config")({
  server: {
    handlers: {
      GET: async () => {
        const playerOrigin = getPublicPlayerOrigin();
        return Response.json(
          {
            playerOrigin,
            hasBackend: Boolean(playerOrigin),
            mode: playerOrigin ? "live" : "demo",
          },
          {
            headers: {
              "cache-control": "no-store",
            },
          },
        );
      },
    },
  },
});
