import { useCallback, useEffect, useRef, useState } from "react";
import type { Participant, ServerEvent } from "./types";

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }],
};

interface UseWebRtcBroadcastOptions {
  selfId: string;
  broadcastingHostId: string | null;
  participants: Participant[];
  sendSignal: (payload: unknown) => boolean;
  subscribeSignal: (fn: (ev: ServerEvent) => void) => () => void;
}

export function useWebRtcBroadcast({
  selfId,
  broadcastingHostId,
  participants,
  sendSignal,
  subscribeSignal,
}: UseWebRtcBroadcastOptions) {
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);

  const localStreamRef = useRef<MediaStream | null>(null);
  const hostPeersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const guestPeerRef = useRef<RTCPeerConnection | null>(null);
  const pendingHostIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const pendingGuestIceRef = useRef<RTCIceCandidateInit[]>([]);

  localStreamRef.current = localStream;

  const stopBroadcast = useCallback(() => {
    const stream = localStreamRef.current;
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      setLocalStream(null);
    }
    for (const pc of hostPeersRef.current.values()) {
      pc.close();
    }
    hostPeersRef.current.clear();
    pendingHostIceRef.current.clear();
    sendSignal({ type: "rtc:broadcast-stop" });
  }, [sendSignal]);

  const createOfferForGuest = useCallback(
    async (guestId: string, stream: MediaStream) => {
      const existing = hostPeersRef.current.get(guestId);
      if (existing) existing.close();
      pendingHostIceRef.current.delete(guestId);

      const pc = new RTCPeerConnection(RTC_CONFIG);
      hostPeersRef.current.set(guestId, pc);

      try {
        stream.getTracks().forEach((track) => {
          pc.addTrack(track, stream);
        });

        pc.onicecandidate = (e) => {
          if (e.candidate) {
            sendSignal({
              type: "rtc:ice",
              targetId: guestId,
              candidate: e.candidate.toJSON(),
            });
          }
        };

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendSignal({
          type: "rtc:offer",
          targetId: guestId,
          sdp: offer,
        });
      } catch {
        pc.close();
        if (hostPeersRef.current.get(guestId) === pc) {
          hostPeersRef.current.delete(guestId);
        }
      }
    },
    [sendSignal],
  );

  const startBroadcast = useCallback(
    async (title?: string) => {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getDisplayMedia) {
        throw new Error("Screen broadcast is not supported on this browser.");
      }

      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 60, max: 60 } },
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        } as MediaTrackConstraints,
        preferCurrentTab: true,
        systemAudio: "include",
      } as DisplayMediaStreamOptions);

      // Stop cleanly if user clicks browser's "Stop sharing" banner
      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.onended = () => {
          stopBroadcast();
        };
      }

      setLocalStream(stream);
      sendSignal({ type: "rtc:broadcast-start", title: title || "Live Theater Broadcast" });

      for (const p of participants) {
        if (p.id !== selfId) {
          void createOfferForGuest(p.id, stream);
        }
      }
    },
    [createOfferForGuest, participants, selfId, sendSignal, stopBroadcast],
  );

  // Host: proactively send offers to new participants and close peers who left
  useEffect(() => {
    const activeIds = new Set(participants.map((p) => p.id));
    for (const [peerId, pc] of hostPeersRef.current.entries()) {
      if (!activeIds.has(peerId)) {
        pc.close();
        hostPeersRef.current.delete(peerId);
        pendingHostIceRef.current.delete(peerId);
      }
    }

    if (!localStreamRef.current) return;
    for (const p of participants) {
      if (p.id !== selfId && !hostPeersRef.current.has(p.id)) {
        void createOfferForGuest(p.id, localStreamRef.current);
      }
    }
  }, [participants, selfId, createOfferForGuest]);

  // Guest: request offer if joining while broadcast is active
  useEffect(() => {
    if (!broadcastingHostId || broadcastingHostId === selfId) {
      if (guestPeerRef.current) {
        guestPeerRef.current.close();
        guestPeerRef.current = null;
      }
      pendingGuestIceRef.current = [];
      setRemoteStream(null);
      return;
    }

    sendSignal({ type: "rtc:request-offer" });
  }, [broadcastingHostId, selfId, sendSignal]);

  // Handle incoming WebRTC signaling messages
  useEffect(() => {
    return subscribeSignal((ev) => {
      if (ev.type === "rtc:request-offer" && localStreamRef.current) {
        void createOfferForGuest(ev.fromId, localStreamRef.current);
        return;
      }

      if (ev.type === "rtc:offer") {
        if (broadcastingHostId && ev.fromId !== broadcastingHostId) return;
        void (async () => {
          if (guestPeerRef.current) guestPeerRef.current.close();
          pendingGuestIceRef.current = [];
          const pc = new RTCPeerConnection(RTC_CONFIG);
          guestPeerRef.current = pc;

          const incomingStream = new MediaStream();
          pc.ontrack = (trackEv) => {
            trackEv.streams[0]?.getTracks().forEach((t) => incomingStream.addTrack(t));
            if (incomingStream.getTracks().length === 0) {
              incomingStream.addTrack(trackEv.track);
            }
            setRemoteStream(new MediaStream(incomingStream.getTracks()));
          };

          pc.onicecandidate = (iceEv) => {
            if (iceEv.candidate) {
              sendSignal({
                type: "rtc:ice",
                targetId: ev.fromId,
                candidate: iceEv.candidate.toJSON(),
              });
            }
          };

          try {
            await pc.setRemoteDescription(new RTCSessionDescription(ev.sdp));
            for (const cand of pendingGuestIceRef.current) {
              await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
            }
            pendingGuestIceRef.current = [];
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            sendSignal({
              type: "rtc:answer",
              targetId: ev.fromId,
              sdp: answer,
            });
          } catch {
            pc.close();
            if (guestPeerRef.current === pc) guestPeerRef.current = null;
          }
        })();
        return;
      }

      if (ev.type === "rtc:answer") {
        const pc = hostPeersRef.current.get(ev.fromId);
        if (pc) {
          void pc
            .setRemoteDescription(new RTCSessionDescription(ev.sdp))
            .then(async () => {
              const queued = pendingHostIceRef.current.get(ev.fromId) ?? [];
              pendingHostIceRef.current.delete(ev.fromId);
              for (const cand of queued) {
                await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
              }
            })
            .catch(() => {});
        }
        return;
      }

      if (ev.type === "rtc:ice") {
        const hostPc = hostPeersRef.current.get(ev.fromId);
        if (hostPc) {
          if (hostPc.remoteDescription) {
            void hostPc.addIceCandidate(new RTCIceCandidate(ev.candidate)).catch(() => {});
          } else {
            const q = pendingHostIceRef.current.get(ev.fromId) ?? [];
            if (q.length < 50) {
              q.push(ev.candidate);
              pendingHostIceRef.current.set(ev.fromId, q);
            }
          }
        } else if (
          guestPeerRef.current &&
          (!broadcastingHostId || ev.fromId === broadcastingHostId)
        ) {
          if (guestPeerRef.current.remoteDescription) {
            void guestPeerRef.current
              .addIceCandidate(new RTCIceCandidate(ev.candidate))
              .catch(() => {});
          } else if (pendingGuestIceRef.current.length < 50) {
            pendingGuestIceRef.current.push(ev.candidate);
          }
        }
      }
    });
  }, [broadcastingHostId, createOfferForGuest, sendSignal, subscribeSignal]);

  // Cleanup on unmount
  useEffect(() => {
    const hostPeers = hostPeersRef.current;
    const pendingHostIce = pendingHostIceRef.current;
    return () => {
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      for (const pc of hostPeers.values()) pc.close();
      hostPeers.clear();
      pendingHostIce.clear();
      guestPeerRef.current?.close();
    };
  }, []);

  return {
    localStream,
    remoteStream,
    isBroadcasting: Boolean(localStream),
    startBroadcast,
    stopBroadcast,
  };
}
