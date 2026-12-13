import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/components/PageHeader";
import { InfiniteGrid } from "@/components/InfiniteGrid";

export const Route = createFileRoute("/trending")({
  head: () => ({ meta: [{ title: "Trending — MeowMovies" }] }),
  component: TrendingPage,
});

function TrendingPage() {
  return (
    <div>
      <PageHeader
        eyebrow="What's hot"
        title="Trending This Week"
        description="The most-watched titles across the globe right now."
      />
      <InfiniteGrid endpoint="trending/movie/week" showFilters={false} />
    </div>
  );
}
