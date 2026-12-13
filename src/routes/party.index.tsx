import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { CreateJoinCard } from "@/components/watch-party/CreateJoinModal";
import { createPartyRoom } from "@/lib/watch-party/sync-math";
import type { PartyUserProfile } from "@/lib/watch-party/useWatchParty";
import { useAmeTheme } from "@/lib/ame-theme";
import { Cast, MessageSquare, Radio } from "lucide-react";

export const Route = createFileRoute("/party/")({
  head: () => ({ meta: [{ title: "Watch Party — MeowMovies" }] }),
  component: PartyLobbyPage,
});

function PartyLobbyPage() {
  const navigate = useNavigate();
  const { palette } = useAmeTheme();
  const [creating, setCreating] = useState(false);

  const handleCreateRoom = async (_profile: PartyUserProfile) => {
    setCreating(true);
    try {
      const code = await createPartyRoom();
      void navigate({ to: "/party/$code", params: { code } });
    } finally {
      setCreating(false);
    }
  };

  const handleJoinRoom = (code: string, _profile: PartyUserProfile) => {
    void navigate({ to: "/party/$code", params: { code } });
  };

  return (
    <div className="min-h-[calc(100dvh-5rem)] px-4 pt-6 pb-28 lg:pb-24 flex flex-col items-center justify-center">
      <CreateJoinCard
        onCreateRoom={handleCreateRoom}
        onJoinRoom={handleJoinRoom}
        creating={creating}
      />

      <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-3.5 max-w-2xl w-full">
        <div className="rounded-2xl glass-liquid p-4 border border-white/10">
          <Cast className="h-5 w-5 mb-2" style={{ color: palette.liftedHex }} />
          <p className="text-xs font-semibold text-white">Live Broadcast &amp; Streams</p>
          <p className="text-[11px] text-white/60 mt-1 leading-relaxed">
            Stream your screen/tab with audio, YouTube, MP4/HLS, or any MeowMovies title together.
          </p>
        </div>
        <div className="rounded-2xl glass-liquid p-4 border border-white/10">
          <Radio className="h-5 w-5 text-emerald-400 mb-2" />
          <p className="text-xs font-semibold text-white">Sub-50ms Sync Engine</p>
          <p className="text-[11px] text-white/60 mt-1 leading-relaxed">
            NTP clock calibration and smooth playbackRate locking keep every viewer in sync.
          </p>
        </div>
        <div className="rounded-2xl glass-liquid p-4 border border-white/10">
          <MessageSquare className="h-5 w-5 text-sky-400 mb-2" />
          <p className="text-xs font-semibold text-white">Live Theater Chat</p>
          <p className="text-[11px] text-white/60 mt-1 leading-relaxed">
            Chat and send floating emoji reactions in real time across desktop and mobile.
          </p>
        </div>
      </div>
    </div>
  );
}
