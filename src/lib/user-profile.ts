import { useEffect, useState } from "react";
import { getStoredPartyProfile, savePartyProfile } from "@/lib/watch-party/useWatchParty";
import { formatCinemaHandle, generateCinemaName, isLegacyGenericName } from "@/lib/identity-names";

const STORAGE_KEY = "meowmovies:profile:v1";

export const PROFILE_ACCENT_SWATCHES = [
  { label: "Cinema Silver", hex: "#e4e4e7" },
  { label: "Violet Pulse", hex: "#8b5cf6" },
  { label: "Crimson Reel", hex: "#f43f5e" },
  { label: "Cyber Cyan", hex: "#06b6d4" },
  { label: "Emerald", hex: "#10b981" },
  { label: "Amber Gold", hex: "#f59e0b" },
] as const;

export const PROFILE_AVATAR_EMOJIS = ["", "🐱", "🎬", "🍿", "🌙", "✨", "🦊", "🎧"] as const;

export interface UserProfile {
  id: string;
  name: string;
  handle: string;
  badge: string;
  avatarEmoji: string;
  accentColor: string;
}

function defaultProfile(): UserProfile {
  if (typeof window === "undefined") {
    return {
      id: "ssr_user",
      name: "Velvet Reel",
      handle: "velvet.reel@meow.tv",
      badge: "STUDIO MEMBER",
      avatarEmoji: "",
      accentColor: "#8b5cf6",
    };
  }
  const party = getStoredPartyProfile();
  const safeName = isLegacyGenericName(party.name) ? generateCinemaName() : party.name;
  return {
    id: party.id,
    name: safeName,
    handle: formatCinemaHandle(safeName),
    badge: "STUDIO MEMBER",
    avatarEmoji: "",
    accentColor: party.color || "#8b5cf6",
  };
}

export function getUserProfile(): UserProfile {
  if (typeof window === "undefined") return defaultProfile();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserProfile>;
      const rawName = parsed.name?.trim();
      const wasLegacy = isLegacyGenericName(rawName);
      const rawHandle = parsed.handle?.trim();
      const isLegacyHandle =
        !rawHandle || /^(?:viewer\.\d+|guest(?:\.\d+)?)@meow\.tv$/i.test(rawHandle);
      if (
        parsed.id &&
        rawName &&
        !wasLegacy &&
        rawHandle &&
        !isLegacyHandle &&
        parsed.badge &&
        parsed.accentColor
      ) {
        return {
          id: parsed.id,
          name: rawName,
          handle: rawHandle,
          badge: parsed.badge.trim() || "STUDIO MEMBER",
          avatarEmoji: typeof parsed.avatarEmoji === "string" ? parsed.avatarEmoji : "",
          accentColor: parsed.accentColor,
        };
      }
      const fallback = defaultProfile();
      const nextName = wasLegacy ? fallback.name : rawName!;
      const nextHandle = wasLegacy || isLegacyHandle ? formatCinemaHandle(nextName) : rawHandle!;
      const profile: UserProfile = {
        id: parsed.id || fallback.id,
        name: nextName,
        handle: nextHandle,
        badge: parsed.badge?.trim() || fallback.badge,
        avatarEmoji: typeof parsed.avatarEmoji === "string" ? parsed.avatarEmoji : "",
        accentColor: parsed.accentColor || fallback.accentColor,
      };
      if (wasLegacy || isLegacyHandle) {
        saveUserProfile(profile);
      }
      return profile;
    }
  } catch {
    // ignore storage errors
  }
  const initial = defaultProfile();
  saveUserProfile(initial);
  return initial;
}

export function saveUserProfile(patch: Partial<UserProfile>): UserProfile {
  const current =
    typeof window === "undefined"
      ? defaultProfile()
      : (() => {
          try {
            const raw = window.localStorage.getItem(STORAGE_KEY);
            return raw
              ? { ...defaultProfile(), ...(JSON.parse(raw) as Partial<UserProfile>) }
              : defaultProfile();
          } catch {
            return defaultProfile();
          }
        })();

  const nextName =
    (patch.name !== undefined ? patch.name : current.name).trim() || generateCinemaName();
  const next: UserProfile = {
    ...current,
    ...patch,
    name: nextName,
    handle:
      (patch.handle !== undefined ? patch.handle : current.handle).trim() ||
      formatCinemaHandle(nextName),
    badge: (patch.badge !== undefined ? patch.badge : current.badge).trim() || "STUDIO MEMBER",
  };

  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      // Keep Watch Party profile in sync automatically
      savePartyProfile({
        id: next.id,
        name: next.name,
        color: next.accentColor,
      });
      window.dispatchEvent(new CustomEvent("meow:profile"));
    } catch {
      // ignore quota
    }
  }
  return next;
}

export function rerollUserProfile(): UserProfile {
  const current = getUserProfile();
  const nextName = generateCinemaName(current.name);
  return saveUserProfile({
    name: nextName,
    handle: formatCinemaHandle(nextName),
  });
}

export function getProfileInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "MM";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function useUserProfile(): UserProfile {
  const [profile, setProfile] = useState<UserProfile>(() => defaultProfile());

  useEffect(() => {
    if (typeof window === "undefined") return;
    setProfile(getUserProfile());
    const sync = () => setProfile(getUserProfile());
    window.addEventListener("meow:profile", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("meow:profile", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  return profile;
}
