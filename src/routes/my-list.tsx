import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Heart, Trash2, Loader2 } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { PosterGrid } from "@/components/PosterGrid";
import { type Movie } from "@/data/movies";
import { toggleWatchlist, useWatchlist } from "@/lib/watchlist";
import { resolveWatchlistConcurrently } from "@/lib/movie-resolver";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { toastManager } from "@/components/ui/toast";

export const Route = createFileRoute("/my-list")({
  head: () => ({ meta: [{ title: "My List — MeowMovies" }] }),
  component: MyListPage,
});

// Fix #6: Fetch movies that are in watchlist but not in the SSR cache
// (e.g. added from Browse/Search infinite grid pages).
function MyListPage() {
  const items = useWatchlist();
  const [movies, setMovies] = useState<Movie[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (items.length === 0) {
      setMovies([]);
      return;
    }
    const signal = { cancelled: false };
    setLoading(true);

    void resolveWatchlistConcurrently(items, signal).then((resolved) => {
      if (!signal.cancelled) {
        setMovies(resolved);
        setLoading(false);
      }
    });

    return () => {
      signal.cancelled = true;
    };
  }, [items]);

  return (
    <div className="page-enter">
      <PageHeader
        eyebrow="Saved"
        title="My List"
        description="Everything you've bookmarked for later."
      />
      <div className="max-w-[1600px] mx-auto px-4 md:px-10 pb-12">
        {loading && movies.length === 0 ? (
          <div className="flex items-center justify-center py-24">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
          </div>
        ) : movies.length === 0 ? (
          <Empty className="mx-auto max-w-xl rounded-3xl glass-liquid py-16">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Heart className="h-5 w-5 text-white/85" />
              </EmptyMedia>
              <EmptyTitle className="text-white ame-display">Your list is empty</EmptyTitle>
              <EmptyDescription className="text-white/60">
                Tap the + icon on any movie or series to save it into your library.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button
                variant="default"
                className="rounded-full px-6 font-semibold"
                render={<Link to="/" />}
              >
                Browse catalog
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <>
            <div className="flex items-center justify-between mb-6 rounded-2xl glass-liquid px-4 py-3">
              <p className="text-sm text-white/75 font-medium">
                {movies.length} title{movies.length === 1 ? "" : "s"} saved
              </p>
              <AlertDialog>
                <AlertDialogTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="sm"
                      className="rounded-full glass-pill text-xs text-white/80 hover:text-white gap-2"
                    />
                  }
                >
                  <Trash2 className="h-3.5 w-3.5" /> Clear all
                </AlertDialogTrigger>
                <AlertDialogPopup className="glass-liquid-strong border-white/15 text-white">
                  <AlertDialogHeader>
                    <AlertDialogTitle>Clear My List?</AlertDialogTitle>
                    <AlertDialogDescription className="text-white/65">
                      This removes all {movies.length} saved title
                      {movies.length === 1 ? "" : "s"} from your personal watchlist.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter variant="bare" className="gap-2">
                    <AlertDialogClose
                      render={
                        <Button variant="ghost" className="rounded-full text-white/75">
                          Cancel
                        </Button>
                      }
                    />
                    <AlertDialogClose
                      render={
                        <Button
                          variant="destructive"
                          className="rounded-full"
                          onClick={() => {
                            items.forEach((item) => toggleWatchlist(item.id, item.mediaType));
                            toastManager.add({
                              title: "Cleared My List",
                              description: "All bookmarked titles were removed.",
                              type: "info",
                            });
                          }}
                        >
                          Clear {movies.length} title{movies.length === 1 ? "" : "s"}
                        </Button>
                      }
                    />
                  </AlertDialogFooter>
                </AlertDialogPopup>
              </AlertDialog>
            </div>
            <PosterGrid movies={movies} />
          </>
        )}
      </div>
    </div>
  );
}
