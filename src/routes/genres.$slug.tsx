import { createFileRoute, type SearchSchemaInput } from "@tanstack/react-router";
import { PageHeader } from "@/components/PageHeader";
import { ServerPagedGrid } from "@/components/ServerPagedGrid";
import { loadCatalogPage, type CatalogPage } from "@/lib/catalog-loader";

function slugToGenre(slug: string): string {
  const clean = slug.toLowerCase().replace(/-/g, " ");
  if (clean === "sci fi") return "science fiction";
  return clean;
}

function validateGenreSearch(
  raw: { page?: number; sort?: string } & Record<string, unknown> & SearchSchemaInput,
): { page: number; sort: string } {
  const n = Number(raw.page);
  return {
    page: Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1,
    sort: typeof raw.sort === "string" && raw.sort ? raw.sort : "popularity.desc",
  };
}

export const Route = createFileRoute("/genres/$slug")({
  head: ({ params }) => ({
    meta: [{ title: `${params.slug} Movies — MeowMovies` }],
  }),
  validateSearch: validateGenreSearch,
  loaderDeps: ({ search }) => ({ page: search.page, sort: search.sort }),
  loader: async ({ params, deps }) => {
    const { page = 1, sort = "popularity.desc" } = deps as { page?: number; sort?: string };
    return await loadCatalogPage({
      endpoint: "discover/movie",
      genre: slugToGenre(params.slug),
      page,
      sort,
    });
  },
  component: GenrePage,
});

function GenrePage() {
  const { slug } = Route.useParams();
  const data = Route.useLoaderData() as CatalogPage;
  const search = Route.useSearch();
  const title = slug.charAt(0).toUpperCase() + slug.slice(1).replace(/-/g, " ");

  if (!data) return null;

  return (
    <div>
      <PageHeader
        eyebrow="Genre"
        title={title}
        description={`The best ${title.toLowerCase()} movies — sorted by popularity.`}
      />
      <ServerPagedGrid
        movies={data.movies}
        totalPages={data.totalPages}
        totalResults={data.totalResults}
        page={data.page}
        error={data.error}
        currentSearch={search}
        showSort
      />
    </div>
  );
}
