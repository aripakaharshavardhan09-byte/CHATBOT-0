import { useRef } from "react";
import { cn } from "@/utils/cn";

interface OtpInputProps {
  value: string;
  onChange: (value: string) => void;
  length?: number;
  disabled?: boolean;
  className?: string;
}

export function OtpInput({
  value,
  onChange,
  length = 6,
  disabled = false,
  className,
}: OtpInputProps) {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length }, (_, idx) => value[idx] || "");

  const updateAt = (index: number, char: string) => {
    const clean = char.replace(/\D/g, "");
    const next = [...digits];
    if (!clean) {
      next[index] = "";
      onChange(next.join(""));
      return;
    }

    // Handle multi-digit paste
    if (clean.length > 1) {
      for (let i = 0; i < clean.length && index + i < length; i += 1) {
        next[index + i] = clean[i];
      }
      onChange(next.join(""));
      const targetIdx = Math.min(length - 1, index + clean.length);
      inputRefs.current[targetIdx]?.focus();
      return;
    }

    next[index] = clean;
    onChange(next.join(""));
    if (index < length - 1) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace") {
      if (digits[index]) {
        updateAt(index, "");
      } else if (index > 0) {
        inputRefs.current[index - 1]?.focus();
        updateAt(index - 1, "");
      }
      e.preventDefault();
    } else if (e.key === "ArrowLeft" && index > 0) {
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === "ArrowRight" && index < length - 1) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handlePaste = (index: number, e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData("text").replace(/\D/g, "");
    if (!pasted) return;
    const next = Array.from({ length }, () => "");
    for (let i = 0; i < pasted.length && i < length; i += 1) {
      next[i] = pasted[i];
    }
    onChange(next.join(""));
    const targetIdx = Math.min(length - 1, pasted.length);
    inputRefs.current[targetIdx]?.focus();
    void index;
  };

  return (
    <div className={cn("flex items-center justify-center gap-2 sm:gap-2.5", className)}>
      {digits.map((digit, idx) => (
        <input
          key={idx}
          ref={(el) => {
            inputRefs.current[idx] = el;
          }}
          type="text"
          inputMode="numeric"
          autoComplete={idx === 0 ? "one-time-code" : "off"}
          maxLength={1}
          disabled={disabled}
          value={digit}
          aria-label={`Digit ${idx + 1}`}
          onChange={(e) => updateAt(idx, e.target.value)}
          onKeyDown={(e) => handleKeyDown(idx, e)}
          onPaste={(e) => handlePaste(idx, e)}
          onFocus={(e) => e.target.select()}
          className={cn(
            "h-12 w-10 rounded-xl border border-input bg-card text-center font-mono text-lg font-bold text-foreground shadow-sm transition-all",
            "focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20",
            "disabled:cursor-not-allowed disabled:opacity-50 sm:h-13 sm:w-12"
          )}
        />
      ))}
    </div>
  );
}
