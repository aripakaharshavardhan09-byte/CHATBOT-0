import { useState } from "react";
import { Check, Copy, FileText, Pencil, RefreshCw, User, X } from "lucide-react";
import { cn } from "@/utils/cn";
import { BotMascot } from "@/components/brand/Logo";
import { InlineBotThinking } from "@/components/brand/BotLoader";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { Citation, MessageItem } from "@/types";

interface MessageBubbleProps {
  message: MessageItem;
  isStreaming?: boolean;
  isLastAssistant?: boolean;
  statusMessage?: string | null;
  onRegenerate?: (messageId: string) => void;
  onEditUserMessage?: (messageId: string, newContent: string) => void;
  onOpenCitation?: (citation: Citation) => void;
}

export function MessageBubble({
  message,
  isStreaming = false,
  isLastAssistant = false,
  statusMessage = null,
  onRegenerate,
  onEditUserMessage,
  onOpenCitation,
}: MessageBubbleProps) {
  const isUser = message.role === "user";
  const [copied, setCopied] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore
    }
  };

  const handleSaveEdit = () => {
    const trimmed = draft.trim();
    if (trimmed && onEditUserMessage) {
      onEditUserMessage(message.id, trimmed);
    }
    setIsEditing(false);
  };

  if (isUser) {
    return (
      <div className="group flex justify-end gap-2.5 animate-fade-up sm:gap-3">
        <div className="flex max-w-[88%] flex-col items-end sm:max-w-[75%]">
          {isEditing ? (
            <div className="glass-card w-full min-w-[260px] space-y-2 rounded-2xl p-3 sm:min-w-[400px]">
              <Textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                rows={3}
                autoFocus
                className="resize-none bg-background/60"
              />
              <div className="flex justify-end gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  className="press-motion"
                  onClick={() => {
                    setDraft(message.content);
                    setIsEditing(false);
                  }}
                >
                  <X className="h-3.5 w-3.5" />
                  Cancel
                </Button>
                <Button
                  size="sm"
                  className="press-motion"
                  onClick={handleSaveEdit}
                  disabled={!draft.trim()}
                >
                  Save & Send
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="whitespace-pre-wrap break-words rounded-2xl rounded-tr-sm border border-white/25 bg-gradient-to-br from-blue-700 via-blue-600 to-indigo-600 px-4 py-2.5 text-[15px] leading-relaxed text-white shadow-[0_6px_18px_rgba(37,99,235,0.28)]">
                {message.content}
              </div>
              <div className="mt-1 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                {message.isEdited && (
                  <span className="mr-1 text-[11px] text-muted-foreground">(edited)</span>
                )}
                <button
                  type="button"
                  onClick={handleCopy}
                  className="press-motion rounded-md p-1 text-muted-foreground hover:bg-white/60 hover:text-foreground dark:hover:bg-white/10"
                  title="Copy message"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
                {onEditUserMessage && !isStreaming && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraft(message.content);
                      setIsEditing(true);
                    }}
                    className="press-motion rounded-md p-1 text-muted-foreground hover:bg-white/60 hover:text-foreground dark:hover:bg-white/10"
                    title="Edit message"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </>
          )}
        </div>
        <div className="glass-panel flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-foreground">
          <User className="h-4 w-4" />
        </div>
      </div>
    );
  }

  // Open, borderless ChatGPT-style response layout — full readable width, zero cramped box!
  return (
    <div className="group flex items-start gap-3 animate-fade-up sm:gap-4">
      <div className="glass-panel mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl p-0.5">
        <BotMascot size={30} mode={isStreaming ? "thinking" : "idle"} />
      </div>
      <div className="min-w-0 flex-1 space-y-3">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="font-display text-[13px] font-bold text-foreground">CHATBOT +</span>
          {message.mode !== "normal" && (
            <span className="rounded-full border border-primary/20 bg-primary/10 px-2 py-0.5 text-[10.5px] font-semibold text-primary">
              {message.mode === "document" ? "Document RAG" : "Mixed Mode"}
            </span>
          )}
        </div>

        <div className="min-w-0 w-full">
          {message.content ? (
            <MarkdownRenderer content={message.content} />
          ) : isStreaming ? (
            <InlineBotThinking statusMessage={statusMessage} />
          ) : null}
        </div>

        {message.citations && message.citations.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-border/50">
            <div className="text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">
              Sources & Citations
            </div>
            <div className="flex flex-wrap gap-2">
              {message.citations.map((citation, idx) => {
                const pageLabel =
                  citation.pageStart != null
                    ? citation.pageEnd != null && citation.pageEnd !== citation.pageStart
                      ? `Pages ${citation.pageStart}-${citation.pageEnd}`
                      : `Page ${citation.pageStart}`
                    : "Page N/A";
                return (
                  <button
                    key={`${citation.documentId}-${citation.pageStart}-${idx}`}
                    type="button"
                    onClick={() => onOpenCitation?.(citation)}
                    className={cn(
                      "glass-card glass-card-interactive inline-flex max-w-full items-center gap-2 rounded-xl px-3 py-1.5 text-left text-xs"
                    )}
                    title={citation.snippet || "Open source page"}
                  >
                    <FileText className="h-3.5 w-3.5 shrink-0 text-primary" />
                    <span className="max-w-[200px] truncate font-medium text-foreground">
                      {citation.documentName}
                    </span>
                    <span className="shrink-0 rounded-md bg-primary/10 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-primary">
                      {pageLabel}
                    </span>
                    {citation.sectionHeading && (
                      <span className="hidden max-w-[160px] truncate text-muted-foreground md:inline">
                        · {citation.sectionHeading}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {!isStreaming && (
          <div className="flex items-center gap-1 pt-0.5">
            <button
              type="button"
              onClick={handleCopy}
              className="press-motion inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-muted-foreground hover:bg-white/60 hover:text-foreground dark:hover:bg-white/10"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy
                </>
              )}
            </button>
            {isLastAssistant && onRegenerate && (
              <button
                type="button"
                onClick={() => onRegenerate(message.id)}
                className="press-motion inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-muted-foreground hover:bg-white/60 hover:text-foreground dark:hover:bg-white/10"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Regenerate
              </button>
            )}
            {message.tokenUsage?.totalTokens > 0 && (
              <span className="ml-auto text-[11px] text-muted-foreground/75">
                {message.tokenUsage.totalTokens.toLocaleString()} tokens
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
