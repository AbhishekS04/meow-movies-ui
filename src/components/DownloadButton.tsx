/**
 * DownloadButton.tsx
 * ──────────────────
 * Self-contained download button backed by `/api/downloads/*`
 * (natively proxied to `meow-movies-backend`).
 */

import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from "react";
import {
  Download,
  Loader2,
  X,
  ChevronDown,
  CheckCircle,
  AlertCircle,
  ExternalLink,
  Zap,
  Info,
} from "lucide-react";

import { isPrivateOrLoopbackHost } from "@/lib/url-safety";
import { resolveApiUrl } from "@/lib/backend";

export function isSafeHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    if (u.username || u.password) return false;
    if (isPrivateOrLoopbackHost(u.hostname, true)) return false;
    return true;
  } catch {
    return false;
  }
}

// ── Types ─────────────────────────────────────────────────────────────────────

interface QualityOption {
  label: string;
  dlUrl: string;
  type: "movie" | "series";
  resolution: string;
  size: string;
  bitDepth: string;
  audio: string;
  source: string;
  isHevc: boolean;
}

interface FindResult {
  found: boolean;
  match: { title: string; url: string; score: number } | null;
  title: string;
  url: string;
  type: string;
  qualities: QualityOption[];
  alternatives: { title: string; url: string; score: number }[];
}

type DownloadState =
  | { phase: "idle" }
  | { phase: "searching" }
  | { phase: "not_found"; alternatives: FindResult["alternatives"] }
  | { phase: "picking"; result: FindResult }
  | { phase: "triggering"; messages: string[]; quality: QualityOption }
  | { phase: "ready"; downloadUrl: string; method: string; quality: QualityOption }
  | { phase: "error"; message: string; quality?: QualityOption };

interface DownloadButtonProps {
  title: string;
  year: number;
  type: "movie" | "tv";
  season?: number;
  episode?: number;
}

// ── Resolution badge colors ───────────────────────────────────────────────────
function resolutionColor(res: string): string {
  switch (res) {
    case "4K":
      return "bg-yellow-500/20 text-yellow-300 border-yellow-500/30";
    case "1080p":
      return "bg-blue-500/20 text-blue-300 border-blue-500/30";
    case "720p":
      return "bg-green-500/20 text-green-300 border-green-500/30";
    case "480p":
      return "bg-orange-500/20 text-orange-300 border-orange-500/30";
    default:
      return "bg-white/10 text-white/60 border-white/20";
  }
}

// ── Quality Card ──────────────────────────────────────────────────────────────
function QualityCard({ q, onClick }: { q: QualityOption; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="w-full text-left p-3 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 hover:border-white/25 transition-all duration-200 group cursor-pointer"
    >
      <div className="flex items-start gap-3">
        {/* Resolution badge */}
        <span
          className={`shrink-0 text-[11px] font-bold px-2 py-0.5 rounded-md border ${resolutionColor(q.resolution)} mt-0.5`}
        >
          {q.resolution}
        </span>

        <div className="flex-1 min-w-0">
          <p className="text-xs font-semibold text-white/90 group-hover:text-white leading-snug line-clamp-2">
            {q.label}
          </p>

          <div className="flex flex-wrap gap-1.5 mt-1.5">
            {q.size && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.07] text-white/50">
                {q.size}
              </span>
            )}
            {q.audio && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300">
                {q.audio}
              </span>
            )}
            {q.source && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.07] text-white/50">
                {q.source}
              </span>
            )}
            {q.isHevc && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300">
                HEVC
              </span>
            )}
          </div>
        </div>

        {/* Arrow hint */}
        <Download className="h-3.5 w-3.5 text-white/20 group-hover:text-white/60 shrink-0 mt-0.5 transition-colors" />
      </div>
    </button>
  );
}

// ── SSE Progress Log ──────────────────────────────────────────────────────────
function ProgressLog({ messages }: { messages: string[] }) {
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  return (
    <div className="bg-black/40 rounded-xl border border-white/10 p-3 font-mono text-[11px] text-white/70 max-h-36 overflow-y-auto scrollbar-hide space-y-1">
      {messages.length === 0 ? (
        <span className="text-white/30">Initializing…</span>
      ) : (
        messages.map((m, i) => (
          <div
            key={i}
            className={`leading-relaxed ${i === messages.length - 1 ? "text-white/90" : "text-white/50"}`}
          >
            {m}
          </div>
        ))
      )}
      <div ref={endRef} />
    </div>
  );
}

// ── Main Component ────────────────────────────────────────────────────────────
export function DownloadButton({ title, year, type, season, episode }: DownloadButtonProps) {
  const [state, setState] = useState<DownloadState>({ phase: "idle" });
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const sseRef = useRef<EventSource | null>(null);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const [panelStyle, setPanelStyle] = useState<React.CSSProperties>({});

  // ── Smart viewport-aware positioning ─────────────────────────────────────
  useLayoutEffect(() => {
    if (!open || !btnRef.current || !panelRef.current) return;

    const PANEL_W = 340;
    const PANEL_H = panelRef.current.offsetHeight || 480;
    const GAP = 8;
    const MARGIN = 12; // min distance from viewport edges

    const btn = btnRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // Vertical: prefer below, flip above if not enough room
    const spaceBelow = vh - btn.bottom - GAP;
    const spaceAbove = btn.top - GAP;
    let top: number;
    if (spaceBelow >= Math.min(PANEL_H, 280)) {
      top = btn.bottom + GAP;
    } else if (spaceAbove > spaceBelow) {
      top = Math.max(MARGIN, btn.top - GAP - PANEL_H);
    } else {
      top = btn.bottom + GAP;
    }
    // Clamp so it never goes below viewport
    top = Math.min(top, vh - MARGIN - Math.min(PANEL_H, vh - MARGIN * 2));
    top = Math.max(top, MARGIN);

    // Horizontal: align to button left, clamp right edge
    let left = btn.left;
    if (left + PANEL_W > vw - MARGIN) {
      left = vw - MARGIN - Math.min(PANEL_W, vw - MARGIN * 2);
    }
    left = Math.max(MARGIN, left);

    setPanelStyle({
      position: "fixed",
      top,
      left,
      width: Math.min(PANEL_W, vw - MARGIN * 2),
      maxHeight: vh - top - MARGIN,
    });
  }, [open, state.phase]);

  const closePanel = useCallback(() => {
    setOpen(false);
    // Don't reset state if a download is ready — keep it for re-open
    if (state.phase === "triggering") {
      sseRef.current?.close();
      setState({ phase: "idle" });
    }
  }, [state.phase]);

  // Close panel on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        panelRef.current &&
        !panelRef.current.contains(target) &&
        btnRef.current &&
        !btnRef.current.contains(target)
      ) {
        closePanel();
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open, closePanel]);

  // Cleanup SSE and in-flight fetch on unmount
  useEffect(() => {
    return () => {
      sseRef.current?.close();
      fetchAbortRef.current?.abort();
    };
  }, []);

  // Reset cached download state when title/season/episode changes
  useEffect(() => {
    sseRef.current?.close();
    fetchAbortRef.current?.abort();
    setState({ phase: "idle" });
    setOpen(false);
  }, [title, year, type, season, episode]);

  // ── Step 1: Fetch quality list from /api/find ─────────────────────────────
  const fetchQualities = async () => {
    fetchAbortRef.current?.abort();
    const ac = new AbortController();
    fetchAbortRef.current = ac;

    setOpen(true);
    setState({ phase: "searching" });

    try {
      const params = new URLSearchParams({
        title,
        year: String(year),
        type: type === "tv" ? "series" : "movie",
        ...(season ? { season: String(season) } : {}),
      });

      const findUrl =
        resolveApiUrl(`/api/downloads/find?${params.toString()}`) ||
        `/api/downloads/find?${params.toString()}`;
      const signal =
        typeof AbortSignal.any === "function"
          ? AbortSignal.any([ac.signal, AbortSignal.timeout(15_000)])
          : ac.signal;
      const res = await fetch(findUrl, { signal });
      if (ac.signal.aborted) return;
      if (!res.ok) throw new Error(`API error: ${res.status}`);
      const data: FindResult = await res.json();
      if (ac.signal.aborted) return;

      const safeQualities = (data.qualities ?? []).filter((q) => isSafeHttpUrl(q.dlUrl));
      if (!data.found || safeQualities.length === 0) {
        setState({ phase: "not_found", alternatives: data.alternatives ?? [] });
      } else {
        setState({ phase: "picking", result: { ...data, qualities: safeQualities } });
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setState({
        phase: "error",
        message: err instanceof Error ? err.message : "Failed to search downloads.",
      });
    }
  };

  const handleOpen = async () => {
    if (open) {
      closePanel();
      return;
    }
    setOpen(true);

    // If already have a result, just re-open
    if (state.phase !== "idle" && state.phase !== "searching") return;

    await fetchQualities();
  };

  // ── Step 2: Trigger download via SSE from /api/trigger ───────────────────
  const handleQualitySelect = (q: QualityOption) => {
    sseRef.current?.close();

    setState({ phase: "triggering", messages: [], quality: q });

    const params = new URLSearchParams({ url: q.dlUrl });
    if (episode) params.set("episode", String(episode));

    const triggerUrl =
      resolveApiUrl(`/api/downloads/trigger?${params.toString()}`) ||
      `/api/downloads/trigger?${params.toString()}`;
    const sse = new EventSource(triggerUrl);
    sseRef.current = sse;

    sse.onmessage = (e) => {
      try {
        const payload = JSON.parse(e.data);

        if (payload.type === "status") {
          const msg = String(payload.message ?? "").slice(0, 300);
          setState((prev) => {
            if (prev.phase !== "triggering") return prev;
            return { ...prev, messages: [...prev.messages.slice(-99), msg] };
          });
        } else if (payload.type === "done") {
          sse.close();
          if (typeof payload.downloadUrl === "string" && isSafeHttpUrl(payload.downloadUrl)) {
            setState({
              phase: "ready",
              downloadUrl: payload.downloadUrl,
              method: String(payload.method || "bot"),
              quality: q,
            });
          } else {
            setState({
              phase: "error",
              message: "Invalid download link returned by bot.",
              quality: q,
            });
          }
        } else if (payload.type === "error") {
          sse.close();
          setState({
            phase: "error",
            message: payload.message,
            quality: q,
          });
        }
      } catch (err) {
        console.warn("[DownloadButton] Failed to parse SSE event payload:", err);
      }
    };

    sse.onerror = () => {
      sse.close();
      setState((prev) => {
        if (prev.phase === "ready") return prev; // already done
        return {
          phase: "error",
          message: "❌ Connection to bot lost. Please try again.",
          quality: prev.phase === "triggering" ? prev.quality : undefined,
        };
      });
    };
  };

  // ── Reset to quality picker ───────────────────────────────────────────────
  const handleRetry = () => {
    if (state.phase === "error" && "quality" in state && state.quality) {
      handleQualitySelect(state.quality);
    } else {
      void fetchQualities();
    }
  };

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="relative">
      {/* Trigger button */}
      <button
        type="button"
        id="download-btn"
        ref={btnRef}
        onClick={() => void handleOpen()}
        title="Download this title"
        className={`flex items-center gap-1.5 h-9 px-3.5 rounded-full border text-sm font-medium transition-all duration-200 cursor-pointer
          ${
            open
              ? "bg-emerald-500/20 border-emerald-400/50 text-emerald-300 backdrop-blur-md"
              : state.phase === "ready"
                ? "bg-emerald-500/20 border-emerald-400/50 text-emerald-300 animate-pulse backdrop-blur-md"
                : "glass-pill text-white/80 hover:bg-white/[0.14] hover:text-white"
          }`}
      >
        {state.phase === "searching" ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : state.phase === "ready" ? (
          <CheckCircle className="h-4 w-4" />
        ) : (
          <Download className="h-4 w-4" />
        )}
        <span className="hidden sm:inline">{state.phase === "ready" ? "Ready!" : "Download"}</span>
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 rotate-180 transition-transform" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 transition-transform" />
        )}
      </button>

      {/* Dropdown panel — fixed, viewport-aware */}
      {open && (
        <div
          ref={panelRef}
          style={panelStyle}
          className="
            z-[9999] overflow-y-auto
            rounded-3xl glass-liquid-strong
            shadow-2xl
            animate-in fade-in zoom-in-95 duration-150
          "
        >
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.07]">
            <div className="flex items-center gap-2">
              <Download className="h-4 w-4 text-emerald-400" />
              <span className="text-sm font-semibold text-white">Download</span>
              {state.phase === "picking" && (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                  {state.result.qualities.length} options
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={closePanel}
                aria-label="Close download panel"
                className="h-6 w-6 rounded-md hover:bg-white/10 flex items-center justify-center text-white/40 hover:text-white transition-colors cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="p-3">
            {/* ── Searching ── */}
            {state.phase === "searching" && (
              <div className="flex flex-col items-center gap-3 py-8">
                <div className="relative">
                  <div className="h-12 w-12 rounded-full bg-emerald-500/10 flex items-center justify-center">
                    <Loader2 className="h-5 w-5 text-emerald-400 animate-spin" />
                  </div>
                  <div className="absolute inset-0 rounded-full border border-emerald-500/20 animate-ping" />
                </div>
                <div className="text-center">
                  <p className="text-sm font-medium text-white/80">Searching downloads…</p>
                  <p className="text-[11px] text-white/40 mt-1">
                    {title} ({year})
                  </p>
                </div>
              </div>
            )}

            {/* ── Not Found ── */}
            {state.phase === "not_found" && (
              <div className="py-4 text-center space-y-3">
                <div className="h-10 w-10 rounded-full bg-orange-500/10 flex items-center justify-center mx-auto">
                  <Info className="h-5 w-5 text-orange-400" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-white/80">No downloads found</p>
                  <p className="text-[11px] text-white/40 mt-1">
                    &quot;{title}&quot; has no available download links right now.
                  </p>
                </div>
                <button
                  onClick={() => setState({ phase: "idle" })}
                  className="text-[11px] text-white/40 hover:text-white/70 transition-colors underline underline-offset-2 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* ── Quality Picker ── */}
            {state.phase === "picking" && (
              <div className="space-y-2">
                {/* Matched title */}
                <div className="flex items-center gap-2 px-1 mb-3">
                  <div className="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0" />
                  <p className="text-[11px] text-white/50 truncate">
                    Matched: <span className="text-white/70">{state.result.title || title}</span>
                  </p>
                </div>

                {/* Quality list */}
                <div className="space-y-1.5 max-h-[280px] overflow-y-auto scrollbar-hide pr-0.5">
                  {state.result.qualities.map((q, i) => (
                    <QualityCard
                      key={`${q.dlUrl}-${i}`}
                      q={q}
                      onClick={() => handleQualitySelect(q)}
                    />
                  ))}
                </div>

                <p className="text-[10px] text-white/30 text-center pt-1">
                  Select a quality to prepare download
                </p>
              </div>
            )}

            {/* ── Triggering (SSE progress) ── */}
            {state.phase === "triggering" && (
              <div className="space-y-3">
                {/* Selected quality badge */}
                <div className="flex items-center gap-2 px-1">
                  <span
                    className={`text-[11px] font-bold px-2 py-0.5 rounded-md border ${resolutionColor(state.quality.resolution)}`}
                  >
                    {state.quality.resolution}
                  </span>
                  <p className="text-[11px] text-white/50 truncate">{state.quality.label}</p>
                </div>

                {/* Animated bot indicator */}
                <div className="flex items-center gap-2.5 px-1">
                  <div className="relative shrink-0">
                    <div className="h-7 w-7 rounded-full bg-violet-500/20 flex items-center justify-center">
                      <Zap className="h-3.5 w-3.5 text-violet-400" />
                    </div>
                    <div className="absolute inset-0 rounded-full border border-violet-500/30 animate-ping" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-white/80">Preparing download…</p>
                    <p className="text-[10px] text-white/40">This may take 15–30 seconds</p>
                  </div>
                </div>

                {/* Progress log */}
                <ProgressLog messages={state.messages} />

                <button
                  onClick={() => {
                    sseRef.current?.close();
                    setState({ phase: "idle" });
                  }}
                  className="text-[11px] text-white/30 hover:text-white/60 transition-colors underline underline-offset-2 cursor-pointer w-full text-center"
                >
                  Cancel
                </button>
              </div>
            )}

            {/* ── Ready ── */}
            {state.phase === "ready" && (
              <div className="space-y-3">
                {/* Quality badge */}
                <div className="flex items-center gap-2 px-1">
                  <span
                    className={`text-[11px] font-bold px-2 py-0.5 rounded-md border ${resolutionColor(state.quality.resolution)}`}
                  >
                    {state.quality.resolution}
                  </span>
                  <p className="text-[11px] text-white/50 truncate">{state.quality.label}</p>
                </div>

                {/* Success indicator */}
                <div className="flex items-center gap-2.5 bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-3 py-2.5">
                  <CheckCircle className="h-5 w-5 text-emerald-400 shrink-0" />
                  <div>
                    <p className="text-xs font-semibold text-emerald-300">Download link ready!</p>
                    <p className="text-[10px] text-white/40 mt-0.5">
                      via {state.method?.replace(/_/g, " ")}
                    </p>
                  </div>
                </div>

                {/* Download button */}
                <a
                  href={state.downloadUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="
                    flex items-center justify-center gap-2
                    w-full h-10 rounded-xl
                    bg-gradient-to-r from-emerald-600 to-emerald-500
                    hover:from-emerald-500 hover:to-emerald-400
                    text-white text-sm font-bold
                    transition-all duration-200 shadow-lg shadow-emerald-900/30
                    hover:shadow-emerald-900/50 hover:scale-[1.02] active:scale-[0.98]
                  "
                >
                  <Download className="h-4 w-4" />
                  Download Now
                  <ExternalLink className="h-3.5 w-3.5 opacity-70" />
                </a>

                {/* Pick different quality */}
                <button
                  onClick={() => {
                    void fetchQualities();
                  }}
                  className="text-[11px] text-white/30 hover:text-white/60 transition-colors underline underline-offset-2 cursor-pointer w-full text-center"
                >
                  Choose different quality
                </button>
              </div>
            )}

            {/* ── Error ── */}
            {state.phase === "error" && (
              <div className="space-y-3 py-2">
                <div className="flex items-start gap-2.5 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2.5">
                  <AlertCircle className="h-5 w-5 text-red-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-red-300">
                      {state.message === "Failed to fetch"
                        ? "Download service unavailable"
                        : state.message}
                    </p>
                    <p className="text-[11px] text-red-300/80 leading-relaxed">
                      Connect a backend service or retry in a moment.
                    </p>
                  </div>
                </div>

                <div className="flex gap-2">
                  <button
                    onClick={handleRetry}
                    className="flex-1 h-9 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-xs font-semibold text-white/70 hover:text-white transition-all cursor-pointer border border-white/10"
                  >
                    Retry
                  </button>
                  <button
                    onClick={() => {
                      setState({ phase: "idle" });
                      setOpen(false);
                    }}
                    className="flex-1 h-9 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] text-xs font-medium text-white/50 hover:text-white/70 transition-all cursor-pointer border border-white/10"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Footer note */}
          {(state.phase === "picking" || state.phase === "idle") && (
            <div className="px-4 py-2.5 border-t border-white/[0.05]">
              <p className="text-[10px] text-white/25 text-center">
                Powered by MeowMovies Backend · Use responsibly
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
