import { useMemo, useState } from "react";
import {
  backdropCandidates,
  moviePlaceholderDataUrl,
  normalizeTmdbPath,
  posterCandidates,
  tmdbImageCandidates,
  type TmdbImageSize,
} from "@/lib/tmdb-images";

type MovieImageKind = "poster" | "backdrop" | "profile";

type MovieImageProps = {
  src?: string | null;
  alt: string;
  className?: string;
  posterPath?: string | null;
  backdropPath?: string | null;
  kind?: MovieImageKind;
  preferredSize?: TmdbImageSize;
  loading?: "lazy" | "eager";
  fetchPriority?: "high" | "low" | "auto";
  sizes?: string;
  placeholderSeed?: number;
};

const candidatesCache = new Map<string, string[]>();
const placeholderCache = new Map<string, string>();

function buildCandidates(props: Omit<MovieImageProps, "alt">): string[] {
  const { src, posterPath, backdropPath, kind = "poster", preferredSize } = props;

  if (src?.startsWith("data:") || src?.startsWith("blob:")) {
    return [src];
  }

  const poster = normalizeTmdbPath(posterPath) ?? normalizeTmdbPath(src);
  const backdrop = normalizeTmdbPath(backdropPath);

  if (kind === "backdrop") {
    return backdropCandidates(backdrop ?? poster, poster);
  }
  if (kind === "profile") {
    return tmdbImageCandidates(poster, preferredSize ?? "w300");
  }
  return posterCandidates(poster, backdrop);
}

function getCachedCandidates(props: Omit<MovieImageProps, "alt">): string[] {
  const key = `${props.src ?? ""}|${props.posterPath ?? ""}|${props.backdropPath ?? ""}|${props.kind ?? "poster"}|${props.preferredSize ?? ""}`;
  let cached = candidatesCache.get(key);
  if (!cached) {
    if (candidatesCache.size >= 1000) {
      const oldest = candidatesCache.keys().next().value;
      if (oldest !== undefined) candidatesCache.delete(oldest);
    }
    cached = buildCandidates(props);
    candidatesCache.set(key, cached);
  }
  return cached;
}

function getCachedPlaceholder(alt: string, seed: number): string {
  const key = `${alt}:${seed}`;
  let cached = placeholderCache.get(key);
  if (!cached) {
    if (placeholderCache.size >= 500) {
      const oldest = placeholderCache.keys().next().value;
      if (oldest !== undefined) placeholderCache.delete(oldest);
    }
    cached = moviePlaceholderDataUrl(alt, seed);
    placeholderCache.set(key, cached);
  }
  return cached;
}

export function MovieImage({
  src,
  alt,
  className,
  posterPath,
  backdropPath,
  kind = "poster",
  preferredSize,
  loading = "lazy",
  fetchPriority,
  sizes,
  placeholderSeed = 0,
}: MovieImageProps) {
  const candidates = useMemo(
    () => getCachedCandidates({ src, posterPath, backdropPath, kind, preferredSize }),
    [src, posterPath, backdropPath, kind, preferredSize],
  );

  const nextKey = `${src ?? ""}|${posterPath ?? ""}|${backdropPath ?? ""}`;
  const [imgState, setImgState] = useState<{ key: string; index: number }>({
    key: nextKey,
    index: 0,
  });
  const index = imgState.key === nextKey ? imgState.index : 0;
  const totalCount = candidates.length + 1;
  const current =
    index < candidates.length ? candidates[index] : getCachedPlaceholder(alt, placeholderSeed);

  const srcSet = useMemo(() => {
    if (!current || current.startsWith("data:") || current.startsWith("blob:")) return undefined;
    const match = current.match(/^(.+?\/(?:t\/p|tmdb-img))\/(?:w\d+|original)(\/.+)$/);
    if (!match) return undefined;
    const [, base, file] = match;
    if (kind === "poster") {
      return `${base}/w300${file} 300w, ${base}/w500${file} 500w`;
    }
    if (kind === "backdrop") {
      return `${base}/w780${file} 780w, ${base}/w1280${file} 1280w`;
    }
    return undefined;
  }, [current, kind]);

  const resolvedSizes =
    sizes ??
    (srcSet
      ? kind === "poster"
        ? "(max-width: 640px) 150px, 200px"
        : "(max-width: 768px) 100vw, 1280px"
      : undefined);

  return (
    <img
      src={current}
      srcSet={srcSet}
      sizes={resolvedSizes}
      alt={alt}
      loading={loading}
      fetchPriority={fetchPriority}
      decoding="async"
      referrerPolicy="no-referrer"
      className={className}
      onError={() => {
        setImgState((prev) => {
          const curIdx = prev.key === nextKey ? prev.index : 0;
          const nextIdx = curIdx + 1 < totalCount ? curIdx + 1 : curIdx;
          return prev.key === nextKey && prev.index === nextIdx
            ? prev
            : { key: nextKey, index: nextIdx };
        });
      }}
    />
  );
}
