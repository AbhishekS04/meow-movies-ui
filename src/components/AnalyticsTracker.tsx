import { useEffect } from "react";
import { useLocation } from "@tanstack/react-router";
import { analytics } from "@/lib/analytics/client";
import type { ContentType } from "@/lib/analytics/events.types";

function extractContentFromPath(pathname: string): {
  contentId?: string;
  contentType?: ContentType;
} {
  const movieMatch = pathname.match(/^\/(?:movie|watch)\/(\d+)$/);
  if (movieMatch?.[1]) {
    return { contentId: movieMatch[1], contentType: "movie" };
  }
  const tvMatch = pathname.match(/^\/watch\/tv\/(\d+)$/);
  if (tvMatch?.[1]) {
    return { contentId: tvMatch[1], contentType: "tv" };
  }
  return {};
}

export function AnalyticsTracker() {
  const location = useLocation();

  useEffect(() => {
    void analytics.init();
  }, []);

  useEffect(() => {
    const fullPath = `${location.pathname}${location.searchStr || ""}`;
    const contentMeta = extractContentFromPath(location.pathname);
    analytics.trackPageView(fullPath, contentMeta);
  }, [location.pathname, location.searchStr]);

  return null;
}
