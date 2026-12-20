import { useId } from "react";
import { cn } from "@/utils/cn";

export type BotMotionMode = "idle" | "loading" | "thinking";

interface BotMascotProps {
  size?: number;
  mode?: BotMotionMode;
  className?: string;
}

/**
 * 3D-shaded animated robot mascot faithfully styled after the CHATBOT + brand icon:
 * rounded charcoal helmet shell, glossy visor face, blinking friendly eyes, small smile,
 * side headset earcups + side antennae, and glowing top antenna orb.
 */
export function BotMascot({ size = 40, mode = "idle", className }: BotMascotProps) {
  const uid = useId().replace(/:/g, "");
  const shellGradId = `shell-${uid}`;
  const visorGradId = `visor-${uid}`;
  const rimGradId = `rim-${uid}`;
  const orbGradId = `orb-${uid}`;
  const scanClipId = `clip-${uid}`;
  const cupGradId = `cup-${uid}`;

  const motionClass =
    mode === "loading"
      ? "bot-loading-3d"
      : mode === "thinking"
      ? "bot-thinking-3d"
      : "bot-float-3d";

  return (
    <div
      className={cn(
        "bot-stage-3d relative inline-flex shrink-0 flex-col items-center justify-center select-none",
        className
      )}
      style={{ width: size, height: size }}
    >
      <svg
        viewBox="0 0 100 96"
        className={cn("h-full w-full overflow-visible drop-shadow-[0_6px_12px_rgba(15,23,42,0.22)]", motionClass)}
        aria-hidden="true"
      >
        <defs>
          {/* 3D dark metallic helmet gradient */}
          <radialGradient id={shellGradId} cx="35%" cy="28%" r="72%">
            <stop offset="0%" stopColor="#334155" />
            <stop offset="48%" stopColor="#111827" />
            <stop offset="100%" stopColor="#020617" />
          </radialGradient>

          {/* Subtle glass specular rim on helmet */}
          <linearGradient id={rimGradId} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="rgba(255,255,255,0.48)" />
            <stop offset="55%" stopColor="rgba(148,163,184,0.12)" />
            <stop offset="100%" stopColor="rgba(59,130,246,0.32)" />
          </linearGradient>

          {/* Glossy curved visor face plate */}
          <linearGradient id={visorGradId} x1="20%" y1="0%" x2="80%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="60%" stopColor="#f1f5f9" />
            <stop offset="100%" stopColor="#dbeafe" />
          </linearGradient>

          {/* Side headset earcup gradient */}
          <linearGradient id={cupGradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#334155" />
            <stop offset="100%" stopColor="#090f1d" />
          </linearGradient>

          {/* Top glowing antenna orb */}
          <radialGradient id={orbGradId} cx="35%" cy="32%" r="70%">
            <stop offset="0%" stopColor={mode === "idle" ? "#60a5fa" : "#7dd3fc"} />
            <stop offset="55%" stopColor={mode === "idle" ? "#1e3a8a" : "#2563eb"} />
            <stop offset="100%" stopColor="#020617" />
          </radialGradient>

          <clipPath id={scanClipId}>
            <rect x="23" y="34" width="54" height="40" rx="20" />
          </clipPath>
        </defs>

        {/* Grounded 3D floating shadow */}
        {size >= 34 && (
          <ellipse
            cx="50"
            cy="90"
            rx="22"
            ry="4"
            fill="rgba(30, 58, 138, 0.25)"
            className="bot-shadow-sync"
          />
        )}

        {/* Side outer glass ears */}
        <path d="M16 44 C10 47, 10 61, 16 64 Z" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1" />
        <path d="M84 44 C90 47, 90 61, 84 64 Z" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1" />

        {/* Left & Right Headset side antennae */}
        <rect x="14.5" y="29" width="3.8" height="17" rx="1.9" fill={`url(#${cupGradId})`} />
        <rect x="81.7" y="29" width="3.8" height="17" rx="1.9" fill={`url(#${cupGradId})`} />

        {/* Top antenna base & stem */}
        <path d="M40 24 Q50 18 60 24 Z" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1" />
        <rect x="48.2" y="10" width="3.6" height="13" rx="1.8" fill="#0f172a" />

        {/* Radar pulse ring during loading/thinking */}
        {(mode === "loading" || mode === "thinking") && (
          <circle
            cx="50"
            cy="9"
            r="5"
            fill="none"
            stroke="#38bdf8"
            strokeWidth="2"
            className="bot-radar-ring"
          />
        )}

        {/* Top glowing antenna orb */}
        <circle
          cx="50"
          cy="9"
          r="5"
          fill={`url(#${orbGradId})`}
          className={mode !== "idle" ? "bot-orb-pulse" : undefined}
        />
        <circle cx="48.4" cy="7.4" r="1.4" fill="rgba(255,255,255,0.75)" />

        {/* Main 3D rounded helmet shell */}
        <rect
          x="16"
          y="23"
          width="68"
          height="58"
          rx="27"
          fill={`url(#${shellGradId})`}
          stroke={`url(#${rimGradId})`}
          strokeWidth="1.5"
        />

        {/* Helmet top glossy reflection */}
        <path
          d="M27 32 C34 26, 66 26, 73 32 C65 29, 35 29, 27 32 Z"
          fill="rgba(255,255,255,0.22)"
        />

        {/* Left & Right dark headset earcups */}
        <rect x="13" y="40" width="8.5" height="27" rx="4.2" fill={`url(#${cupGradId})`} />
        <rect x="78.5" y="40" width="8.5" height="27" rx="4.2" fill={`url(#${cupGradId})`} />

        {/* Inner visor bezel */}
        <rect
          x="21.5"
          y="32.5"
          width="57"
          height="43"
          rx="21.5"
          fill="#0f172a"
          opacity="0.65"
        />

        {/* Glossy white curved face visor */}
        <rect
          x="23"
          y="34"
          width="54"
          height="40"
          rx="20"
          fill={`url(#${visorGradId})`}
          stroke="rgba(255,255,255,0.9)"
          strokeWidth="1"
        />

        {/* Visor glass diagonal highlight */}
        <path
          d="M32 37 C40 35, 55 35, 62 37 C54 41, 41 44, 28 45 C29 41, 30 39, 32 37 Z"
          fill="rgba(255,255,255,0.75)"
        />

        {/* Animated visor scan sweep when loading/searching */}
        {(mode === "loading" || mode === "thinking") && (
          <g clipPath={`url(#${scanClipId})`}>
            <rect
              x="36"
              y="34"
              width="18"
              height="40"
              fill="rgba(56, 189, 248, 0.28)"
              transform="skewX(-18)"
              className="bot-visor-scan"
            />
          </g>
        )}

        {/* Friendly blinking 3D eyes */}
        <g className="bot-eye-blink">
          <circle cx="38.5" cy="54" r="6.8" fill="#0f172a" />
          <circle cx="36.2" cy="51.6" r="2" fill="rgba(255,255,255,0.92)" />
          <circle cx="40.6" cy="56.2" r="0.9" fill="rgba(147,197,253,0.75)" />
        </g>

        <g className="bot-eye-blink">
          <circle cx="61.5" cy="54" r="6.8" fill="#0f172a" />
          <circle cx="59.2" cy="51.6" r="2" fill="rgba(255,255,255,0.92)" />
          <circle cx="63.6" cy="56.2" r="0.9" fill="rgba(147,197,253,0.75)" />
        </g>

        {/* Cute curved smile */}
        <path
          d="M46.5 62.2 Q50 66.2 53.5 62.2"
          fill="none"
          stroke="#0f172a"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}

/**
 * Unified 3D glossy glass bubble "+" badge with a pixel-centered geometric SVG cross.
 * Used everywhere "CHATBOT +" appears so branding stays identical across the app.
 */
export function PlusBubble({
  size = "md",
  className,
}: {
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  className?: string;
}) {
  const boxClass =
    size === "xs"
      ? "h-[16px] w-[16px]"
      : size === "sm"
      ? "h-[18px] w-[18px]"
      : size === "lg"
      ? "h-8 w-8"
      : size === "xl"
      ? "h-9 w-9 sm:h-10 sm:w-10"
      : "h-[22px] w-[22px]";
  const iconClass =
    size === "xs"
      ? "h-[9.5px] w-[9.5px]"
      : size === "sm"
      ? "h-[11px] w-[11px]"
      : size === "lg"
      ? "h-[18px] w-[18px]"
      : size === "xl"
      ? "h-[20px] w-[20px] sm:h-[22px] sm:w-[22px]"
      : "h-[13px] w-[13px]";

  return (
    <span
      className={cn(
        "chatbot-plus-bubble relative inline-flex shrink-0 items-center justify-center rounded-full text-white align-middle",
        boxClass,
        className
      )}
      aria-label="plus"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        className={cn("relative z-10 block drop-shadow-[0_1px_1px_rgba(15,23,42,0.35)]", iconClass)}
        aria-hidden="true"
      >
        <line
          x1="12"
          y1="5.5"
          x2="12"
          y2="18.5"
          stroke="currentColor"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        <line
          x1="5.5"
          y1="12"
          x2="18.5"
          y2="12"
          stroke="currentColor"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

/**
 * Unified "CHATBOT" + glossy bubble wordmark.
 */
export function BrandWordmark({
  size = "md",
  className,
}: {
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  className?: string;
}) {
  const textClass =
    size === "xs"
      ? "text-[13px] gap-1"
      : size === "sm"
      ? "text-[14.5px] gap-1.5"
      : size === "lg"
      ? "text-[28px] gap-2"
      : size === "xl"
      ? "text-3xl sm:text-4xl gap-2"
      : "text-[17px] gap-1.5";

  return (
    <span
      className={cn(
        "inline-flex items-center font-display font-extrabold tracking-tight text-foreground leading-none select-none",
        textClass,
        className
      )}
    >
      <span>CHATBOT</span>
      <PlusBubble size={size} />
    </span>
  );
}

export function BrandCredit({
  compact = false,
  className,
}: {
  compact?: boolean;
  className?: string;
}) {
  return (
    <p
      className={cn(
        "text-center font-display font-bold uppercase tracking-[0.14em] text-muted-foreground/85 select-none",
        compact ? "text-[9.5px] py-1.5" : "text-[10.5px] sm:text-[11px]",
        className
      )}
    >
      DESIGN &amp; DEVELOPED BY{" "}
      <span className="bg-gradient-to-r from-blue-500 via-sky-400 to-indigo-400 bg-clip-text text-transparent">
        HARSHA
      </span>{" "}
      <span aria-hidden="true">🚀</span>
    </p>
  );
}

export function Logo({
  size = "md",
  showTagline = false,
  mode = "idle",
  className,
}: {
  size?: "sm" | "md" | "lg";
  showTagline?: boolean;
  mode?: BotMotionMode;
  className?: string;
}) {
  const mascotPx = size === "sm" ? 30 : size === "lg" ? 64 : 40;

  return (
    <div
      className={cn(
        "inline-flex items-center select-none",
        size === "lg" ? "gap-3.5" : "gap-2.5",
        className
      )}
    >
      <div
        className={cn(
          "relative flex shrink-0 items-center justify-center rounded-2xl border border-white/60 bg-gradient-to-br from-white/90 via-blue-50/75 to-indigo-100/75 shadow-[0_6px_18px_rgba(30,58,138,0.12),inset_0_1px_0_rgba(255,255,255,0.9)] dark:border-white/15 dark:from-slate-800/90 dark:via-slate-900/85 dark:to-blue-950/75",
          size === "sm" ? "p-1" : size === "lg" ? "p-2.5 rounded-3xl" : "p-1.5"
        )}
      >
        <BotMascot size={mascotPx} mode={mode} />
      </div>
      <div className="min-w-0 leading-none">
        <BrandWordmark size={size} />
        {showTagline && (
          <p className="mt-1.5 text-xs font-medium tracking-wide text-muted-foreground">
            Your Documents. Your AI. Your Answers.
          </p>
        )}
      </div>
    </div>
  );
}
