import { useEffect, useRef } from "react";
import { FileText, Loader2, Paperclip, Send, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/utils/cn";
import type { ChatMode, DocumentItem } from "@/types";

interface ChatInputProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  isStreaming: boolean;
  mode: ChatMode;
  onModeChange: (mode: ChatMode) => void;
  selectedDocuments: DocumentItem[];
  availableDocuments: DocumentItem[];
  onToggleDocument: (docId: string) => void;
  onRemoveDocument: (docId: string) => void;
  onUploadClick: () => void;
  disabled?: boolean;
}

export function ChatInput({
  value,
  onChange,
  onSend,
  onStop,
  isStreaming,
  mode,
  onModeChange,
  selectedDocuments,
  onRemoveDocument,
  onUploadClick,
  disabled = false,
}: ChatInputProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [value]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!isStreaming && value.trim() && !disabled) {
        onSend();
      }
    }
  };

  return (
    <div className="px-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 sm:px-6 sm:pb-4">
      <div className="mx-auto max-w-4xl space-y-2">
        {selectedDocuments.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {selectedDocuments.map((doc) => (
              <div
                key={doc.id}
                className="glass-panel inline-flex max-w-full items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-foreground animate-fade-up"
              >
                <FileText className="h-3.5 w-3.5 shrink-0 text-primary" />
                <span className="max-w-[180px] truncate sm:max-w-[240px]">
                  {doc.originalFileName}
                </span>
                {doc.processingStatus === "completed" ? (
                  <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" title="Ready" />
                ) : doc.processingStatus === "failed" ? (
                  <span className="rounded-full bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 dark:bg-red-900/50 dark:text-red-300">
                    Failed
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-900/50 dark:text-amber-300">
                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                    {doc.processingProgress > 0 ? `${doc.processingProgress}%` : "Reading"}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onRemoveDocument(doc.id)}
                  className="ml-0.5 rounded-full p-0.5 text-muted-foreground hover:bg-primary/15 hover:text-foreground"
                  aria-label={`Remove ${doc.originalFileName}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="glass-input rounded-2xl p-2 sm:p-2.5">
          <div className="relative">
            {!value && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 flex min-h-[42px] items-center px-2.5 py-1.5"
              >
                <span className="intelligence-marquee inline-flex items-center gap-2 text-[13px] font-bold uppercase tracking-[0.14em] sm:text-[13.5px]">
                  <span className="intelligence-spark-dot h-2 w-2 shrink-0 rounded-full" />
                  <span className="intelligence-shimmer-text">
                    YOUR INTELLIGENCE IS HERE
                  </span>
                  <span className="intelligence-cursor" />
                </span>
              </div>
            )}
            <textarea
              ref={textareaRef}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={handleKeyDown}
              rows={1}
              disabled={disabled}
              aria-label="YOUR INTELLIGENCE IS HERE"
              placeholder=""
              className="relative z-10 max-h-[180px] min-h-[42px] w-full resize-none bg-transparent px-2.5 py-1.5 text-[14.5px] leading-relaxed text-foreground focus:outline-none"
            />
          </div>

          <div className="mt-1 flex items-center justify-between gap-1.5 px-0.5 sm:gap-2 sm:px-1">
            <div className="flex min-w-0 items-center gap-1 sm:gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onUploadClick}
                className="press-motion h-8 shrink-0 rounded-xl px-2 text-xs text-muted-foreground hover:bg-white/60 hover:text-foreground sm:px-2.5 dark:hover:bg-white/10"
                title="Upload PDF or DOCX"
              >
                <Paperclip className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Attach doc</span>
              </Button>

              <div className="inline-flex overflow-x-auto rounded-xl border border-white/40 bg-muted/55 p-0.5 text-[10.5px] backdrop-blur sm:text-[11px] dark:border-white/10">
                {(
                  [
                    { id: "auto", label: "Auto" },
                    { id: "document", label: "Docs" },
                    { id: "knowledge", label: "Knowledge" },
                    { id: "hybrid", label: "Hybrid" },
                    { id: "normal", label: "General" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onModeChange(item.id)}
                    className={cn(
                      "press-motion shrink-0 rounded-lg px-2 py-1 font-semibold transition-all sm:px-2.5",
                      mode === item.id
                        ? "bg-card text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              {isStreaming ? (
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  onClick={onStop}
                  className="press-motion h-8 rounded-full px-3 shadow-sm sm:px-3.5"
                >
                  <Square className="h-3 w-3 fill-current" />
                  Stop
                </Button>
              ) : (
                <button
                  type="button"
                  onClick={onSend}
                  disabled={!value.trim() || disabled}
                  className="glass-new-chat-btn inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45 sm:px-4"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Send</span>
                </button>
              )}
            </div>
          </div>
        </div>

        <p className="text-center text-[10.5px] text-muted-foreground/80">
          {mode === "auto"
            ? "Auto Multi-RAG: Routes intelligently across your documents, Knowledge Base, and general AI."
            : mode === "document"
            ? "Document Mode: Grounded strictly in your selected document evidence with page citations."
            : mode === "knowledge"
            ? "Knowledge Mode: Searches your persistent NeonDB Knowledge Base & linked documents."
            : mode === "hybrid"
            ? "Hybrid Mode: Combines uploaded documents and Knowledge Base entries in parallel."
            : "General AI Mode: Uses general model knowledge (not verified against your private files)."}
        </p>
      </div>
    </div>
  );
}
