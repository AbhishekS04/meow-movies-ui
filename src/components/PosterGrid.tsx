import { Film } from "lucide-react";
import type { Movie } from "@/data/movies";
import { MovieCard } from "./MovieCard";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

export function PosterGrid({ movies }: { movies: Movie[] }) {
  if (movies.length === 0) {
    return (
      <div className="py-12">
        <Empty className="mx-auto max-w-md rounded-3xl glass-liquid py-16">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Film className="h-5 w-5 text-white/80" />
            </EmptyMedia>
            <EmptyTitle className="text-white ame-display">Nothing here yet</EmptyTitle>
            <EmptyDescription className="text-white/60">
              Try a different filter, mood, or Spotlight search.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-4 md:gap-5">
      {movies.map((m) => (
        <MovieCard key={m.id} movie={m} fluid />
      ))}
    </div>
  );
}
