export type PartyMediaKind = "movie" | "tv" | "youtube" | "direct" | "broadcast";

export interface PartyMedia {
  kind: PartyMediaKind;
  id?: string;
  season?: number;
  episode?: number;
  url?: string;
  title: string;
  poster?: string;
  backdrop?: string;
  serverName?: string;
}

export interface PlaybackState {
  isPlaying: boolean;
  basePositionSec: number;
  updatedAtMs: number;
  playbackRate: number;
}

export interface Participant {
  id: string;
  name: string;
  color: string;
  isHost: boolean;
  joinedAt: number;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderColor: string;
  text: string;
  type: "chat" | "system";
  createdAt: number;
}

export interface ReactionBurst {
  id: string;
  emoji: string;
  senderName: string;
  xPercent: number;
}

export type ConnectionStatus = "connecting" | "connected" | "reconnecting" | "offline" | "error";

export type ServerEvent =
  | {
      type: "room:snapshot";
      serverNow: number;
      selfId: string;
      selfToken?: string;
      roomCode: string;
      hostId: string | null;
      broadcastingHostId?: string | null;
      allowGuestControl: boolean;
      media: PartyMedia | null;
      playback: PlaybackState;
      participants: Participant[];
      messages: ChatMessage[];
    }
  | {
      type: "pong";
      t0: number;
      serverNow: number;
    }
  | {
      type: "playback:sync";
      serverNow: number;
      playback: PlaybackState;
      actorId: string;
      actorName: string;
    }
  | {
      type: "media:sync";
      serverNow: number;
      media: PartyMedia;
      playback: PlaybackState;
    }
  | {
      type: "settings:sync";
      allowGuestControl: boolean;
    }
  | {
      type: "participants:update";
      hostId: string | null;
      participants: Participant[];
    }
  | {
      type: "chat:new";
      message: ChatMessage;
    }
  | {
      type: "reaction:new";
      id: string;
      emoji: string;
      senderName: string;
    }
  | {
      type: "error";
      message: string;
    }
  | {
      type: "rtc:broadcast-state";
      broadcastingHostId: string | null;
    }
  | {
      type: "rtc:request-offer";
      fromId: string;
    }
  | {
      type: "rtc:offer";
      fromId: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: "rtc:answer";
      fromId: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: "rtc:ice";
      fromId: string;
      candidate: RTCIceCandidateInit;
    };
