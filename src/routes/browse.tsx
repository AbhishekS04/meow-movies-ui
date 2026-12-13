import { createFileRoute, useNavigate, type SearchSchemaInput } from "@tanstack/react-router";
import { motion } from "motion/react";
import { PageHeader } from "@/components/PageHeader";
import { InfiniteGrid } from "@/components/InfiniteGrid";
import type { BrowseEndpoint } from "@/hooks/useInfiniteScroll";

const TABS: { label: string; endpoint: BrowseEndpoint }[] = [
  { label: "Discover", endpoint: "discover/movie" },
  { label: "Popular", endpoint: "movie/popular" },
  { label: "Top Rated", endpoint: "movie/top_rated" },
  { label: "Trending", endpoint: "trending/movie/week" },
  { label: "In Theaters", endpoint: "movie/now_playing" },
  { label: "Coming Soon", endpoint: "movie/upcoming" },
];

const ALLOWED = new Set<string>(TABS.map((t) => t.endpoint));

function validateBrowseSearch(
  raw: { endpoint?: string } & Record<string, unknown> & SearchSchemaInput,
): { endpoint: string } {
  return {
    endpoint: typeof raw.endpoint === "string" ? raw.endpoint : "discover/movie",
  };
}

export const Route = createFileRoute("/browse")({
  head: () => ({ meta: [{ title: "Browse — MeowMovies" }] }),
  validateSearch: validateBrowseSearch,
  component: BrowsePage,
});

function BrowsePage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const activeEndpoint = (
    ALLOWED.has(search.endpoint) ? search.endpoint : "discover/movie"
  ) as BrowseEndpoint;
  const isDiscover = activeEndpoint === "discover/movie";

  return (
    <div className="page-enter">
      <PageHeader eyebrow="Browse" title="Explore Everything" />
      <div className="max-w-[1600px] mx-auto px-4 md:px-10 pt-1 pb-2">
        <div className="inline-flex max-w-full items-center gap-1 overflow-x-auto scrollbar-hide rounded-full glass-liquid p-1">
          {TABS.map((tab) => {
            const active = activeEndpoint === tab.endpoint;
            return (
              <button
                type="button"
                key={tab.endpoint}
                onClick={() => void navigate({ to: "/browse", search: { endpoint: tab.endpoint } })}
                className={`relative shrink-0 h-8 px-4 rounded-full text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                  active ? "text-black font-semibold" : "text-white/70 hover:text-white"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="browse-tab-puck"
                    transition={{ type: "spring", stiffness: 380, damping: 32 }}
                    className="absolute inset-0 rounded-full bg-white shadow-sm"
                  />
                )}
                <span className="relative z-10">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>
      <InfiniteGrid key={activeEndpoint} endpoint={activeEndpoint} showFilters={isDiscover} />
    </div>
  );
}
