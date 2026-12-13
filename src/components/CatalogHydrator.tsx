import { useEffect, useLayoutEffect, useRef } from "react";
import { hydrateMovies, type PreloadData } from "@/data/movies";
import { startBackgroundPreload } from "@/lib/catalog-preloader";

/** Syncs SSR loader catalog snapshot into module-level movie store and starts background IDB sync. */
export function CatalogHydrator({ catalog }: { catalog: PreloadData }) {
  const lastCatalogRef = useRef<PreloadData | null>(null);
  if (lastCatalogRef.current !== catalog) {
    lastCatalogRef.current = catalog;
    hydrateMovies(catalog);
  }

  useLayoutEffect(() => {
    if (lastCatalogRef.current !== catalog) {
      lastCatalogRef.current = catalog;
      hydrateMovies(catalog);
    }
  }, [catalog]);

  useEffect(() => {
    // Start background sync of TMDB catalog into IndexedDB after initial hydration
    startBackgroundPreload();
  }, []);

  return null;
}
