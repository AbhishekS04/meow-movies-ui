import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link, notFound, useNavigate } from "@tanstack/react-router";
import { Play, Plus, Share2, Star, Check, Tv, Film, Users, Loader2 } from "lucide-react";
import { type Movie } from "@/data/movies";
import { ContentRow } from "@/components/ContentRow";
import { MovieImage } from "@/components/MovieImage";
import { toggleWatchlist, isInWatchlist, useWatchlist } from "@/lib/watchlist";
import {
  getTvLastPosition,
  markTvWatchStarted,
  toggleEpisodeWatched,
  useWatchedEpisodes,
} from "@/lib/watchProgress";
import { toShareUrl } from "@/lib/site-url";
import {
  getShowDetails,
  getSeasonEpisodes,
  type TvShow,
  type TvEpisode,
} from "@/routes/api/tv/$id";
import { MOVIES } from "@/data/movies";
import { tmdb } from "@/lib/tmdb";
import { detailCache } from "@/lib/app-cache";
import { useAmeTheme } from "@/lib/ame-theme";
import { useTrailerKey } from "@/hooks/useTrailerKey";
import { useTitleLogo } from "@/hooks/useTitleLogo";
import { createPartyRoom } from "@/lib/watch-party/sync-math";
import BlurText from "@/components/BlurText";
import CountUp from "@/components/CountUp";
import ShinyText from "@/components/ShinyText";
import SpecularButton from "@/components/SpecularButton";
import { ProgressiveBlur } from "@/components/ui/progressive-blur";
import { LiquidGlassPanel } from "@/components/ui/LiquidGlassPanel";
import { DownloadButton } from "@/components/DownloadButton";
import { TrailerModal } from "@/components/TrailerModal";
import {
  PersonFilmographyDialog,
  type PersonSelection,
} from "@/components/PersonFilmographyDialog";
import { toastManager } from "@/components/ui/toast";

type TvDossierPayload = {
  show: TvShow;
  episodes: TvEpisode[];
  similar: Movie[];
};

async function loadTvDossier(id: string): Promise<TvDossierPayload> {
  if (!id || !/^\d+$/.test(id)) throw notFound();

  const showPromise = (async (): Promise<TvShow> => {
    if (typeof window === "undefined") {
      try {
        return await getShowDetails(id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "";
        if (msg.includes("404") || msg.toLowerCase().includes("not found")) throw notFound();
        throw err;
      }
    }
    try {
      const res = await fetch(`/api/tv/${id}`, {
        signal: AbortSignal.timeout(8_000),
        headers: { accept: "application/json" },
      });
      if (res.status === 404) throw notFound();
      if (!res.ok) throw new Error(`Failed to load show (${res.status})`);
      return (await res.json()) as TvShow;
    } catch (err) {
      if ((err as { isNotFound?: boolean })?.isNotFound) throw err;
      const fallback = MOVIES.find((m) => m.id === id);
      if (fallback) {
        return {
          id: fallback.id,
          name: fallback.title,
          overview: fallback.description,
          poster: fallback.poster,
          backdrop: fallback.backdrop,
          rating: fallback.rating,
          year: fallback.year,
          genres: fallback.genres,
          seasons: [{ seasonNumber: 1, name: "Season 1", episodeCount: 2 }],
          imdbId: null,
          cast: fallback.cast,
          creator: fallback.director,
          cachedAt: Date.now(),
        };
      }
      throw err;
    }
  })();

  const similarPromise = (async (): Promise<Movie[]> => {
    const cached = detailCache.get(`tv:similar:${id}`)?.data as Movie[] | undefined;
    if (cached?.length) return cached;
    try {
      const rec = await tmdb<{
        results: {
          id: number;
          name?: string;
          title?: string;
          overview?: string;
          poster_path?: string | null;
          backdrop_path?: string | null;
          vote_average?: number;
          first_air_date?: string;
        }[];
      }>(`/tv/${id}/recommendations`, { page: 1 });
      const list = (rec.results ?? [])
        .filter((r) => r.poster_path || r.backdrop_path)
        .slice(0, 12)
        .map((r) => ({
          id: String(r.id),
          title: r.name || r.title || "Untitled",
          year: parseInt((r.first_air_date || "").slice(0, 4), 10) || 0,
          runtime: "45m",
          rating: Math.round((r.vote_average ?? 0) * 10) / 10,
          maturity: "TV-14" as const,
          genres: [],
          description: r.overview || "",
          backdrop: r.backdrop_path ? `https://image.tmdb.org/t/p/w1280${r.backdrop_path}` : "",
          poster: r.poster_path ? `https://image.tmdb.org/t/p/w500${r.poster_path}` : "",
          cast: [],
          director: "",
          language: "en",
          country: "",
          studio: "",
          mediaType: "tv" as const,
        }));
      if (list.length) detailCache.set(`tv:similar:${id}`, list);
      return list;
    } catch {
      return [];
    }
  })();

  const show = await showPromise;
  const firstSeason = show.seasons[0]?.seasonNumber ?? 1;

  const [episodes, similar] = await Promise.all([
    (async (): Promise<TvEpisode[]> => {
      try {
        if (typeof window === "undefined") {
          const payload = await getSeasonEpisodes(id, firstSeason);
          return payload.episodes;
        }
        const r = await fetch(`/api/tv/${id}?season=${firstSeason}`, {
          signal: AbortSignal.timeout(8_000),
        });
        return r.ok ? ((await r.json()) as TvEpisode[]) : [];
      } catch {
        return [];
      }
    })(),
    similarPromise,
  ]);

  return { show, episodes, similar };
}

function TvSkeleton() {
  return (
    <div className="animate-pulse">
      <div
        className="h-[68svh] min-h-[440px] skeleton"
        style={{ marginTop: "calc(-4.5rem - var(--safe-top))" }}
      />
      <div className="px-4 md:px-12 py-10 space-y-4">
        <div className="h-8 w-64 rounded-xl skeleton" />
        <div className="h-4 w-full max-w-2xl rounded skeleton" />
      </div>
    </div>
  );
}

export const Route = createFileRoute("/tv/$id")({
  head: ({ loaderData }) => {
    const s = (loaderData as TvDossierPayload | undefined)?.show;
    return {
      meta: [
        { title: s ? `${s.name} — MeowMovies` : "Series — MeowMovies" },
        { name: "description", content: s?.overview ?? "" },
      ],
    };
  },
  loader: ({ params }) => loadTvDossier(params.id),
  pendingComponent: TvSkeleton,
  pendingMs: 0,
  notFoundComponent: () => (
    <div className="min-h-dvh grid place-items-center p-8 text-center">
      <div>
        <h1 className="text-2xl font-semibold">We couldn&apos;t find that series</h1>
        <Link to="/" className="text-primary mt-3 inline-block">
          Back to home
        </Link>
      </div>
    </div>
  ),
  component: TvShowPage,
});

function TvShowPage() {
  const { show, episodes: initialEpisodes, similar } = Route.useLoaderData() as TvDossierPayload;
  const navigate = useNavigate();
  const { palette, setActiveArtwork } = useAmeTheme();
  useWatchlist();
  const watchedEpisodes = useWatchedEpisodes(show.id);

  const [selectedSeason, setSelectedSeason] = useState(show.seasons[0]?.seasonNumber ?? 1);
  const [episodes, setEpisodes] = useState<TvEpisode[]>(initialEpisodes);
  const [loadingEps, setLoadingEps] = useState(false);
  const [epError, setEpError] = useState<string | null>(null);
  const seasonAbortRef = useRef<AbortController | null>(null);
  const seasonReqSeqRef = useRef(0);
  const [trailerOpen, setTrailerOpen] = useState(false);
  const [selectedPerson, setSelectedPerson] = useState<PersonSelection | null>(null);
  const [logoBroken, setLogoBroken] = useState(false);
  const [resumePos, setResumePos] = useState<{ season: number; episode: number } | null>(null);

  const inList = isInWatchlist(show.id, "tv");
  const fetchedTrailer = useTrailerKey(show.trailerKey ? undefined : show.id, "tv");
  const fetchedLogo = useTitleLogo(show.logoUrl ? undefined : show.id, "tv");
  const trailerKey = show.trailerKey ?? fetchedTrailer;
  const logoUrl = !logoBroken ? (show.logoUrl ?? fetchedLogo) : null;

  useEffect(() => {
    seasonAbortRef.current?.abort();
    setLogoBroken(false);
    setSelectedSeason(show.seasons[0]?.seasonNumber ?? 1);
    setEpisodes(initialEpisodes);
    setEpError(null);
    setLoadingEps(false);
    setResumePos(getTvLastPosition(show.id));
    return () => {
      seasonAbortRef.current?.abort();
    };
  }, [show.id, show.seasons, initialEpisodes]);

  useEffect(() => {
    setActiveArtwork(show.backdrop || show.poster);
    return () => setActiveArtwork(undefined);
  }, [show.backdrop, show.poster, setActiveArtwork]);

  const handleSeasonSelect = async (seasonNum: number) => {
    if (seasonNum === selectedSeason) return;
    seasonAbortRef.current?.abort();
    const ctrl = new AbortController();
    seasonAbortRef.current = ctrl;
    const reqSeq = ++seasonReqSeqRef.current;

    setSelectedSeason(seasonNum);
    setLoadingEps(true);
    setEpError(null);
    try {
      const signal =
        typeof AbortSignal.any === "function"
          ? AbortSignal.any([ctrl.signal, AbortSignal.timeout(8_000)])
          : ctrl.signal;
      const res = await fetch(`/api/tv/${show.id}?season=${seasonNum}`, { signal });
      if (ctrl.signal.aborted || reqSeq !== seasonReqSeqRef.current) return;
      if (!res.ok) {
        setEpError(`Could not load Season ${seasonNum} (${res.status})`);
        return;
      }
      setEpisodes((await res.json()) as TvEpisode[]);
    } catch (err) {
      if (ctrl.signal.aborted || reqSeq !== seasonReqSeqRef.current) return;
      setEpError(err instanceof Error ? err.message : "Failed to load season episodes");
    } finally {
      if (!ctrl.signal.aborted && reqSeq === seasonReqSeqRef.current) {
        setLoadingEps(false);
      }
    }
  };

  const targetSeason = resumePos?.season ?? show.seasons[0]?.seasonNumber ?? 1;
  const targetEpisode = resumePos?.episode ?? 1;

  return (
    <div className="page-enter">
      <div
        className="relative h-[62svh] sm:h-[70svh] min-h-[420px] sm:min-h-[480px] w-full overflow-hidden"
        style={{ marginTop: "calc(-4.5rem - var(--safe-top))" }}
      >
        <MovieImage
          src={show.backdrop}
          alt=""
          kind="backdrop"
          loading="eager"
          placeholderSeed={Number(show.id) || 0}
          className="absolute inset-0 h-full w-full object-cover"
        />
        <div
          className="absolute inset-0"
          style={{
            background: [
              "linear-gradient(90deg, rgba(10,10,12,0.88) 0%, rgba(10,10,12,0.52) 48%, transparent 100%)",
              "linear-gradient(180deg, rgba(10,10,12,0.5) 0%, transparent 28%, var(--bg-page) 100%)",
            ].join(", "),
          }}
        />
        <ProgressiveBlur position="bottom" height="24%" />

        <div
          className="relative z-10 h-full flex flex-col justify-end pb-8 sm:pb-12 px-4 md:px-12 max-w-4xl animate-slide-up"
          style={{ paddingTop: "calc(4.5rem + var(--safe-top) + 1rem)" }}
        >
          <div className="mb-3 inline-flex w-fit items-center gap-2 rounded-full glass-pill px-3 py-1">
            <Tv className="h-3 w-3 text-sky-300" />
            <ShinyText
              text={`${show.seasons.length} Season${show.seasons.length === 1 ? "" : "s"} · Original Series`}
              color={palette.accentSoft}
              shineColor="#ffffff"
              speed={3.4}
              trigger="loop"
              className="text-[10px] font-bold tracking-[0.2em] uppercase"
            />
          </div>

          {logoUrl ? (
            <div className="mb-3 sm:mb-4">
              <img
                src={logoUrl}
                alt={show.name}
                onError={() => setLogoBroken(true)}
                className="max-h-20 sm:max-h-28 md:max-h-32 max-w-[260px] sm:max-w-[420px] w-auto object-contain object-left drop-shadow-[0_12px_32px_rgba(0,0,0,0.85)]"
              />
            </div>
          ) : (
            <BlurText
              text={show.name}
              animateBy="words"
              effect="blur"
              direction="bottom"
              distance={14}
              trigger="load"
              delay={45}
              blur={6}
              className="text-3xl sm:text-5xl md:text-6xl font-black text-white ame-display mb-3 sm:mb-4 drop-shadow-2xl"
            />
          )}

          <div className="flex flex-wrap items-center gap-2.5 text-sm mb-4">
            <span className="inline-flex items-center gap-1 rounded-full glass-pill px-2.5 py-0.5 text-amber-300 font-semibold text-xs">
              <Star className="h-3.5 w-3.5 fill-current" />
              <CountUp to={show.rating} decimals={1} duration={0.8} trigger="load" />
            </span>
            <span className="text-white/75 font-medium">{show.year || "—"}</span>
            <span className="text-white/60">
              {show.seasons.length} Season{show.seasons.length === 1 ? "" : "s"}
            </span>
            {show.genres.slice(0, 3).map((g) => (
              <span key={g} className="px-2.5 py-0.5 rounded-full glass-pill text-xs text-white/80">
                {g}
              </span>
            ))}
          </div>

          <p className="text-sm sm:text-base md:text-lg text-white/80 max-w-2xl line-clamp-3 leading-relaxed">
            {show.overview}
          </p>

          <div className="flex flex-wrap items-center gap-2.5 mt-5 sm:mt-6">
            <SpecularButton
              size="md"
              radius={999}
              tint="#ffffff"
              tintOpacity={0.94}
              textColor="#0A0A0C"
              lineColor="rgba(255,255,255,0.95)"
              baseColor="rgba(255,255,255,0.35)"
              blur={12}
              onClick={() => {
                markTvWatchStarted(show.id, targetSeason, targetEpisode);
                void navigate({
                  to: "/watch/tv/$id",
                  params: { id: show.id },
                  search: { s: targetSeason, e: targetEpisode },
                });
              }}
              className="h-11 sm:h-12 px-6 sm:px-8 font-bold text-sm sm:text-base shadow-[0_14px_32px_rgba(0,0,0,0.45)]"
            >
              <Play className="h-4 w-4 sm:h-5 sm:w-5 fill-current" />
              {resumePos ? `Resume S${resumePos.season}·E${resumePos.episode}` : "Play S1·E1"}
            </SpecularButton>

            {trailerKey && (
              <LiquidGlassPanel
                width="auto"
                borderRadius={999}
                bevelDepth={14}
                scale={36}
                frost={0.4}
                className="inline-flex"
              >
                <button
                  type="button"
                  onClick={() => setTrailerOpen(true)}
                  className="inline-flex items-center gap-2 h-11 sm:h-12 px-5 sm:px-6 rounded-full font-semibold text-sm sm:text-base transition cursor-pointer text-white hover:bg-white/10"
                >
                  <Film className="h-4 w-4" />
                  <span>Trailer</span>
                </button>
              </LiquidGlassPanel>
            )}

            <LiquidGlassPanel
              width="auto"
              borderRadius={999}
              bevelDepth={14}
              scale={36}
              frost={0.4}
              className="inline-flex"
            >
              <button
                type="button"
                onClick={() => {
                  const next = !inList;
                  toggleWatchlist(show.id, "tv");
                  toastManager.add({
                    title: next ? "Added to My List" : "Removed from My List",
                    description: show.name,
                    type: next ? "success" : "info",
                  });
                }}
                className="inline-flex items-center gap-2 h-11 sm:h-12 px-5 sm:px-6 rounded-full font-semibold text-sm sm:text-base transition cursor-pointer text-white hover:bg-white/10"
              >
                {inList ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                {inList ? "In List" : "My List"}
              </button>
            </LiquidGlassPanel>

            <DownloadButton
              title={show.name}
              year={show.year}
              type="tv"
              season={targetSeason}
              episode={targetEpisode}
            />

            <button
              type="button"
              onClick={() => {
                void (async () => {
                  const code = await createPartyRoom({
                    media: {
                      kind: "tv",
                      id: show.id,
                      title: show.name,
                      poster: show.poster,
                      backdrop: show.backdrop,
                      season: targetSeason,
                      episode: targetEpisode,
                    },
                  });
                  void navigate({ to: "/party/$code", params: { code } });
                })();
              }}
              className="h-12 px-4 rounded-full glass-pill hover:bg-white/[0.14] text-sm font-medium text-white inline-flex items-center gap-2 transition active:scale-95 cursor-pointer shrink-0"
            >
              <Users className="h-4 w-4 text-primary" />
              <span className="hidden sm:inline">Watch Party</span>
            </button>

            <button
              type="button"
              aria-label="Share"
              onClick={() => {
                const shareUrl = toShareUrl(`/tv/${show.id}`);
                void navigator.clipboard?.writeText(shareUrl);
                toastManager.add({
                  title: "Link copied",
                  description: shareUrl,
                  type: "success",
                });
              }}
              className="h-12 w-12 grid place-items-center rounded-full glass-pill text-white hover:bg-white/15 transition cursor-pointer shrink-0"
            >
              <Share2 className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* ── Episodes & Dossier ── */}
      <div className="px-4 md:px-12 py-10 space-y-8 max-w-[1600px] mx-auto">
        <section className="rounded-3xl glass-liquid p-6 sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
            <div>
              <p className="ame-kicker mb-1">Episode Guide</p>
              <h2 className="text-xl sm:text-2xl font-bold ame-display text-white">Episodes</h2>
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide max-w-full rounded-full bg-white/[0.05] p-1 border border-white/10">
              {show.seasons.map((s) => {
                const active = s.seasonNumber === selectedSeason;
                return (
                  <button
                    key={s.seasonNumber}
                    type="button"
                    onClick={() => void handleSeasonSelect(s.seasonNumber)}
                    className="shrink-0 h-8 px-3.5 rounded-full text-xs font-semibold transition cursor-pointer"
                    style={
                      active
                        ? { backgroundColor: palette.liftedHex, color: palette.onAccent }
                        : { color: "rgba(255,255,255,0.72)" }
                    }
                  >
                    {s.name || `Season ${s.seasonNumber}`}
                  </button>
                );
              })}
            </div>
          </div>

          {loadingEps ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
            </div>
          ) : epError ? (
            <div className="py-8 text-center space-y-2">
              <p className="text-sm text-rose-300">{epError}</p>
              <button
                type="button"
                onClick={() => void handleSeasonSelect(selectedSeason)}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full glass-pill text-xs font-semibold text-white hover:bg-white/15 cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : episodes.length === 0 ? (
            <p className="text-sm text-white/55 py-8 text-center">
              No episode information available for Season {selectedSeason}.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {episodes.map((ep) => {
                const watched = watchedEpisodes.has(`S${selectedSeason}E${ep.episodeNumber}`);
                return (
                  <div
                    key={ep.episodeNumber}
                    className="group relative rounded-2xl glass-pill p-3 flex gap-3 hover:bg-white/[0.11] transition"
                  >
                    <Link
                      to="/watch/tv/$id"
                      params={{ id: show.id }}
                      search={{ s: selectedSeason, e: ep.episodeNumber }}
                      onClick={() => markTvWatchStarted(show.id, selectedSeason, ep.episodeNumber)}
                      className="relative w-32 sm:w-36 aspect-video rounded-xl overflow-hidden bg-surface shrink-0"
                    >
                      {ep.still ? (
                        <img
                          src={ep.still}
                          alt={ep.name}
                          loading="lazy"
                          className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                      ) : (
                        <div className="h-full w-full grid place-items-center text-white/30">
                          <Tv className="h-5 w-5" />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition grid place-items-center">
                        <span className="h-8 w-8 rounded-full bg-white text-black grid place-items-center shadow">
                          <Play className="h-3.5 w-3.5 fill-current ml-0.5" />
                        </span>
                      </div>
                    </Link>

                    <div className="min-w-0 flex-1 flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-white/55">
                            E{ep.episodeNumber}
                            {ep.runtime > 0 ? ` · ${ep.runtime}m` : ""}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              toggleEpisodeWatched(show.id, selectedSeason, ep.episodeNumber)
                            }
                            title={watched ? "Mark as unwatched" : "Mark as watched"}
                            className={`h-6 w-6 rounded-full grid place-items-center border transition cursor-pointer ${
                              watched
                                ? "bg-emerald-500/20 border-emerald-400/50 text-emerald-300"
                                : "bg-white/[0.05] border-white/15 text-white/40 hover:text-white"
                            }`}
                          >
                            <Check className="h-3 w-3" />
                          </button>
                        </div>
                        <Link
                          to="/watch/tv/$id"
                          params={{ id: show.id }}
                          search={{ s: selectedSeason, e: ep.episodeNumber }}
                          onClick={() =>
                            markTvWatchStarted(show.id, selectedSeason, ep.episodeNumber)
                          }
                          className="text-sm font-semibold text-white hover:underline line-clamp-1 mt-0.5 block"
                        >
                          {ep.name}
                        </Link>
                      </div>
                      {ep.overview && (
                        <p className="text-xs text-white/55 line-clamp-2 mt-1">{ep.overview}</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {show.cast && show.cast.length > 0 && (
          <section className="rounded-3xl glass-liquid p-6 sm:p-7">
            <p className="ame-kicker mb-1">Ensemble</p>
            <h2 className="text-xl font-bold ame-display text-white mb-5">Series Cast</h2>
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-4">
              {show.cast.map((c) => (
                <button
                  type="button"
                  key={c.name}
                  onClick={() => setSelectedPerson({ id: c.id, name: c.name, photo: c.photo })}
                  className="text-center group cursor-pointer rounded-2xl p-1 -m-1 transition hover:bg-white/[0.04]"
                >
                  <div className="aspect-square rounded-full overflow-hidden ring-1 ring-white/15 mb-2.5 group-hover:ring-white/45 transition bg-surface">
                    {c.photo ? (
                      <MovieImage
                        src={c.photo}
                        alt={c.name}
                        kind="profile"
                        className="h-full w-full object-cover group-hover:scale-110 transition-transform duration-500"
                      />
                    ) : (
                      <div className="h-full w-full grid place-items-center text-lg font-semibold text-white/60">
                        {c.name
                          .split(" ")
                          .map((n) => n[0])
                          .slice(0, 2)
                          .join("")}
                      </div>
                    )}
                  </div>
                  <p className="text-xs sm:text-sm font-semibold text-white truncate">{c.name}</p>
                  <p className="text-[11px] text-white/50 truncate">{c.role}</p>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>

      {similar.length > 0 && <ContentRow title="More series like this" movies={similar} />}

      <TrailerModal
        open={trailerOpen}
        onOpenChange={setTrailerOpen}
        title={show.name}
        trailerKey={trailerKey}
      />
      <PersonFilmographyDialog person={selectedPerson} onClose={() => setSelectedPerson(null)} />
    </div>
  );
}
