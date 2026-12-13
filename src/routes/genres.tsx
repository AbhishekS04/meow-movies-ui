import { createFileRoute, Link, Outlet, useMatchRoute } from "@tanstack/react-router";
import { GENRES, moviesByGenre } from "@/data/movies";
import { PageHeader } from "@/components/PageHeader";
import SpotlightCard from "@/components/SpotlightCard";

const GRADIENTS = [
  "from-rose-600 to-fuchsia-700",
  "from-amber-500 to-rose-600",
  "from-cyan-500 to-blue-700",
  "from-emerald-500 to-teal-700",
  "from-violet-600 to-indigo-700",
  "from-pink-500 to-purple-700",
  "from-orange-500 to-red-700",
  "from-sky-500 to-indigo-700",
  "from-lime-500 to-emerald-700",
  "from-yellow-500 to-orange-700",
];

function GenresPage() {
  const matchRoute = useMatchRoute();
  // /genres is both a page and the parent of /genres/$slug; without an
  // <Outlet> the child route's content never renders.
  if (matchRoute({ to: "/genres/$slug" })) return <Outlet />;

  return (
    <div className="page-enter">
      <PageHeader eyebrow="Browse" title="Genres" description="Find your mood. Pick a flavor." />
      <div className="max-w-[1600px] mx-auto px-4 md:px-10 pb-12 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4 md:gap-5">
        {GENRES.map((g, i) => {
          const sample = moviesByGenre(g)[0];
          return (
            <Link
              key={g}
              to="/genres/$slug"
              params={{ slug: g.toLowerCase() }}
              className="group block rounded-3xl"
            >
              <SpotlightCard
                spotlightColor="rgba(255, 255, 255, 0.24)"
                className={`relative aspect-[16/10] rounded-3xl overflow-hidden bg-gradient-to-br ${GRADIENTS[i % GRADIENTS.length]} border border-white/15 group-hover:scale-[1.03] transition-transform duration-300 shadow-2xl p-0`}
              >
                {sample && (
                  <img
                    src={sample.poster}
                    alt=""
                    className="absolute inset-0 h-full w-full object-cover mix-blend-overlay opacity-60 group-hover:opacity-80 transition duration-500"
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent" />
                <div className="relative z-10 h-full p-4 flex flex-col justify-end">
                  <span className="ame-kicker text-white/75 mb-1">Genre</span>
                  <h3 className="text-xl md:text-2xl font-bold ame-display text-white drop-shadow-lg">
                    {g}
                  </h3>
                </div>
              </SpotlightCard>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

export const Route = createFileRoute("/genres")({
  head: () => ({ meta: [{ title: "Genres — MeowMovies" }] }),
  component: GenresPage,
});
