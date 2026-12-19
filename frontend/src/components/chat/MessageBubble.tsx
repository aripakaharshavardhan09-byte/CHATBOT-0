import { useState } from "react";
import {
  Check,
  Copy,
  FileText,
  Pencil,
  RefreshCw,
  Sparkles,
  User,
  X,
} from "lucide-react";
import { cn } from "@/utils/cn";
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
      <div className="group flex justify-end gap-3">
        <div className="flex max-w-[85%] flex-col items-end sm:max-w-[75%]">
          {isEditing ? (
            <div className="w-full min-w-[260px] space-y-2 rounded-2xl border bg-card p-3 shadow-sm sm:min-w-[400px]">
              <Textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                rows={3}
                autoFocus
                className="resize-none"
              />
              <div className="flex justify-end gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setDraft(message.content);
                    setIsEditing(false);
                  }}
                >
                  <X className="h-3.5 w-3.5" />
                  Cancel
                </Button>
                <Button size="sm" onClick={handleSaveEdit} disabled={!draft.trim()}>
                  Save & Send
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="whitespace-pre-wrap break-words rounded-2xl rounded-tr-sm bg-primary px-4 py-2.5 text-[14.5px] leading-relaxed text-primary-foreground shadow-sm">
                {message.content}
              </div>
              <div className="mt-1 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                {message.isEdited && (
                  <span className="mr-1 text-[11px] text-muted-foreground">(edited)</span>
                )}
                <button
                  type="button"
                  onClick={handleCopy}
                  className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                  title="Copy message"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
                {onEditUserMessage && !isStreaming && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraft(message.content);
                      setIsEditing(true);
                    }}
                    className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                    title="Edit message"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </>
          )}
        </div>
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
          <User className="h-4 w-4" />
        </div>
      </div>
    );
  }

  return (
    <div className="group flex items-start gap-3">
      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-900 to-indigo-600 text-white shadow-sm">
        <Sparkles className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1 space-y-2.5">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">CHATBOT +</span>
          {message.mode !== "normal" && (
            <span className="rounded-full bg-accent px-2 py-0.5 text-[11px] font-medium text-accent-foreground">
              {message.mode === "document" ? "Document RAG" : "Mixed Mode"}
            </span>
          )}
        </div>

        <div className="rounded-2xl rounded-tl-sm border bg-card px-4 py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          {message.content ? (
            <MarkdownRenderer content={message.content} />
          ) : isStreaming ? (
            <div className="flex items-center gap-1.5 py-1.5">
              <span className="typing-dot h-2 w-2 rounded-full bg-primary" />
              <span className="typing-dot h-2 w-2 rounded-full bg-primary" />
              <span className="typing-dot h-2 w-2 rounded-full bg-primary" />
              <span className="ml-2 text-xs text-muted-foreground">
                {statusMessage || "Thinking..."}
              </span>
            </div>
          ) : null}
        </div>

        {message.citations && message.citations.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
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
                      "group/cit inline-flex max-w-full items-center gap-2 rounded-lg border bg-card px-2.5 py-1.5 text-left text-xs transition-colors hover:border-primary/50 hover:bg-accent/50"
                    )}
                    title={citation.snippet || "Open source page"}
                  >
                    <FileText className="h-3.5 w-3.5 shrink-0 text-primary" />
                    <span className="truncate font-medium text-foreground max-w-[180px]">
                      {citation.documentName}
                    </span>
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-muted-foreground">
                      {pageLabel}
                    </span>
                    {citation.sectionHeading && (
                      <span className="hidden truncate text-muted-foreground md:inline max-w-[140px]">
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
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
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
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Regenerate
              </button>
            )}
            {message.tokenUsage?.totalTokens > 0 && (
              <span className="ml-auto text-[11px] text-muted-foreground">
                {message.tokenUsage.totalTokens.toLocaleString()} tokens
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
