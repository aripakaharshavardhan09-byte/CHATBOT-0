import { cn } from "@/utils/cn";

export function Logo({
  size = "md",
  showTagline = false,
  className,
}: {
  size?: "sm" | "md" | "lg";
  showTagline?: boolean;
  className?: string;
}) {
  const boxSize = size === "sm" ? "h-7 w-7 rounded-lg" : size === "lg" ? "h-11 w-11 rounded-xl" : "h-8 w-8 rounded-lg";
  const textSize = size === "sm" ? "text-sm" : size === "lg" ? "text-2xl" : "text-base";

  return (
    <div className={cn("flex items-center gap-2.5 select-none", className)}>
      <div
        className={cn(
          "relative flex shrink-0 items-center justify-center bg-gradient-to-br from-blue-900 via-blue-700 to-indigo-600 text-white shadow-sm",
          boxSize
        )}
      >
        <svg
          viewBox="0 0 24 24"
          className={size === "sm" ? "h-4 w-4" : size === "lg" ? "h-6 w-6" : "h-4.5 w-4.5"}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
          <path d="M12 8.5v7M8.5 12h7" />
        </svg>
      </div>
      <div className="min-w-0 leading-tight">
        <div className={cn("font-bold tracking-tight text-foreground", textSize)}>
          CHATBOT <span className="text-primary">+</span>
        </div>
        {showTagline && (
          <p className="text-xs text-muted-foreground">
            Your Documents. Your AI. Your Answers.
          </p>
        )}
      </div>
    </div>
  );
}
