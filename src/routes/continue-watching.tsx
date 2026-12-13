import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Play, Clock, Tv, X, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { clearWatchProgress, removeWatchProgress, useInProgress } from "@/lib/watchProgress";
import { resolveInProgressConcurrently, type InProgressMovie } from "@/lib/movie-resolver";
import { MovieImage } from "@/components/MovieImage";
import { toastManager } from "@/components/ui/toast";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/continue-watching")({
  head: () => ({ meta: [{ title: "Continue Watching — MeowMovies" }] }),
  component: ContinueWatchingPage,
});

function ContinueWatchingPage() {
  const inProgress = useInProgress();
  const [movies, setMovies] = useState<InProgressMovie[]>([]);

  useEffect(() => {
    const signal = { cancelled: false };
    void resolveInProgressConcurrently(inProgress, signal).then((resolved) => {
      if (!signal.cancelled) setMovies(resolved);
    });
    return () => {
      signal.cancelled = true;
    };
  }, [inProgress]);

  if (inProgress.length === 0) {
    return (
      <div className="page-enter">
        <PageHeader eyebrow="Resume" title="Continue Watching" />
        <div className="max-w-[1600px] mx-auto px-4 md:px-10 py-10">
          <Empty className="mx-auto max-w-xl rounded-3xl glass-liquid py-16">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Clock className="h-5 w-5 text-white/85" />
              </EmptyMedia>
              <EmptyTitle className="text-white ame-display">Nothing in progress yet</EmptyTitle>
              <EmptyDescription className="text-white/60">
                Start watching any movie or TV show and your progress will sync here automatically.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button
                variant="default"
                className="rounded-full px-6 font-semibold"
                render={<Link to="/browse" />}
              >
                Browse Catalog
              </Button>
            </EmptyContent>
          </Empty>
        </div>
      </div>
    );
  }

  return (
    <div className="page-enter">
      <PageHeader eyebrow="Resume" title="Continue Watching" />
      <div className="max-w-[1600px] mx-auto px-4 md:px-10 pb-12">
        <div className="mb-4 flex items-center justify-between gap-3">
          <p className="text-xs text-white/55">
            {inProgress.length} {inProgress.length === 1 ? "title" : "titles"} in progress
          </p>
          <button
            type="button"
            onClick={() => {
              clearWatchProgress();
              toastManager.add({
                title: "Cleared Continue Watching",
                description: "All resume progress has been removed.",
                type: "info",
              });
            }}
            className="inline-flex items-center gap-1.5 rounded-full glass-pill px-3.5 py-1.5 text-xs font-semibold text-white/80 hover:text-white hover:bg-white/15 transition cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear all
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4 md:gap-5">
          {movies.map((m) => {
            const isTV = m.mediaType === "tv";
            const pct = Math.round(m.progress * 100);
            return (
              <div
                key={`${m.mediaType}:${m.id}`}
                className="group relative rounded-2xl overflow-hidden glass-liquid hover:border-white/25 transition"
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    removeWatchProgress(m.id, m.mediaType);
                    toastManager.add({
                      title: "Removed from Continue Watching",
                      description: m.title,
                      type: "info",
                    });
                  }}
                  aria-label={`Remove ${m.title} from Continue Watching`}
                  title="Remove from Continue Watching"
                  className="absolute top-2.5 right-2.5 z-20 h-7 w-7 grid place-items-center rounded-full bg-black/75 border border-white/20 text-white/85 hover:text-white hover:bg-black/90 hover:scale-105 opacity-95 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 transition cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>

                <Link
                  to={isTV ? "/watch/tv/$id" : "/watch/$id"}
                  params={{ id: m.id }}
                  search={
                    isTV && m.lastSeason ? { s: m.lastSeason, e: m.lastEpisode || 1 } : undefined
                  }
                  className="block"
                >
                  <div className="relative aspect-video w-full overflow-hidden">
                    <MovieImage
                      src={m.poster}
                      alt={m.title}
                      kind="poster"
                      placeholderSeed={Number(m.id) || 0}
                      className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                    {isTV && (
                      <div className="absolute top-2.5 left-2.5 flex items-center gap-1 px-2 py-0.5 rounded-full glass-pill text-[10px] font-bold text-white z-10">
                        <Tv className="h-2.5 w-2.5 text-sky-300" />
                        TV
                      </div>
                    )}
                    <div className="absolute bottom-0 inset-x-0 h-1 bg-white/20">
                      <div
                        className="h-full ame-buffered-bar transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                      <div className="h-12 w-12 grid place-items-center rounded-full bg-white shadow-lg">
                        <Play className="h-5 w-5 fill-current text-black" />
                      </div>
                    </div>
                  </div>
                  <div className="p-3.5">
                    <p className="text-sm font-semibold text-white truncate">{m.title}</p>
                    <p className="text-xs text-white/55 flex items-center gap-1 mt-1">
                      <Clock className="h-3 w-3" />
                      {isTV && m.lastSeason ? `S${m.lastSeason}:E${m.lastEpisode || 1} · ` : ""}
                      {pct}% watched
                    </p>
                  </div>
                </Link>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
