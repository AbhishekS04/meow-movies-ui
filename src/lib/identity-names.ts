/**
 * Curated cinema & nocturnal-brand persona generator.
 * Replaces generic numeric names ("Viewer 797") with memorable 2-word
 * handles and crisp 2-letter monogram initials (e.g. "Velvet Reel" -> "VR").
 */

export const CINEMA_ADJECTIVES = [
  "Velvet",
  "Midnight",
  "Silver",
  "Obsidian",
  "Crimson",
  "Neon",
  "Amber",
  "Lunar",
  "Cobalt",
  "Shadow",
  "Golden",
  "Phantom",
  "Prism",
  "Nocturne",
  "Indigo",
  "Scarlet",
  "Astral",
  "Satin",
] as const;

export const CINEMA_NOUNS = [
  // Sleek nocturnal cinema
  "Reel",
  "Frame",
  "Marquee",
  "Noir",
  "Matinee",
  "Cameo",
  "Director",
  "Auteur",
  "Critic",
  "Spotlight",
  "Premiere",
  "Projector",
  "Encore",
  "Overture",
  // Subtle Meow-cinema
  "Lynx",
  "Panther",
  "Puma",
  "Ocelot",
  "Caracal",
  "Serval",
] as const;

export const CLASSIC_CREW_NAMES = [
  "Booth Operator",
  "Front Row",
  "Late Screening",
  "Second Feature",
  "Night Projectionist",
  "Cinema Guest",
] as const;

const LEGACY_GENERIC_RE = /^(?:viewer\s*\d+|guest(?:\s*\d+)?|cinema\s*guest|user\s*\d+)$/i;

export function isLegacyGenericName(name: string | null | undefined): boolean {
  const trimmed = name?.trim() ?? "";
  return !trimmed || LEGACY_GENERIC_RE.test(trimmed);
}

export function generateCinemaName(exclude?: string): string {
  const cleanExclude = exclude?.trim().toLowerCase();
  for (let attempt = 0; attempt < 12; attempt++) {
    const useCrew = Math.random() < 0.08;
    const candidate = useCrew
      ? CLASSIC_CREW_NAMES[Math.floor(Math.random() * (CLASSIC_CREW_NAMES.length - 1))]
      : `${CINEMA_ADJECTIVES[Math.floor(Math.random() * CINEMA_ADJECTIVES.length)]} ${CINEMA_NOUNS[Math.floor(Math.random() * CINEMA_NOUNS.length)]}`;
    if (!cleanExclude || candidate.toLowerCase() !== cleanExclude) {
      return candidate;
    }
  }
  return "Velvet Reel";
}

export function formatCinemaHandle(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ".")
    .replace(/^\.+|\.+$/g, "");
  return `${slug || "velvet.reel"}@meow.tv`;
}
