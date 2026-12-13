import { useEffect, useState, type FormEvent } from "react";
import { Film, Link2, Search, Tv, X, Loader2 } from "lucide-react";
import { MOVIES } from "@/data/movies";
import { useAmeTheme } from "@/lib/ame-theme";
import { detectMediaFromUrl } from "@/lib/watch-party/sync-math";
import type { PartyMedia } from "@/lib/watch-party/types";

interface MediaPickerModalProps {
  open: boolean;
  onClose: () => void;
  onSelect: (media: PartyMedia) => void;
}

interface SearchHit {
  id: string;
  title: string;
  mediaType: "movie" | "tv";
  year: string;
  poster?: string;
  backdrop?: string;
}

export function MediaPickerModal({ open, onClose, onSelect }: MediaPickerModalProps) {
  const { palette } = useAmeTheme();
  const [tab, setTab] = useState<"catalog" | "url">("catalog");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<SearchHit[]>([]);

  const [customUrl, setCustomUrl] = useState("");
  const [customTitle, setCustomTitle] = useState("");
  const [urlError, setUrlError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || query.trim()) return;
    if (MOVIES.length > 0) {
      setResults(
        MOVIES.slice(0, 12).map((m) => ({
          id: m.id,
          title: m.title,
          mediaType: m.mediaType === "tv" ? "tv" : "movie",
          year: m.year ? String(m.year) : "",
          poster: m.poster,
          backdrop: m.backdrop,
        })),
      );
      return;
    }
    let cancelled = false;
    void fetch("/api/search?q=&type=movie")
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          data: {
            movies?: Array<{
              id: string;
              title: string;
              year?: number;
              poster?: string;
              backdrop?: string;
            }>;
          } | null,
        ) => {
          if (cancelled || !data?.movies?.length) return;
          setResults(
            data.movies.slice(0, 12).map((m) => ({
              id: m.id,
              title: m.title,
              mediaType: "movie",
              year: m.year ? String(m.year) : "",
              poster: m.poster,
              backdrop: m.backdrop,
            })),
          );
        },
      )
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, query]);

  if (!open) return null;

  const handleSearch = async (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    setLoading(true);
    try {
      const [movieRes, tvRes] = await Promise.all([
        fetch(`/api/search?q=${encodeURIComponent(q)}&type=movie`),
        fetch(`/api/search?q=${encodeURIComponent(q)}&type=tv`),
      ]);
      const movieData = movieRes.ok
        ? ((await movieRes.json()) as {
            movies?: Array<{
              id: string;
              title: string;
              year?: number;
              poster?: string;
              backdrop?: string;
            }>;
          })
        : { movies: [] };
      const tvData = tvRes.ok
        ? ((await tvRes.json()) as {
            movies?: Array<{
              id: string;
              title: string;
              year?: number;
              poster?: string;
              backdrop?: string;
            }>;
          })
        : { movies: [] };

      const combined: SearchHit[] = [];
      const mList = movieData.movies ?? [];
      const tList = tvData.movies ?? [];
      for (let i = 0; i < Math.max(mList.length, tList.length) && combined.length < 16; i++) {
        if (mList[i]) {
          combined.push({
            id: mList[i].id,
            title: mList[i].title,
            mediaType: "movie",
            year: mList[i].year ? String(mList[i].year) : "",
            poster: mList[i].poster,
            backdrop: mList[i].backdrop,
          });
        }
        if (tList[i] && combined.length < 16) {
          combined.push({
            id: tList[i].id,
            title: tList[i].title,
            mediaType: "tv",
            year: tList[i].year ? String(tList[i].year) : "",
            poster: tList[i].poster,
            backdrop: tList[i].backdrop,
          });
        }
      }
      setResults(combined);
    } catch {
      const lower = q.toLowerCase();
      setResults(
        MOVIES.filter((m) => m.title.toLowerCase().includes(lower))
          .slice(0, 12)
          .map((m) => ({
            id: m.id,
            title: m.title,
            mediaType: "movie",
            year: m.year ? String(m.year) : "",
            poster: m.poster,
            backdrop: m.backdrop,
          })),
      );
    } finally {
      setLoading(false);
    }
  };

  const handlePickCatalog = (hit: SearchHit) => {
    onSelect({
      kind: hit.mediaType,
      id: hit.id,
      season: hit.mediaType === "tv" ? 1 : undefined,
      episode: hit.mediaType === "tv" ? 1 : undefined,
      title: hit.mediaType === "tv" ? `${hit.title} (S1 E1)` : hit.title,
      poster: hit.poster,
      backdrop: hit.backdrop,
    });
    onClose();
  };

  const handlePickUrl = (e: FormEvent) => {
    e.preventDefault();
    setUrlError(null);
    const detected = detectMediaFromUrl(customUrl, customTitle);
    if (!detected) {
      setUrlError("Please enter a valid YouTube link or direct http(s) video URL (.mp4 / .m3u8).");
      return;
    }
    onSelect(detected);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-2xl rounded-3xl glass-liquid-strong border border-white/15 shadow-2xl overflow-hidden flex flex-col max-h-[85dvh]">
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
          <div>
            <p className="ame-kicker">Theater Source</p>
            <h2 className="text-base font-bold ame-display text-white">Pick Something to Watch</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close picker"
            className="h-8 w-8 rounded-full glass-pill hover:bg-white/15 grid place-items-center text-white/75 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="px-5 pt-3 flex gap-2">
          <button
            type="button"
            onClick={() => setTab("catalog")}
            className={`px-4 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
              tab === "catalog" ? "text-white" : "glass-pill text-white/70 hover:text-white"
            }`}
            style={tab === "catalog" ? { backgroundColor: palette.accent } : undefined}
          >
            Movies &amp; TV Catalog
          </button>
          <button
            type="button"
            onClick={() => setTab("url")}
            className={`px-4 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
              tab === "url" ? "text-white" : "glass-pill text-white/70 hover:text-white"
            }`}
            style={tab === "url" ? { backgroundColor: palette.accent } : undefined}
          >
            YouTube / Direct Video URL
          </button>
        </div>

        {tab === "catalog" ? (
          <div className="p-5 flex flex-col gap-4 overflow-hidden flex-1">
            <form onSubmit={handleSearch} className="flex gap-2">
              <div className="relative flex-1">
                <Search className="h-4 w-4 text-white/40 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search movies or TV shows..."
                  className="w-full h-10 rounded-full bg-white/[0.08] border border-white/15 pl-10 pr-4 text-sm text-white placeholder:text-white/40 focus:outline-none focus:border-white/35"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="h-10 px-5 rounded-full text-xs font-semibold text-white transition cursor-pointer inline-flex items-center gap-1.5"
                style={{ backgroundColor: palette.accent }}
              >
                {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Search
              </button>
            </form>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 overflow-y-auto pr-1">
              {results.map((hit) => (
                <button
                  key={`${hit.mediaType}-${hit.id}`}
                  type="button"
                  onClick={() => handlePickCatalog(hit)}
                  className="group text-left rounded-2xl glass-pill hover:bg-white/[0.14] p-2 transition cursor-pointer flex items-center gap-2.5"
                >
                  {hit.poster ? (
                    <img
                      src={hit.poster}
                      alt={hit.title}
                      className="h-14 w-10 rounded-lg object-cover shrink-0 bg-white/5"
                    />
                  ) : (
                    <div className="h-14 w-10 rounded-lg bg-white/10 grid place-items-center shrink-0">
                      {hit.mediaType === "tv" ? (
                        <Tv className="h-4 w-4 text-white/60" />
                      ) : (
                        <Film className="h-4 w-4 text-white/60" />
                      )}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white line-clamp-2 transition">
                      {hit.title}
                    </p>
                    <p className="text-[10px] text-white/50 mt-0.5 uppercase">
                      {hit.mediaType} {hit.year ? `• ${hit.year}` : ""}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <form onSubmit={handlePickUrl} className="p-5 space-y-4">
            <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/25 p-3 text-xs text-emerald-200/90">
              YouTube links and direct <code className="text-emerald-300">.mp4</code> /{" "}
              <code className="text-emerald-300">.m3u8</code> video URLs support{" "}
              <strong>sub-50ms synchronized Play, Pause &amp; Seek</strong> for everyone in the
              room.
            </div>
            <div>
              <label className="block text-xs font-medium text-white/75 mb-1.5">
                Video or YouTube URL
              </label>
              <div className="relative">
                <Link2 className="h-4 w-4 text-white/40 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="url"
                  required
                  value={customUrl}
                  onChange={(e) => setCustomUrl(e.target.value)}
                  placeholder="https://www.youtube.com/watch?v=... or https://.../video.m3u8"
                  className="w-full h-10 rounded-full bg-white/[0.08] border border-white/15 pl-10 pr-4 text-sm text-white placeholder:text-white/40 focus:outline-none focus:border-white/35"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-white/75 mb-1.5">
                Display Title (optional)
              </label>
              <input
                type="text"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder="Movie Night Stream"
                className="w-full h-10 rounded-full bg-white/[0.08] border border-white/15 px-4 text-sm text-white placeholder:text-white/40 focus:outline-none focus:border-white/35"
              />
            </div>
            {urlError && <p className="text-xs text-rose-400">{urlError}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="h-10 px-4 rounded-full glass-pill text-xs font-medium text-white hover:bg-white/15 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-10 px-6 rounded-full text-xs font-semibold text-white cursor-pointer"
                style={{ backgroundColor: palette.accent }}
              >
                Load in Theater
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
