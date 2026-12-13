import { useMemo, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { motion } from "motion/react";
import {
  Sparkles,
  Film,
  Bell as BellIcon,
  TrendingUp,
  Play,
  Bookmark,
  ChevronRight,
} from "lucide-react";
import { MOVIES, getMovie } from "@/data/movies";
import { useInProgress } from "@/lib/watchProgress";
import { useWatchlist } from "@/lib/watchlist";
import { useUserTasteProfile } from "@/lib/recommendations/taste-profile";
import { rankPersonalizedFeed } from "@/lib/recommendations/engine";
import { movieToCandidate } from "@/lib/recommendations/service";
import AnimatedList, { type AnimatedListItem } from "@/components/AnimatedList";
import { PageHeader } from "@/components/PageHeader";
import { toastManager } from "@/components/ui/toast";

export const Route = createFileRoute("/notifications")({
  head: () => ({ meta: [{ title: "Notifications — MeowMovies" }] }),
  component: NotificationsPage,
});

const CATEGORIES = ["All", "Releases", "Recommendations", "Trending", "Updates"] as const;
type CategoryFilter = (typeof CATEGORIES)[number];

interface NotificationEntry {
  id: string;
  category: Exclude<CategoryFilter, "All">;
  icon: typeof Sparkles;
  color: string;
  title: string;
  body: string;
  time: string;
  img?: string;
  movieId?: string;
  mediaType?: "movie" | "tv";
}

function NotificationsPage() {
  const navigate = useNavigate();
  const [activeCategory, setActiveCategory] = useState<CategoryFilter>("All");
  const inProgress = useInProgress();
  const watchlist = useWatchlist();
  const tasteProfile = useUserTasteProfile();

  const items: NotificationEntry[] = useMemo(() => {
    const out: NotificationEntry[] = [];

    for (const item of inProgress.slice(0, 3)) {
      const m = getMovie(item.movieId, item.mediaType);
      if (m) {
        out.push({
          id: `prog-${item.mediaType}-${m.id}`,
          category: "Updates",
          icon: Play,
          color: "text-emerald-400",
          title: `Continue watching ${m.title}`,
          body:
            item.mediaType === "tv" && item.lastSeason
              ? `Resume Season ${item.lastSeason}, Episode ${item.lastEpisode || 1} (${Math.round(item.progress * 100)}% complete).`
              : `Pick up right where you left off (${Math.round(item.progress * 100)}% complete).`,
          time: "Active",
          img: m.poster,
          movieId: m.id,
          mediaType: item.mediaType,
        });
      }
    }

    for (const item of watchlist.slice(0, 2)) {
      const m = getMovie(item.id, item.mediaType);
      if (m) {
        out.push({
          id: `wl-${item.mediaType}-${m.id}`,
          category: "Recommendations",
          icon: Bookmark,
          color: "text-sky-400",
          title: `${m.title} is ready in My List`,
          body: "Saved to your library — tap to watch or start a Watch Party.",
          time: "Saved",
          img: m.poster,
          movieId: m.id,
          mediaType: item.mediaType,
        });
      }
    }

    if (MOVIES[0]) {
      out.push({
        id: `rel-${MOVIES[0].id}`,
        category: "Releases",
        icon: Sparkles,
        color: "text-primary",
        title: `${MOVIES[0].title} is now streaming`,
        body: "Featured cinema spotlight — click to open in the player.",
        time: "New",
        img: MOVIES[0].poster,
        movieId: MOVIES[0].id,
        mediaType: MOVIES[0].mediaType ?? "movie",
      });
    }
    const personalizedPicks = rankPersonalizedFeed({
      candidates: MOVIES.map((m, idx) => movieToCandidate(m, "catalog", idx)),
      profile: tasteProfile,
      limit: 2,
      excludeSeen: true,
    });
    const topPick = personalizedPicks[0] ?? MOVIES[1];
    if (topPick) {
      const reason =
        "reason" in topPick && topPick.reason
          ? topPick.reason
          : "Selected from top-rated titles in the catalog.";
      out.push({
        id: `rec-${topPick.mediaType ?? "movie"}-${topPick.id}`,
        category: "Recommendations",
        icon: Film,
        color: "text-sky-400",
        title: `Recommended for you: ${topPick.title}`,
        body: `${reason} — ★ ${topPick.rating.toFixed(1)}`,
        time: "For You",
        img: topPick.poster,
        movieId: topPick.id,
        mediaType: topPick.mediaType ?? "movie",
      });
    }
    if (MOVIES[2]) {
      out.push({
        id: `trd-${MOVIES[2].id}`,
        category: "Trending",
        icon: TrendingUp,
        color: "text-violet-400",
        title: `${MOVIES[2].title} is trending this week`,
        body: "Climbing the global Top 10 — see what everyone is watching.",
        time: "Top 10",
        img: MOVIES[2].poster,
        movieId: MOVIES[2].id,
        mediaType: MOVIES[2].mediaType ?? "movie",
      });
    }

    out.push({
      id: "sys-liquid-glass",
      category: "Updates",
      icon: BellIcon,
      color: "text-emerald-400",
      title: "Liquid Glass Studio is active",
      body: "Customize blur, vibrancy, and refraction presets in Profile → Glass Tuner.",
      time: "Tip",
    });

    return out;
  }, [inProgress, watchlist, tasteProfile]);

  const filtered = useMemo(
    () => (activeCategory === "All" ? items : items.filter((n) => n.category === activeCategory)),
    [activeCategory, items],
  );

  const handleOpen = (entry: NotificationEntry) => {
    if (entry.movieId) {
      if (entry.mediaType === "tv") {
        void navigate({ to: "/watch/tv/$id", params: { id: entry.movieId } });
      } else {
        void navigate({ to: "/watch/$id", params: { id: entry.movieId } });
      }
    } else {
      toastManager.add({
        title: entry.title,
        description: entry.body,
        type: "info",
      });
    }
  };

  return (
    <div className="page-enter">
      <PageHeader
        eyebrow="Activity"
        title="Notifications"
        description="Resume reminders, watchlist alerts, trending picks, and studio updates."
      />

      <div className="px-4 md:px-10 pb-16 max-w-3xl">
        <div className="inline-flex max-w-full gap-1 mb-6 overflow-x-auto scrollbar-hide rounded-full glass-liquid p-1">
          {CATEGORIES.map((c) => {
            const active = activeCategory === c;
            return (
              <button
                type="button"
                key={c}
                onClick={() => setActiveCategory(c)}
                className={`relative px-4 h-8 rounded-full text-xs sm:text-sm font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  active ? "text-black font-semibold" : "text-white/70 hover:text-white"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="notif-filter-puck"
                    transition={{ type: "spring", stiffness: 380, damping: 32 }}
                    className="absolute inset-0 rounded-full bg-white shadow-sm"
                  />
                )}
                <span className="relative z-10">{c}</span>
              </button>
            );
          })}
        </div>

        <AnimatedList
          key={activeCategory}
          items={filtered as unknown as AnimatedListItem[]}
          width="100%"
          maxHeight={560}
          theme="dark"
          frame
          radius={16}
          gap={8}
          stagger={40}
          onItemSelect={(_, index) => {
            const entry = filtered[index];
            if (entry) handleOpen(entry);
          }}
          renderItem={(_, index) => {
            const n = filtered[index];
            if (!n) return null;
            const Icon = n.icon;
            return (
              <div className="flex items-start gap-3.5 w-full min-w-0">
                {n.img ? (
                  <img
                    src={n.img}
                    alt=""
                    loading="lazy"
                    className="h-14 w-22 rounded-xl object-cover shrink-0 ring-1 ring-white/10"
                  />
                ) : (
                  <div
                    className={`h-14 w-22 rounded-xl grid place-items-center bg-white/[0.06] border border-white/10 shrink-0 ${n.color}`}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="ame-kicker text-[9px]">{n.category}</span>
                    <span className="ml-auto rounded-full glass-pill px-2 py-0.5 text-[10px] text-white/60 whitespace-nowrap">
                      {n.time}
                    </span>
                  </div>
                  <p className="font-semibold text-sm text-white leading-tight mt-0.5 truncate">
                    {n.title}
                  </p>
                  <p className="text-xs text-white/55 mt-1 line-clamp-2">{n.body}</p>
                </div>
                <ChevronRight className="h-4 w-4 text-white/35 shrink-0 self-center" />
              </div>
            );
          }}
        />
      </div>
    </div>
  );
}
