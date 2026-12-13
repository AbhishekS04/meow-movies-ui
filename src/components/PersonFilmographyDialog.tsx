import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Loader2, Star, Film, Tv, User } from "lucide-react";
import { Dialog, DialogPopup } from "@/components/ui/dialog";
import { MovieImage } from "@/components/MovieImage";
import { tmdb } from "@/lib/tmdb";

export interface PersonSelection {
  id?: number;
  name: string;
  photo?: string;
}

interface PersonDetails {
  id: number;
  name: string;
  biography: string;
  knownFor: string;
  birthday?: string;
  placeOfBirth?: string;
  photo: string;
  credits: Array<{
    id: string;
    title: string;
    year: number;
    rating: number;
    poster: string;
    role: string;
    mediaType: "movie" | "tv";
  }>;
}

const personCache = new Map<string, PersonDetails>();

async function fetchPersonDetails(person: PersonSelection): Promise<PersonDetails | null> {
  const cacheKey = person.id ? `id:${person.id}` : `name:${person.name.toLowerCase()}`;
  const hit = personCache.get(cacheKey);
  if (hit) return hit;

  let personId = person.id;

  if (!personId) {
    const sJson = await tmdb<{ results?: Array<{ id: number }> }>(
      "/search/person",
      { query: person.name },
      { signal: AbortSignal.timeout(6_000) },
    ).catch(() => null);
    personId = sJson?.results?.[0]?.id;
    if (!personId) return null;
  }

  const data = await tmdb<{
    id: number;
    name: string;
    biography?: string;
    known_for_department?: string;
    birthday?: string;
    place_of_birth?: string;
    profile_path?: string | null;
    combined_credits?: {
      cast?: Array<{
        id: number;
        title?: string;
        name?: string;
        character?: string;
        poster_path?: string | null;
        release_date?: string;
        first_air_date?: string;
        vote_average?: number;
        popularity?: number;
        media_type?: "movie" | "tv";
      }>;
    };
  }>(`/person/${personId}`, { append_to_response: "combined_credits" }).catch(() => null);
  if (!data) return null;

  const seen = new Set<string>();
  const credits = (data.combined_credits?.cast ?? [])
    .filter((c) => c.poster_path && (c.media_type === "movie" || c.media_type === "tv"))
    .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))
    .filter((c) => {
      const k = `${c.media_type}:${c.id}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 18)
    .map((c) => ({
      id: String(c.id),
      title: c.title || c.name || "Untitled",
      year: parseInt((c.release_date || c.first_air_date || "").slice(0, 4), 10) || 0,
      rating: Math.round((c.vote_average ?? 0) * 10) / 10,
      poster: c.poster_path ? `https://image.tmdb.org/t/p/w300${c.poster_path}` : "",
      role: c.character || "Cast",
      mediaType: (c.media_type === "tv" ? "tv" : "movie") as "movie" | "tv",
    }));

  const details: PersonDetails = {
    id: data.id,
    name: data.name || person.name,
    biography: data.biography || "",
    knownFor: data.known_for_department || "Acting",
    birthday: data.birthday || undefined,
    placeOfBirth: data.place_of_birth || undefined,
    photo: data.profile_path
      ? `https://image.tmdb.org/t/p/w300${data.profile_path}`
      : person.photo || "",
    credits,
  };

  personCache.set(cacheKey, details);
  return details;
}

export function PersonFilmographyDialog({
  person,
  onClose,
}: {
  person: PersonSelection | null;
  onClose: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [details, setDetails] = useState<PersonDetails | null>(null);

  useEffect(() => {
    if (!person) {
      setDetails(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void fetchPersonDetails(person)
      .then((res) => {
        if (!cancelled) setDetails(res);
      })
      .catch(() => {
        if (!cancelled) setDetails(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [person]);

  return (
    <Dialog open={Boolean(person)} onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-3xl w-[94vw] max-h-[85vh] rounded-3xl glass-liquid-strong border-white/15 p-0 text-white overflow-hidden">
        <div className="overflow-y-auto max-h-[85vh] p-6 space-y-6 scrollbar-thin">
          <div className="flex items-start gap-4 pr-8">
            <div className="h-20 w-20 sm:h-24 sm:w-24 rounded-2xl overflow-hidden bg-surface ring-1 ring-white/15 shrink-0">
              {details?.photo || person?.photo ? (
                <MovieImage
                  src={details?.photo || person?.photo}
                  alt={details?.name || person?.name || "Actor"}
                  kind="profile"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="h-full w-full grid place-items-center text-white/45">
                  <User className="h-8 w-8" />
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="ame-kicker mb-1">{details?.knownFor || "Filmography"}</p>
              <h2 className="text-2xl sm:text-3xl font-bold ame-display text-white">
                {details?.name || person?.name}
              </h2>
              {(details?.birthday || details?.placeOfBirth) && (
                <p className="text-xs text-white/55 mt-1">
                  {[details.birthday, details.placeOfBirth].filter(Boolean).join(" · ")}
                </p>
              )}
              {details?.biography && (
                <p className="text-xs sm:text-sm text-white/70 mt-2.5 line-clamp-3 leading-relaxed">
                  {details.biography}
                </p>
              )}
            </div>
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
            </div>
          ) : details && details.credits.length > 0 ? (
            <div>
              <p className="ame-kicker mb-3">Known For ({details.credits.length})</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                {details.credits.map((c) => (
                  <Link
                    key={`${c.mediaType}:${c.id}`}
                    to={c.mediaType === "tv" ? "/tv/$id" : "/movie/$id"}
                    params={{ id: c.id }}
                    onClick={onClose}
                    className="group rounded-2xl overflow-hidden glass-liquid p-2 hover:bg-white/[0.1] transition"
                  >
                    <div className="relative aspect-[2/3] rounded-xl overflow-hidden bg-surface">
                      <MovieImage
                        src={c.poster}
                        alt={c.title}
                        kind="poster"
                        className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                      <span className="absolute top-1.5 left-1.5 inline-flex items-center gap-1 rounded-full bg-black/75 px-1.5 py-0.5 text-[9px] font-bold text-white">
                        {c.mediaType === "tv" ? (
                          <Tv className="h-2.5 w-2.5 text-sky-300" />
                        ) : (
                          <Film className="h-2.5 w-2.5 text-white/80" />
                        )}
                        {c.mediaType === "tv" ? "TV" : "Film"}
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-white truncate mt-2">{c.title}</p>
                    <p className="text-[11px] text-white/55 truncate">{c.role}</p>
                    <div className="flex items-center gap-1.5 text-[10px] text-white/50 mt-0.5">
                      {c.year > 0 && <span>{c.year}</span>}
                      {c.rating > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-amber-300 font-semibold">
                          <Star className="h-2.5 w-2.5 fill-current" />
                          {c.rating}
                        </span>
                      )}
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-sm text-white/55 py-6 text-center">
              No additional credits found for this person.
            </p>
          )}
        </div>
      </DialogPopup>
    </Dialog>
  );
}
