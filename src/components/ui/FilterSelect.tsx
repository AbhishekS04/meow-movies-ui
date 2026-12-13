import { useMemo } from "react";
import {
  Select,
  SelectPopup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export interface FilterOption {
  value: string;
  label: string;
}

export const CATALOG_SORT_OPTIONS: FilterOption[] = [
  { value: "popularity.desc", label: "Most Popular" },
  { value: "vote_average.desc", label: "Highest Rated" },
  { value: "release_date.desc", label: "Newest First" },
  { value: "release_date.asc", label: "Oldest First" },
  { value: "revenue.desc", label: "Box Office" },
  { value: "vote_count.desc", label: "Most Voted" },
];

export const TV_SORT_OPTIONS: FilterOption[] = CATALOG_SORT_OPTIONS.filter(
  (opt) => opt.value !== "revenue.desc",
);

export const CATALOG_GENRE_OPTIONS: FilterOption[] = [
  { value: "", label: "All Genres" },
  { value: "action", label: "Action" },
  { value: "adventure", label: "Adventure" },
  { value: "animation", label: "Animation" },
  { value: "comedy", label: "Comedy" },
  { value: "crime", label: "Crime" },
  { value: "documentary", label: "Documentary" },
  { value: "drama", label: "Drama" },
  { value: "family", label: "Family" },
  { value: "fantasy", label: "Fantasy" },
  { value: "history", label: "History" },
  { value: "horror", label: "Horror" },
  { value: "mystery", label: "Mystery" },
  { value: "romance", label: "Romance" },
  { value: "science fiction", label: "Sci-Fi" },
  { value: "thriller", label: "Thriller" },
  { value: "war", label: "War" },
  { value: "western", label: "Western" },
];

export const CATALOG_PLATFORM_OPTIONS: FilterOption[] = [
  { value: "", label: "All Platforms" },
  { value: "netflix", label: "Netflix" },
  { value: "prime", label: "Prime Video" },
  { value: "disney", label: "Disney+" },
  { value: "jiohotstar", label: "JioHotstar" },
  { value: "apple", label: "Apple TV+" },
  { value: "max", label: "Max (HBO)" },
  { value: "hulu", label: "Hulu" },
  { value: "paramount", label: "Paramount+" },
  { value: "crunchyroll", label: "Crunchyroll" },
  { value: "sonyliv", label: "SonyLIV" },
  { value: "zee5", label: "ZEE5" },
];

export const CATALOG_INDUSTRY_OPTIONS: FilterOption[] = [
  { value: "", label: "All Industries" },
  { value: "hollywood", label: "Hollywood" },
  { value: "bollywood", label: "Bollywood (Hindi)" },
  { value: "tollywood", label: "Tollywood (Telugu)" },
  { value: "kollywood", label: "Kollywood (Tamil)" },
  { value: "mollywood", label: "Mollywood (Malayalam)" },
  { value: "sandalwood", label: "Sandalwood (Kannada)" },
  { value: "korean", label: "K-Drama / Korean" },
  { value: "anime", label: "Japanese / Anime" },
  { value: "spanish", label: "Spanish / Latino" },
  { value: "european", label: "European" },
];

export function buildYearOptions(count = 80): FilterOption[] {
  const currentYear = new Date().getFullYear();
  return [
    { value: "", label: "All Years" },
    ...Array.from({ length: count }, (_, i) => {
      const y = String(currentYear - i);
      return { value: y, label: y };
    }),
  ];
}

const ALL_SENTINEL = "__all__";

/**
 * Shared coss Base UI filter dropdown backed by a glass pill trigger.
 * Maps empty-string "all" option values cleanly to an internal sentinel.
 */
export function FilterSelect({
  value,
  onChange,
  options,
  ariaLabel,
  className = "min-w-[132px]",
}: {
  value: string;
  onChange: (value: string) => void;
  options: FilterOption[];
  ariaLabel: string;
  className?: string;
}) {
  const mappedItems = useMemo(
    () =>
      options.map((opt) => ({
        value: opt.value === "" ? ALL_SENTINEL : opt.value,
        label: opt.label,
      })),
    [options],
  );

  const normalizedValue = value === "" ? ALL_SENTINEL : value;

  return (
    <Select
      value={normalizedValue}
      onValueChange={(next) => onChange(!next || next === ALL_SENTINEL ? "" : next)}
      items={mappedItems}
    >
      <SelectTrigger
        size="sm"
        aria-label={ariaLabel}
        className={`w-auto shrink-0 h-8 sm:h-9 px-3.5 rounded-full glass-pill text-xs font-medium text-white hover:bg-white/[0.12] transition-colors cursor-pointer ${className}`}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectPopup className="min-w-[168px] rounded-2xl border border-white/15 bg-[#0e0f13]/95 text-white shadow-2xl backdrop-blur-2xl max-h-72">
        {mappedItems.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
