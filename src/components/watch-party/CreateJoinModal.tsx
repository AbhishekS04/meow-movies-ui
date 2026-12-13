import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, Dices, Plus, Users } from "lucide-react";
import { useAmeTheme } from "@/lib/ame-theme";
import SpecularButton from "@/components/SpecularButton";
import { formatCinemaHandle, generateCinemaName } from "@/lib/identity-names";
import { saveUserProfile } from "@/lib/user-profile";
import { getStoredPartyProfile, type PartyUserProfile } from "@/lib/watch-party/useWatchParty";

const COLORS = ["#e50914", "#8b5cf6", "#3b82f6", "#10b981", "#f59e0b", "#ec4899"];

interface CreateJoinCardProps {
  onCreateRoom: (profile: PartyUserProfile) => Promise<void> | void;
  onJoinRoom: (code: string, profile: PartyUserProfile) => void;
  creating?: boolean;
}

export function CreateJoinCard({ onCreateRoom, onJoinRoom, creating }: CreateJoinCardProps) {
  const { palette } = useAmeTheme();
  const [profileId, setProfileId] = useState("ssr_user");
  const [name, setName] = useState("Guest");
  const [color, setColor] = useState(COLORS[0]);
  const [joinCode, setJoinCode] = useState("");

  useEffect(() => {
    const stored = getStoredPartyProfile();
    setProfileId(stored.id);
    setName(stored.name);
    setColor(stored.color);
  }, []);

  const persistProfile = (): PartyUserProfile => {
    const cleanName = name.trim() || generateCinemaName();
    const resolvedId = profileId === "ssr_user" ? getStoredPartyProfile().id : profileId;
    const next: PartyUserProfile = {
      id: resolvedId,
      name: cleanName,
      color,
    };
    saveUserProfile({
      id: resolvedId,
      name: cleanName,
      handle: formatCinemaHandle(cleanName),
      accentColor: color,
    });
    return next;
  };

  const handleRerollName = () => {
    setName((prev) => generateCinemaName(prev));
  };

  const handleJoin = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = joinCode
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "");
    if (cleaned.length < 4) return;
    const profile = persistProfile();
    onJoinRoom(cleaned, profile);
  };

  return (
    <div className="w-full max-w-xl rounded-3xl glass-liquid-strong border border-white/15 p-6 sm:p-8 shadow-2xl space-y-6">
      <div className="flex items-center gap-3.5">
        <div
          className="h-12 w-12 rounded-2xl border border-white/15 grid place-items-center shrink-0"
          style={{
            backgroundColor: `color-mix(in srgb, ${palette.accent} 22%, transparent)`,
            color: palette.liftedHex,
          }}
        >
          <Users className="h-6 w-6" />
        </div>
        <div>
          <p className="ame-kicker">Synchronized Personal Cinema</p>
          <h1 className="text-xl sm:text-2xl font-bold ame-display text-white">
            MeowParty Theater
          </h1>
        </div>
      </div>

      {/* Identity */}
      <div className="space-y-2.5">
        <label className="block text-xs font-medium text-white/75">Your Theater Name</label>
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="flex-1 flex items-center gap-2">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={24}
              placeholder="Your cinema alias"
              className="flex-1 h-10 rounded-full bg-white/[0.08] border border-white/15 px-4 text-sm text-white placeholder:text-white/40 focus:outline-none focus:border-white/35"
            />
            <button
              type="button"
              onClick={handleRerollName}
              title="Shuffle cinema name"
              aria-label="Shuffle cinema name"
              className="h-10 px-3 rounded-full glass-pill hover:bg-white/15 border border-white/15 text-xs font-medium text-white/85 hover:text-white inline-flex items-center gap-1.5 transition active:scale-95 cursor-pointer shrink-0"
            >
              <Dices className="h-4 w-4 text-primary" />
              <span className="hidden xs:inline">Reroll</span>
            </button>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                aria-label={`Color ${c}`}
                className={`h-6 w-6 rounded-full transition cursor-pointer ${
                  color === c
                    ? "ring-2 ring-white ring-offset-2 ring-offset-[#0a0a0a] scale-110"
                    : ""
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Create Room */}
      <SpecularButton
        disabled={creating}
        onClick={() => void onCreateRoom(persistProfile())}
        className="w-full h-12 rounded-full justify-center text-sm font-semibold"
      >
        <Plus className="h-4 w-4" />
        {creating ? "Creating Theater Room..." : "Create a New Watch Room"}
      </SpecularButton>

      <div className="relative flex items-center py-0.5">
        <div className="flex-grow border-t border-white/10" />
        <span className="shrink mx-3 text-[11px] uppercase tracking-wider text-white/45">
          or join a friend&apos;s room
        </span>
        <div className="flex-grow border-t border-white/10" />
      </div>

      {/* Join by Code */}
      <form onSubmit={handleJoin} className="flex flex-col sm:flex-row gap-2.5">
        <input
          type="text"
          value={joinCode}
          onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
          maxLength={12}
          placeholder="Enter room code (e.g. MEOW42)"
          className="flex-1 h-11 rounded-full bg-white/[0.08] border border-white/15 px-4 text-sm font-mono tracking-wider text-white placeholder:text-white/35 focus:outline-none focus:border-white/35 uppercase"
        />
        <button
          type="submit"
          disabled={joinCode.trim().length < 4}
          className="h-11 px-6 rounded-full bg-white text-black font-semibold text-sm hover:bg-white/90 disabled:opacity-40 inline-flex items-center justify-center gap-1.5 transition cursor-pointer shrink-0"
        >
          Join Room
          <ArrowRight className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
