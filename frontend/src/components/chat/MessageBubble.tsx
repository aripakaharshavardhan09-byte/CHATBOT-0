import { useState } from "react";
import {
  BookmarkPlus,
  Check,
  ChevronDown,
  Copy,
  Database,
  FileText,
  Mic,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Square,
  ThumbsDown,
  ThumbsUp,
  User,
  Volume2,
  X,
} from "lucide-react";
import { cn } from "@/utils/cn";
import { BotMascot, BrandWordmark } from "@/components/brand/Logo";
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
  onFeedback?: (messageId: string, feedback: "up" | "down" | null) => void;
  isSpeakingThis?: boolean;
  isPausedSpeech?: boolean;
  onSpeak?: (message: MessageItem) => void;
  onPauseSpeech?: () => void;
  onResumeSpeech?: () => void;
  onStopSpeech?: () => void;
  onSaveToKnowledgeBase?: (message: MessageItem) => Promise<boolean>;
}

function getSourceBadgeLabel(message: MessageItem): { label: string; className: string } | null {
  const effective = message.routeMeta?.effectiveSource;
  if (effective === "hybrid") {
    return {
      label: "Hybrid RAG",
      className: "border-purple-400/30 bg-purple-500/10 text-purple-600 dark:text-purple-300",
    };
  }
  if (effective === "knowledge") {
    return {
      label: "Knowledge RAG",
      className: "border-emerald-400/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300",
    };
  }
  if (effective === "document" || (!effective && message.mode === "document")) {
    return {
      label: "Document RAG",
      className: "border-primary/25 bg-primary/10 text-primary",
    };
  }
  if (effective === "general" || message.mode === "normal") {
    return {
      label: "General AI",
      className: "border-border/70 bg-muted/70 text-muted-foreground",
    };
  }
  return null;
}

export function MessageBubble({
  message,
  isStreaming = false,
  isLastAssistant = false,
  statusMessage = null,
  onRegenerate,
  onEditUserMessage,
  onOpenCitation,
  onFeedback,
  isSpeakingThis = false,
  isPausedSpeech = false,
  onSpeak,
  onPauseSpeech,
  onResumeSpeech,
  onStopSpeech,
  onSaveToKnowledgeBase,
}: MessageBubbleProps) {
  const isUser = message.role === "user";
  const [copied, setCopied] = useState(false);
  const [savedToKb, setSavedToKb] = useState(false);
  const [savingToKb, setSavingToKb] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const [sourcesExpanded, setSourcesExpanded] = useState(true);
  const sourceBadge = getSourceBadgeLabel(message);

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
      <div className="group flex justify-end gap-2 animate-fade-up sm:gap-3">
        <div className="flex max-w-[88%] flex-col items-end sm:max-w-[75%]">
          {isEditing ? (
            <div className="glass-card w-full min-w-[240px] space-y-2 rounded-2xl p-3 sm:min-w-[400px]">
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
              <div className="break-words whitespace-pre-wrap rounded-2xl rounded-tr-sm border border-white/25 bg-gradient-to-br from-blue-700 via-blue-600 to-indigo-600 px-3.5 py-2.5 text-[14.5px] leading-relaxed text-white shadow-[0_6px_18px_rgba(37,99,235,0.28)] sm:px-4 sm:text-[15px]">
                {message.content}
              </div>
              <div className="mt-1 flex items-center gap-1 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
                {message.inputSource === "voice" && (
                  <span className="mr-1 inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Mic className="h-3 w-3 text-primary" />
                    Voice
                  </span>
                )}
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
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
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
        <div className="glass-panel hidden h-8 w-8 shrink-0 items-center justify-center rounded-full text-foreground sm:flex">
          <User className="h-4 w-4" />
        </div>
      </div>
    );
  }

  // Responsive ChatGPT-style open layout:
  // - On MOBILE (< sm): compact header row above + FULL 100% width for answers, headings, code & tables!
  // - On TABLET/LAPTOP (sm+): clean side-by-side 3D robot avatar gutter.
  return (
    <div className="group flex flex-col gap-2 animate-fade-up sm:flex-row sm:items-start sm:gap-4">
      <div className="flex items-center gap-2.5 sm:block">
        <div className="glass-panel flex h-8 w-8 shrink-0 items-center justify-center rounded-xl p-0.5 sm:mt-0.5 sm:h-9 sm:w-9">
          <BotMascot size={28} mode={isStreaming ? "thinking" : "idle"} />
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground sm:hidden">
          <BrandWordmark size="xs" />
          {sourceBadge && (
            <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-semibold", sourceBadge.className)}>
              {sourceBadge.label}
            </span>
          )}
        </div>
      </div>

      <div className="min-w-0 flex-1 space-y-2.5 sm:space-y-3">
        <div className="hidden items-center gap-2 text-xs text-muted-foreground sm:flex">
          <BrandWordmark size="xs" />
          {sourceBadge && (
            <span className={cn("rounded-full border px-2 py-0.5 text-[10.5px] font-semibold", sourceBadge.className)}>
              {sourceBadge.label}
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
          <div className="space-y-2 border-t border-border/50 pt-2.5">
            <button
              type="button"
              onClick={() => setSourcesExpanded((v) => !v)}
              className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground hover:text-foreground"
            >
              <span>Sources &amp; Citations ({message.citations.length})</span>
              <ChevronDown
                className={cn(
                  "h-3.5 w-3.5 transition-transform",
                  sourcesExpanded ? "rotate-0" : "-rotate-90"
                )}
              />
            </button>
            {sourcesExpanded && (
              <div className="flex flex-wrap gap-1.5 sm:gap-2">
                {message.citations.map((citation, idx) => {
                  const isKb = citation.sourceType === "knowledge";
                  const badgeText = isKb
                    ? citation.category || "Knowledge Base"
                    : citation.pageStart != null
                    ? citation.pageEnd != null && citation.pageEnd !== citation.pageStart
                      ? `Pages ${citation.pageStart}-${citation.pageEnd}`
                      : `Page ${citation.pageStart}`
                    : "Page N/A";
                  return (
                    <button
                      key={`${citation.sourceType || "doc"}-${citation.documentId || citation.knowledgeItemId}-${citation.pageStart}-${idx}`}
                      type="button"
                      onClick={() => {
                        if (!isKb && citation.documentId) onOpenCitation?.(citation);
                      }}
                      className={cn(
                        "glass-card glass-card-interactive inline-flex max-w-full items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-left text-[11.5px] sm:gap-2 sm:px-3 sm:text-xs",
                        isKb && "cursor-default"
                      )}
                      title={citation.snippet || (isKb ? "Knowledge Base source" : "Open source page")}
                    >
                      {isKb ? (
                        <Database className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                      ) : (
                        <FileText className="h-3.5 w-3.5 shrink-0 text-primary" />
                      )}
                      <span className="max-w-[155px] truncate font-medium text-foreground sm:max-w-[210px]">
                        {citation.documentName}
                      </span>
                      <span
                        className={cn(
                          "shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold sm:text-[10.5px]",
                          isKb
                            ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300"
                            : "bg-primary/10 text-primary"
                        )}
                      >
                        {badgeText}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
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
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy
                </>
              )}
            </button>
            {onSpeak && message.content && (
              isSpeakingThis ? (
                <div className="inline-flex items-center gap-0.5 rounded-lg bg-primary/10 px-1 py-0.5">
                  <button
                    type="button"
                    onClick={isPausedSpeech ? onResumeSpeech : onPauseSpeech}
                    className="press-motion inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-primary hover:bg-primary/15"
                    title={isPausedSpeech ? "Resume speech" : "Pause speech"}
                  >
                    {isPausedSpeech ? (
                      <>
                        <Play className="h-3.5 w-3.5" />
                        Resume
                      </>
                    ) : (
                      <>
                        <Pause className="h-3.5 w-3.5" />
                        Pause
                      </>
                    )}
                  </button>
                  {onStopSpeech && (
                    <button
                      type="button"
                      onClick={onStopSpeech}
                      className="press-motion rounded p-1 text-primary hover:bg-primary/15"
                      title="Stop speech"
                    >
                      <Square className="h-3 w-3 fill-current" />
                    </button>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => onSpeak(message)}
                  className="press-motion inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-muted-foreground hover:bg-white/60 hover:text-foreground dark:hover:bg-white/10"
                  title="Listen to answer"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  Listen
                </button>
              )
            )}
            {onSaveToKnowledgeBase && message.content && !message.id.startsWith("temp-") && (
              <button
                type="button"
                disabled={savingToKb || savedToKb}
                onClick={async () => {
                  setSavingToKb(true);
                  const ok = await onSaveToKnowledgeBase(message);
                  setSavingToKb(false);
                  if (ok) setSavedToKb(true);
                }}
                className={cn(
                  "press-motion inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-muted-foreground hover:bg-white/60 hover:text-emerald-600 dark:hover:bg-white/10",
                  savedToKb && "text-emerald-600 dark:text-emerald-400"
                )}
                title="Explicitly save this approved answer to your Knowledge Base"
              >
                {savedToKb ? (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    Saved
                  </>
                ) : (
                  <>
                    <BookmarkPlus className="h-3.5 w-3.5" />
                    {savingToKb ? "Saving…" : "Save to KB"}
                  </>
                )}
              </button>
            )}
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
            {onFeedback && !message.id.startsWith("temp-") && (
              <>
                <button
                  type="button"
                  onClick={() => onFeedback(message.id, message.feedback === "up" ? null : "up")}
                  className={cn(
                    "press-motion inline-flex items-center rounded-lg p-1.5 text-muted-foreground hover:bg-white/60 hover:text-emerald-600 dark:hover:bg-white/10",
                    message.feedback === "up" && "text-emerald-600"
                  )}
                  title="Helpful"
                >
                  <ThumbsUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onFeedback(message.id, message.feedback === "down" ? null : "down")}
                  className={cn(
                    "press-motion inline-flex items-center rounded-lg p-1.5 text-muted-foreground hover:bg-white/60 hover:text-red-500 dark:hover:bg-white/10",
                    message.feedback === "down" && "text-red-500"
                  )}
                  title="Not helpful"
                >
                  <ThumbsDown className="h-3.5 w-3.5" />
                </button>
              </>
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
