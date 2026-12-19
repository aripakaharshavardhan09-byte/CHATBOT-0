import { Search } from "lucide-react";
import { BotMascot } from "@/components/brand/Logo";
import { cn } from "@/utils/cn";

export function BotSplashLoader({ label = "Initializing CHATBOT +..." }: { label?: string }) {
  return (
    <div className="ambient-mesh flex h-screen w-full items-center justify-center overflow-hidden p-6">
      <div
        className="ambient-orb -left-24 -top-24 h-80 w-80 bg-blue-400/25 dark:bg-blue-600/20"
      />
      <div
        className="ambient-orb -bottom-24 -right-24 h-80 w-80 bg-indigo-400/25 dark:bg-indigo-600/20"
        style={{ animationDelay: "-6s" }}
      />
      <div className="glass-panel relative z-10 flex w-full max-w-xs flex-col items-center rounded-3xl px-8 py-9 text-center animate-fade-up">
        <div className="relative flex h-24 w-24 items-center justify-center">
          <div className="orbital-ring absolute inset-0 rounded-full border-2 border-dashed border-primary/40" />
          <div className="absolute inset-2 rounded-full bg-gradient-to-br from-blue-500/15 to-indigo-500/10 blur-sm" />
          <BotMascot size={72} mode="loading" />
        </div>
        <div className="mt-4 flex items-center gap-1.5 font-display text-lg font-extrabold tracking-tight text-foreground">
          CHATBOT
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-gradient-to-br from-blue-600 to-indigo-600 text-xs font-bold text-white shadow-sm">
            +
          </span>
        </div>
        <p className="mt-1.5 text-xs font-medium text-muted-foreground">{label}</p>
        <div className="shimmer-track mt-4 h-1.5 w-full rounded-full" />
      </div>
    </div>
  );
}

export function SearchMotionPill({
  label = "Searching...",
  className,
}: {
  label?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "glass-panel inline-flex items-center gap-2 rounded-full px-3 py-1 text-[11px] font-medium text-primary animate-fade-up",
        className
      )}
    >
      <span className="relative flex h-4 w-4 items-center justify-center">
        <span className="absolute inset-0 rounded-full border border-primary/40 bot-radar-ring" />
        <Search className="h-3 w-3" />
      </span>
      <span>{label}</span>
    </div>
  );
}

export function InlineBotThinking({ statusMessage }: { statusMessage?: string | null }) {
  return (
    <div className="flex flex-col gap-2 py-1">
      <div className="flex items-center gap-2.5">
        <BotMascot size={32} mode="thinking" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-foreground">
              {statusMessage || "Thinking..."}
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="typing-dot h-1.5 w-1.5 rounded-full bg-primary" />
              <span className="typing-dot h-1.5 w-1.5 rounded-full bg-primary" />
              <span className="typing-dot h-1.5 w-1.5 rounded-full bg-primary" />
            </span>
          </div>
          <div className="shimmer-track h-1.5 w-full max-w-[240px] rounded-full" />
        </div>
      </div>
    </div>
  );
}
