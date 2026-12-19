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
    <div className="border-t bg-background/95 px-3 py-3 backdrop-blur sm:px-6">
      <div className="mx-auto max-w-4xl space-y-2">
        {selectedDocuments.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {selectedDocuments.map((doc) => (
              <div
                key={doc.id}
                className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-primary/25 bg-accent px-2.5 py-1 text-xs font-medium text-accent-foreground"
              >
                <FileText className="h-3.5 w-3.5 shrink-0 text-primary" />
                <span className="truncate max-w-[200px]">{doc.originalFileName}</span>
                {doc.processingStatus === "completed" ? (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" title="Ready" />
                ) : doc.processingStatus === "failed" ? (
                  <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-medium text-red-700 dark:bg-red-900/50 dark:text-red-300">
                    Failed
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-900/50 dark:text-amber-300">
                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                    {doc.processingProgress > 0 ? `${doc.processingProgress}%` : "Reading"}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onRemoveDocument(doc.id)}
                  className="ml-0.5 rounded-full p-0.5 hover:bg-primary/15"
                  aria-label={`Remove ${doc.originalFileName}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="rounded-2xl border bg-card p-2 shadow-sm focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/15">
          <textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            disabled={disabled}
            placeholder={
              selectedDocuments.length > 0
                ? "Ask a question about your selected document(s)..."
                : "Ask CHATBOT + anything..."
            }
            className="max-h-[180px] min-h-[42px] w-full resize-none bg-transparent px-2.5 py-1.5 text-[14.5px] leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none"
          />

          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onUploadClick}
                className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground"
                title="Upload PDF or DOCX"
              >
                <Paperclip className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Attach doc</span>
              </Button>

              <div className="inline-flex rounded-lg border bg-muted/60 p-0.5 text-[11px]">
                {(
                  [
                    { id: "normal", label: "General" },
                    { id: "document", label: "Document" },
                    { id: "mixed", label: "Mixed" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onModeChange(item.id)}
                    className={cn(
                      "rounded-md px-2 py-1 font-medium transition-colors",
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

            <div className="flex items-center gap-2">
              {isStreaming ? (
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  onClick={onStop}
                  className="h-8 rounded-full px-3"
                >
                  <Square className="h-3 w-3 fill-current" />
                  Stop
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  onClick={onSend}
                  disabled={!value.trim() || disabled}
                  className="h-8 rounded-full px-3.5"
                >
                  <Send className="h-3.5 w-3.5" />
                  Send
                </Button>
              )}
            </div>
          </div>
        </div>

        <p className="text-center text-[11px] text-muted-foreground">
          {mode === "document"
            ? "Document Mode: Answers are grounded strictly in your selected document evidence with page citations."
            : mode === "mixed"
            ? "Mixed Mode: Responses clearly separate document facts from additional general knowledge."
            : "Press Enter to send, Shift + Enter for a new line. Verify important answers."}
        </p>
      </div>
    </div>
  );
}
