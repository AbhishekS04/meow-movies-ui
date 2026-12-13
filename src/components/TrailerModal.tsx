import { Dialog, DialogPopup } from "@/components/ui/dialog";
import { Film } from "lucide-react";

export function TrailerModal({
  open,
  onOpenChange,
  title,
  trailerKey,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  trailerKey: string | null;
}) {
  const safeKey = trailerKey && /^[A-Za-z0-9_-]{6,32}$/.test(trailerKey) ? trailerKey : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-4xl w-[94vw] rounded-3xl glass-liquid-strong border-white/15 bg-[#07080b]/95 p-0 text-white overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/10 pr-12">
          <div className="flex items-center gap-2 min-w-0">
            <Film className="h-4 w-4 text-primary shrink-0" />
            <p className="text-sm font-semibold text-white truncate">{title} — Official Trailer</p>
          </div>
        </div>
        <div className="relative aspect-video w-full bg-black">
          {open && safeKey ? (
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${safeKey}?autoplay=1&rel=0&modestbranding=1&playsinline=1`}
              title={`${title} Trailer`}
              allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
              allowFullScreen
              className="absolute inset-0 h-full w-full border-0"
            />
          ) : (
            <div className="absolute inset-0 grid place-items-center text-sm text-white/60">
              No official trailer is currently available for this title.
            </div>
          )}
        </div>
      </DialogPopup>
    </Dialog>
  );
}
