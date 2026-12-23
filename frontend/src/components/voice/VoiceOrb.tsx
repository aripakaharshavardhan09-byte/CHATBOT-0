import { AlertCircle, CheckCircle2, Loader2, Mic, MicOff, Pause, Search, Sparkles, Volume2 } from "lucide-react";
import { cn } from "@/utils/cn";
import type { VoiceState } from "@/types";

interface VoiceOrbProps {
  state: VoiceState;
  audioLevel?: number;
  className?: string;
}

const STATE_META: Record<
  VoiceState,
  { label: string; ringClass: string; coreClass: string; icon: typeof Mic }
> = {
  idle: {
    label: "Tap mic to start speaking",
    ringClass: "border-primary/25 bg-primary/5",
    coreClass: "from-blue-600/85 to-indigo-600/85",
    icon: Mic,
  },
  requesting_permission: {
    label: "Requesting microphone permission…",
    ringClass: "border-amber-400/40 bg-amber-500/10",
    coreClass: "from-amber-500 to-orange-500",
    icon: Loader2,
  },
  listening: {
    label: "Listening…",
    ringClass: "border-sky-400/60 bg-sky-500/10",
    coreClass: "from-sky-500 via-blue-600 to-indigo-600",
    icon: Mic,
  },
  recording: {
    label: "Listening — speak naturally",
    ringClass: "border-cyan-400/75 bg-cyan-500/15",
    coreClass: "from-cyan-400 via-blue-500 to-indigo-600",
    icon: Mic,
  },
  finalizing: {
    label: "Finalizing transcript…",
    ringClass: "border-indigo-400/55 bg-indigo-500/10",
    coreClass: "from-indigo-500 to-violet-600",
    icon: Loader2,
  },
  transcribing: {
    label: "Transcribing speech…",
    ringClass: "border-indigo-400/55 bg-indigo-500/10",
    coreClass: "from-indigo-500 to-violet-600",
    icon: Loader2,
  },
  reviewing_transcript: {
    label: "Review & confirm transcript",
    ringClass: "border-amber-400/55 bg-amber-500/10",
    coreClass: "from-amber-500 to-blue-600",
    icon: CheckCircle2,
  },
  processing: {
    label: "Processing your question…",
    ringClass: "border-blue-400/55 bg-blue-500/10",
    coreClass: "from-blue-500 to-indigo-600",
    icon: Sparkles,
  },
  searching_knowledge: {
    label: "Searching Documents & Knowledge…",
    ringClass: "border-emerald-400/55 bg-emerald-500/10",
    coreClass: "from-emerald-500 to-teal-600",
    icon: Search,
  },
  generating: {
    label: "Generating answer…",
    ringClass: "border-violet-400/55 bg-violet-500/10",
    coreClass: "from-violet-500 to-indigo-600",
    icon: Sparkles,
  },
  speaking: {
    label: "Speaking…",
    ringClass: "border-sky-400/70 bg-sky-500/15",
    coreClass: "from-sky-400 via-blue-600 to-purple-600",
    icon: Volume2,
  },
  interrupted: {
    label: "Interrupted",
    ringClass: "border-slate-400/50 bg-slate-500/10",
    coreClass: "from-slate-500 to-slate-700",
    icon: Pause,
  },
  completed: {
    label: "Ready for next question",
    ringClass: "border-emerald-400/45 bg-emerald-500/10",
    coreClass: "from-blue-600 to-emerald-600",
    icon: CheckCircle2,
  },
  error: {
    label: "Audio error — try again",
    ringClass: "border-red-400/60 bg-red-500/10",
    coreClass: "from-red-500 to-rose-600",
    icon: AlertCircle,
  },
};

export function VoiceOrb({ state, audioLevel = 0, className }: VoiceOrbProps) {
  const meta = STATE_META[state] || STATE_META.idle;
  const Icon = state === "interrupted" ? MicOff : meta.icon;
  const isListening = state === "listening" || state === "recording";
  const isSpeaking = state === "speaking";
  const isBusy =
    state === "requesting_permission" ||
    state === "finalizing" ||
    state === "transcribing" ||
    state === "processing" ||
    state === "searching_knowledge" ||
    state === "generating";

  const scale = isListening ? 1 + Math.min(0.28, audioLevel * 0.34) : isSpeaking ? 1.07 : 1;

  return (
    <div className={cn("flex flex-col items-center gap-4", className)}>
      <div className="relative flex h-44 w-44 items-center justify-center sm:h-52 sm:w-52">
        {/* Outer reactive ring */}
        <div
          style={{ transform: `scale(${scale * 1.08})` }}
          className={cn(
            "absolute inset-0 rounded-full border-2 transition-transform duration-150 ease-out",
            meta.ringClass,
            isSpeaking && "animate-pulse"
          )}
        />
        {/* Secondary soft wave ring */}
        <div
          style={{ transform: `scale(${isListening ? 1 + audioLevel * 0.45 : isSpeaking ? 1.16 : 0.94})` }}
          className={cn(
            "absolute inset-3 rounded-full border transition-transform duration-200 ease-out",
            meta.ringClass,
            (isListening || isSpeaking) ? "opacity-75" : "opacity-35"
          )}
        />
        {/* Center orb */}
        <div
          style={{ transform: `scale(${scale})` }}
          className={cn(
            "relative flex h-28 w-28 items-center justify-center rounded-full bg-gradient-to-br text-white shadow-[0_14px_40px_rgba(37,99,235,0.38)] transition-transform duration-150 ease-out sm:h-32 sm:w-32",
            meta.coreClass
          )}
        >
          {/* Soundwave bars when listening/speaking */}
          {isListening || isSpeaking ? (
            <div className="flex items-center gap-1.5" aria-hidden="true">
              {[0.55, 0.95, 1.3, 0.95, 0.55].map((mult, idx) => {
                const barH = isListening
                  ? Math.max(10, Math.round(12 + audioLevel * 38 * mult))
                  : Math.round(18 + (idx === 2 ? 22 : idx % 2 === 1 ? 14 : 8));
                return (
                  <span
                    key={idx}
                    style={{
                      height: `${barH}px`,
                      animationDelay: `${idx * 110}ms`,
                    }}
                    className={cn(
                      "w-1.5 rounded-full bg-white/95 transition-[height] duration-100",
                      isSpeaking && "animate-pulse"
                    )}
                  />
                );
              })}
            </div>
          ) : (
            <Icon
              className={cn(
                "h-10 w-10 text-white/95",
                isBusy && state !== "searching_knowledge" && state !== "processing" && state !== "generating" && "animate-spin",
                (state === "searching_knowledge" || state === "processing" || state === "generating") && "animate-pulse"
              )}
            />
          )}
        </div>
      </div>

      <span className="text-center text-sm font-semibold tracking-tight text-foreground/95">
        {meta.label}
      </span>
    </div>
  );
}
