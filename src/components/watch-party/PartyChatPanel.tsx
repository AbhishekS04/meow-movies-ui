import { useEffect, useRef, useState, type FormEvent } from "react";
import { Crown, MessageSquare, Send, Users } from "lucide-react";
import { useAmeTheme } from "@/lib/ame-theme";
import type { ChatMessage, Participant } from "@/lib/watch-party/types";

const QUICK_REACTIONS = ["🍿", "😂", "😱", "❤️", "🔥", "👏"];

interface PartyChatPanelProps {
  participants: Participant[];
  messages: ChatMessage[];
  selfId: string;
  onSendChat: (text: string) => void;
  onSendReaction: (emoji: string) => void;
}

export function PartyChatPanel({
  participants,
  messages,
  selfId,
  onSendChat,
  onSendReaction,
}: PartyChatPanelProps) {
  const { palette } = useAmeTheme();
  const [draft, setDraft] = useState("");
  const [activeTab, setActiveTab] = useState<"chat" | "people">("chat");
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && activeTab === "chat") {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, activeTab]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    onSendChat(draft);
    setDraft("");
  };

  return (
    <aside className="flex flex-col h-[420px] sm:h-[480px] lg:h-[calc(100dvh-10.5rem)] rounded-3xl glass-liquid border border-white/15 overflow-hidden">
      {/* ── Header & Tabs ── */}
      <div className="px-4 py-3 border-b border-white/10 shrink-0 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 bg-white/[0.06] p-1 rounded-full border border-white/10">
          <button
            type="button"
            onClick={() => setActiveTab("chat")}
            className={`px-3 py-1 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${
              activeTab === "chat" ? "bg-white text-black" : "text-white/70 hover:text-white"
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            Chat
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("people")}
            className={`px-3 py-1 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${
              activeTab === "people" ? "bg-white text-black" : "text-white/70 hover:text-white"
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            People ({participants.length})
          </button>
        </div>

        <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 tabular-nums">
          {participants.length} live
        </span>
      </div>

      {activeTab === "people" ? (
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {participants.map((p) => (
            <div
              key={p.id}
              className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-2xl glass-pill"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="h-7 w-7 rounded-full grid place-items-center text-xs font-bold text-white shrink-0"
                  style={{ backgroundColor: p.color }}
                >
                  {p.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="text-xs font-semibold text-white truncate">
                  {p.name}
                  {p.id === selfId ? " (you)" : ""}
                </span>
              </div>
              {p.isHost && (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/25 shrink-0">
                  <Crown className="h-3 w-3" />
                  Host
                </span>
              )}
            </div>
          ))}
        </div>
      ) : (
        <>
          {/* ── Messages Feed ── */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-4 py-8">
                <p className="text-xs text-white/50">
                  No messages yet. Say hi or drop a reaction while watching!
                </p>
              </div>
            ) : (
              messages.map((m) =>
                m.type === "system" ? (
                  <div key={m.id} className="flex justify-center my-1">
                    <span className="text-[11px] text-white/60 glass-pill px-3 py-0.5 rounded-full text-center">
                      {m.text}
                    </span>
                  </div>
                ) : (
                  <div key={m.id} className="flex items-start gap-2.5 text-sm">
                    <div
                      className="h-6 w-6 rounded-full shrink-0 grid place-items-center text-[11px] font-bold text-white mt-0.5"
                      style={{ backgroundColor: m.senderColor }}
                    >
                      {m.senderName.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span className="text-xs font-semibold text-white/90 truncate">
                          {m.senderName}
                        </span>
                        <span className="text-[10px] text-white/35 shrink-0">
                          {new Date(m.createdAt).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                      <p className="text-[13px] text-white/85 break-words leading-snug mt-0.5">
                        {m.text}
                      </p>
                    </div>
                  </div>
                ),
              )
            )}
          </div>

          {/* ── Quick Emoji Reactions ── */}
          <div className="px-3 py-1.5 border-t border-white/10 flex items-center justify-between gap-1 bg-black/25 shrink-0">
            {QUICK_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => onSendReaction(emoji)}
                className="flex-1 h-8 rounded-xl hover:bg-white/10 active:scale-90 transition text-base grid place-items-center cursor-pointer"
                title={`React ${emoji}`}
              >
                {emoji}
              </button>
            ))}
          </div>

          {/* ── Chat Input ── */}
          <form
            onSubmit={handleSubmit}
            className="p-3 border-t border-white/10 flex items-center gap-2 bg-black/35 shrink-0"
          >
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Message the theater..."
              maxLength={500}
              className="flex-1 h-9 rounded-full bg-white/[0.08] border border-white/15 px-3.5 text-xs text-white placeholder:text-white/40 focus:outline-none focus:border-white/35"
            />
            <button
              type="submit"
              disabled={!draft.trim()}
              aria-label="Send message"
              className="h-9 w-9 rounded-full disabled:opacity-40 text-white grid place-items-center shrink-0 transition cursor-pointer"
              style={{ backgroundColor: palette.accent }}
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </>
      )}
    </aside>
  );
}
