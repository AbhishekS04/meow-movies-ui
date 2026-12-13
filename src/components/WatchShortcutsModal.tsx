import { Dialog, DialogPopup } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { Keyboard } from "lucide-react";

export function WatchShortcutsModal({
  open,
  onOpenChange,
  isTv = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isTv?: boolean;
}) {
  const shortcuts = [
    { key: "F", label: "Toggle player fullscreen" },
    { key: "M", label: "Toggle Ambient Cinema (Lights Off) mode" },
    { key: "N", label: isTv ? "Next episode" : "Next recommended movie" },
    { key: "P", label: isTv ? "Previous episode" : "Previous title" },
    { key: "L", label: "Add or remove from My List" },
    { key: "⌘K", label: "Open Spotlight search" },
    { key: "?", label: "Show or hide shortcuts" },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-md w-[92vw] rounded-3xl glass-liquid-strong border-white/15 p-6 text-white">
        <div className="flex items-center gap-2.5 mb-4 pr-8">
          <div className="h-8 w-8 rounded-xl glass-pill grid place-items-center text-primary">
            <Keyboard className="h-4 w-4" />
          </div>
          <div>
            <p className="ame-kicker">Player Controls</p>
            <h2 className="text-base font-bold ame-display text-white">Keyboard Shortcuts</h2>
          </div>
        </div>
        <div className="divide-y divide-white/[0.08]">
          {shortcuts.map((s) => (
            <div key={s.key} className="flex items-center justify-between py-2.5 text-sm">
              <span className="text-white/75">{s.label}</span>
              <Kbd className="bg-white/10 text-white border border-white/15 px-2 py-0.5 font-mono text-xs">
                {s.key}
              </Kbd>
            </div>
          ))}
        </div>
      </DialogPopup>
    </Dialog>
  );
}
