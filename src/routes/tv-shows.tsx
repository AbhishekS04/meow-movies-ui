import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/components/PageHeader";
import { InfiniteGrid } from "@/components/InfiniteGrid";

export const Route = createFileRoute("/tv-shows")({
  head: () => ({ meta: [{ title: "TV Shows — MeowMovies" }] }),
  component: TvShowsPage,
});

function TvShowsPage() {
  return (
    <div>
      <PageHeader
        eyebrow="Series"
        title="TV Shows"
        description="Binge-worthy series across drama, sci-fi, crime and beyond."
      />
      <InfiniteGrid endpoint="discover/tv" showFilters={true} />
    </div>
  );
}
