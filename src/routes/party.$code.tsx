import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Check, Copy, Crown, Lightbulb, LogOut, Shield, Wifi, WifiOff } from "lucide-react";
import {
  getStoredPartyProfile,
  useWatchParty,
  type PartyUserProfile,
} from "@/lib/watch-party/useWatchParty";
import { useWebRtcBroadcast } from "@/lib/watch-party/useWebRtcBroadcast";
import { useAmeTheme } from "@/lib/ame-theme";
import { PartyPlayer } from "@/components/watch-party/PartyPlayer";
import { PartyChatPanel } from "@/components/watch-party/PartyChatPanel";
import { MediaPickerModal } from "@/components/watch-party/MediaPickerModal";
import { toastManager } from "@/components/ui/toast";

export const Route = createFileRoute("/party/$code")({
  head: ({ params }) => ({
    meta: [{ title: `Room ${params.code.toUpperCase()} — MeowParty` }],
  }),
  component: PartyRoomPage,
});

function PartyRoomPage() {
  const { code } = Route.useParams();
  const roomCode = code.toUpperCase();
  const { palette } = useAmeTheme();

  const [profile, setProfile] = useState<PartyUserProfile>({
    id: "ssr_user",
    name: "Guest",
    color: "#e50914",
  });
  useEffect(() => {
    setProfile(getStoredPartyProfile());
  }, []);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [lightsOut, setLightsOut] = useState(false);
  const [copied, setCopied] = useState(false);

  const party = useWatchParty(roomCode, profile);
  const rtc = useWebRtcBroadcast({
    selfId: party.selfId,
    broadcastingHostId: party.broadcastingHostId,
    participants: party.participants,
    sendSignal: party.sendSignal,
    subscribeSignal: party.subscribeSignal,
  });

  const handleStartBroadcast = () => {
    void rtc.startBroadcast(`${profile.name}'s Live Theater`).catch((err) => {
      toastManager.add({
        title: "Broadcast unavailable",
        description: err instanceof Error ? err.message : "Could not capture screen/tab",
        type: "error",
      });
    });
  };

  const copyInvite = async () => {
    const url = typeof window !== "undefined" ? window.location.href : "";
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toastManager.add({
        title: "Invite link copied",
        description: `Share room ${roomCode} with friends`,
        type: "success",
      });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toastManager.add({
        title: "Copy failed",
        description: url,
        type: "info",
      });
    }
  };

  return (
    <div
      className={`min-h-dvh pb-28 lg:pb-24 transition-colors duration-500 ${
        lightsOut ? "bg-black/95" : ""
      }`}
    >
      <div className="max-w-[1680px] mx-auto px-3 sm:px-6 pt-3 space-y-4">
        {/* ── Top Theater Bar ── */}
        <header className="rounded-2xl sm:rounded-3xl glass-liquid border border-white/15 px-3.5 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <span className="ame-kicker hidden sm:inline">Room</span>
              <span
                className="font-mono text-xs sm:text-sm font-bold tracking-widest px-2.5 py-1 rounded-full border border-white/15 text-white"
                style={{
                  backgroundColor: `color-mix(in srgb, ${palette.accent} 24%, transparent)`,
                }}
              >
                {roomCode}
              </span>
            </div>

            <button
              type="button"
              onClick={() => void copyInvite()}
              className="h-8 px-3 rounded-full glass-pill hover:bg-white/15 text-xs font-medium text-white inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>{copied ? "Copied" : "Invite"}</span>
            </button>

            <span
              className={`inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border ${
                party.status === "connected"
                  ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/25"
                  : "bg-amber-500/10 text-amber-300 border-amber-500/25"
              }`}
            >
              {party.status === "connected" ? (
                <Wifi className="h-3 w-3" />
              ) : (
                <WifiOff className="h-3 w-3" />
              )}
              {party.usingLocalFallback
                ? "Local Tab Sync"
                : party.status === "connected"
                  ? "Live Sync"
                  : party.status}
            </span>

            {party.isHost && (
              <span className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/25">
                <Crown className="h-3 w-3" />
                Host
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {party.isHost && (
              <button
                type="button"
                onClick={() => party.setAllowGuestControl(!party.allowGuestControl)}
                className={`h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 border transition cursor-pointer ${
                  party.allowGuestControl
                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                    : "glass-pill text-white/80 hover:text-white"
                }`}
                title="Toggle whether guests can pause, seek, or change the movie"
              >
                <Shield className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">
                  {party.allowGuestControl ? "Everyone Controls" : "Host Only"}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setLightsOut((v) => !v)}
              className={`h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 border transition cursor-pointer ${
                lightsOut
                  ? "bg-amber-500/20 text-amber-200 border-amber-500/35"
                  : "glass-pill text-white/80 hover:text-white"
              }`}
            >
              <Lightbulb className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{lightsOut ? "Lights On" : "Lights Out"}</span>
            </button>

            <Link
              to="/party"
              className="h-8 px-3 rounded-full glass-pill hover:bg-rose-500/20 hover:text-rose-200 text-xs font-medium text-white/80 inline-flex items-center gap-1.5 transition"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Leave</span>
            </Link>
          </div>
        </header>

        {party.errorMessage && (
          <div className="rounded-2xl bg-rose-500/15 border border-rose-500/30 px-4 py-2 text-xs text-rose-200">
            {party.errorMessage}
          </div>
        )}

        {/* ── Main Responsive Cinema Grid ── */}
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] xl:grid-cols-[1fr_390px] gap-4 items-start">
          <PartyPlayer
            media={party.media}
            playback={party.playback}
            canControl={party.canControl}
            isHost={party.isHost}
            reactions={party.reactions}
            localStream={rtc.localStream}
            remoteStream={rtc.remoteStream}
            isBroadcasting={rtc.isBroadcasting}
            getCurrentTargetTime={party.getCurrentTargetTime}
            onPlay={party.play}
            onPause={party.pause}
            onSeek={party.seek}
            onOpenPicker={() => setPickerOpen(true)}
            onStartBroadcast={handleStartBroadcast}
            onStopBroadcast={rtc.stopBroadcast}
          />

          <PartyChatPanel
            participants={party.participants}
            messages={party.messages}
            selfId={party.selfId}
            onSendChat={party.sendChat}
            onSendReaction={party.sendReaction}
          />
        </div>
      </div>

      <MediaPickerModal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onSelect={(selectedMedia) => party.changeMedia(selectedMedia)}
      />
    </div>
  );
}
