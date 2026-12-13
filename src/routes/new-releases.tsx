import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/components/PageHeader";
import { InfiniteGrid } from "@/components/InfiniteGrid";

export const Route = createFileRoute("/new-releases")({
  head: () => ({ meta: [{ title: "New Releases — MeowMovies" }] }),
  component: NewReleasesPage,
});

function NewReleasesPage() {
  return (
    <div>
      <PageHeader
        eyebrow="Just dropped"
        title="New Releases"
        description="Fresh from theaters and streaming — the latest titles added this week."
      />
      <InfiniteGrid endpoint="movie/now_playing" showFilters={false} />
    </div>
  );
}
