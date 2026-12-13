import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/components/PageHeader";
import { InfiniteGrid } from "@/components/InfiniteGrid";

export const Route = createFileRoute("/movies")({
  head: () => ({ meta: [{ title: "Movies — MeowMovies" }] }),
  component: MoviesPage,
});

function MoviesPage() {
  return (
    <div>
      <PageHeader
        eyebrow="Library"
        title="Movies"
        description="Feature-length stories from every corner of the globe — updated daily."
      />
      <InfiniteGrid endpoint="discover/movie" />
    </div>
  );
}
