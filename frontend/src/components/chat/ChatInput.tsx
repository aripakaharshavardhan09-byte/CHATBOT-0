import { useEffect, useMemo, useRef, useState } from "react";
import {
  AudioLines,
  BookOpen,
  Check,
  ChevronDown,
  Database,
  FileText,
  Layers,
  Loader2,
  Mic,
  Paperclip,
  Send,
  Sparkles,
  Square,
  Wand2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/utils/cn";
import { useVoiceRecorder } from "@/hooks/useVoiceRecorder";
import { transcribeAudioBlob } from "@/services/voiceApi";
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
  voiceEnabled?: boolean;
  highAccuracyStt?: boolean;
  autoSubmitVoice?: boolean;
  onOpenVoiceMode?: () => void;
  onVoiceTranscript?: (result: { transcript: string; languageCode: string }) => void;
  onAutoSubmitVoice?: (result: { transcript: string; languageCode: string }) => void;
}

const MODE_OPTIONS: Array<{
  id: ChatMode;
  cmd: string;
  label: string;
  shortLabel: string;
  desc: string;
  icon: typeof Wand2;
  accent: string;
}> = [
  {
    id: "auto",
    cmd: "/auto",
    label: "Auto",
    shortLabel: "Auto",
    desc: "Picks Doc, Knowledge, Hybrid, or AI automatically",
    icon: Wand2,
    accent: "text-sky-500",
  },
  {
    id: "document",
    cmd: "/doc",
    label: "Doc",
    shortLabel: "Doc",
    desc: "Search selected PDF / DOCX files only",
    icon: FileText,
    accent: "text-primary",
  },
  {
    id: "knowledge",
    cmd: "/knowledge",
    label: "Knowledge",
    shortLabel: "Knowledge",
    desc: "Search your saved Knowledge Base only",
    icon: Database,
    accent: "text-emerald-500",
  },
  {
    id: "hybrid",
    cmd: "/hybrid",
    label: "Hybrid",
    shortLabel: "Hybrid",
    desc: "Combine Documents + Knowledge Base together",
    icon: Layers,
    accent: "text-purple-500",
  },
  {
    id: "normal",
    cmd: "/general",
    label: "General AI",
    shortLabel: "AI",
    desc: "Answer from general LLM knowledge",
    icon: Sparkles,
    accent: "text-amber-500",
  },
];

function detectAutoTarget(text: string, hasDocs: boolean): string | null {
  const q = text.trim();
  if (!q) return null;
  const docRe = /\b(pdf|doc|docx|document|chapter|page\s+\d+|uploaded|report|file|paper)\b/i;
  const kbRe = /\b(knowledge|saved|notes?|faq|database|stored|collection)\b/i;
  const isDoc = docRe.test(q);
  const isKb = kbRe.test(q);
  if (isDoc && isKb) return "Hybrid";
  if (isDoc || (hasDocs && /\b(this|summary|summarize|explain|analyze)\b/i.test(q))) return "Doc";
  if (isKb) return "Knowledge";
  return hasDocs ? "Hybrid" : "Auto";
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
  voiceEnabled = true,
  highAccuracyStt = false,
  autoSubmitVoice = true,
  onOpenVoiceMode,
  onVoiceTranscript,
  onAutoSubmitVoice,
}: ChatInputProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [focused, setFocused] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const recorder = useVoiceRecorder();

  // Keep refs fresh so VAD auto-stop callbacks never read stale text or overwrite newer transcripts!
  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onVoiceTranscriptRef = useRef(onVoiceTranscript);
  onVoiceTranscriptRef.current = onVoiceTranscript;
  const onAutoSubmitVoiceRef = useRef(onAutoSubmitVoice);
  onAutoSubmitVoiceRef.current = onAutoSubmitVoice;
  const autoSubmitRef = useRef(autoSubmitVoice);
  autoSubmitRef.current = autoSubmitVoice;
  const sttRequestIdRef = useRef(0);
  const lastSubmittedRef = useRef<{ reqId: number; text: string } | null>(null);

  const transcribeAndApply = async (blob: Blob | null) => {
    if (!blob || blob.size < 300) {
      setVoiceError("Audio was too short. Please speak clearly and try again.");
      return;
    }
    const reqId = ++sttRequestIdRef.current;
    setIsTranscribing(true);
    setVoiceError(null);
    try {
      // Automatic language detection (English, Telugu, or mixed code-switching)
      const res = await transcribeAudioBlob({
        blob,
        language: "auto",
        highAccuracy: highAccuracyStt,
      });
      if (reqId !== sttRequestIdRef.current) return;
      const text = res.transcript.trim();
      if (text) {
        // Deduplicate: never submit the exact same finalized transcript twice
        if (
          autoSubmitRef.current &&
          onAutoSubmitVoiceRef.current &&
          !(lastSubmittedRef.current?.reqId === reqId && lastSubmittedRef.current?.text === text)
        ) {
          lastSubmittedRef.current = { reqId, text };
          onChangeRef.current("");
          onAutoSubmitVoiceRef.current({ transcript: text, languageCode: res.languageCode });
          return;
        }
        const current = valueRef.current.trim();
        const next = current ? `${current} ${text}` : text;
        onChangeRef.current(next);
        onVoiceTranscriptRef.current?.({ transcript: text, languageCode: res.languageCode });
        textareaRef.current?.focus();
      } else {
        setVoiceError("No clear speech detected. Please try again.");
      }
    } catch (err) {
      if (reqId !== sttRequestIdRef.current) return;
      const msg =
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data
          ?.error?.message ||
        (err as Error)?.message ||
        "Speech recognition failed.";
      setVoiceError(msg);
    } finally {
      if (reqId === sttRequestIdRef.current) setIsTranscribing(false);
    }
  };

  const handleToggleMic = async () => {
    setVoiceError(null);
    if (recorder.isRecording) {
      const blob = await recorder.stopRecording();
      await transcribeAndApply(blob);
      return;
    }

    await recorder.startRecording({
      enableVad: true,
      vadSilenceMs: 1900,
      onAutoStop: async (blob) => {
        await transcribeAndApply(blob);
      },
      onPermissionDenied: (msg) => setVoiceError(msg),
    });
  };

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [value]);

  const activeMeta =
    MODE_OPTIONS.find((m) => m.id === (mode === "mixed" ? "hybrid" : mode)) || MODE_OPTIONS[0];
  const ActiveIcon = activeMeta.icon;

  // Markdown-style slash command menu when typing "/" at the beginning of the prompt
  const slashMenuOpen = useMemo(() => {
    const trimmed = value.trimStart();
    return trimmed.startsWith("/") && !trimmed.includes(" ");
  }, [value]);

  const filteredSlashOptions = useMemo(() => {
    if (!slashMenuOpen) return [];
    const token = value.trimStart().toLowerCase();
    return MODE_OPTIONS.filter(
      (opt) => opt.cmd.startsWith(token) || opt.label.toLowerCase().includes(token.slice(1))
    );
  }, [slashMenuOpen, value]);

  const autoHint = useMemo(() => {
    if (mode !== "auto") return null;
    return detectAutoTarget(value, selectedDocuments.length > 0);
  }, [mode, value, selectedDocuments.length]);

  const selectSlashOption = (opt: (typeof MODE_OPTIONS)[number]) => {
    onModeChange(opt.id);
    onChange("");
    textareaRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (slashMenuOpen && filteredSlashOptions.length > 0 && e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      selectSlashOption(filteredSlashOptions[0]);
      return;
    }
    if (e.key === "Escape" && slashMenuOpen) {
      e.preventDefault();
      onChange("");
      return;
    }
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

        <div className="relative">
          {/* Markdown-like floating slash picker */}
          {slashMenuOpen && filteredSlashOptions.length > 0 && (
            <div className="glass-panel absolute bottom-full left-0 z-30 mb-2 w-72 overflow-hidden rounded-2xl p-1.5 shadow-xl animate-fade-up">
              <div className="flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                <BookOpen className="h-3 w-3" />
                Switch Retrieval Mode
              </div>
              {filteredSlashOptions.map((opt) => {
                const Icon = opt.icon;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => selectSlashOption(opt)}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-primary/10",
                      mode === opt.id && "bg-primary/10"
                    )}
                  >
                    <Icon className={cn("h-4 w-4 shrink-0", opt.accent)} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                        <span>{opt.label}</span>
                        <code className="rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
                          {opt.cmd}
                        </code>
                      </div>
                      <div className="truncate text-[10.5px] text-muted-foreground">{opt.desc}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          <div className="glass-input rounded-2xl p-2 sm:p-2.5">
            {(recorder.isRecording || isTranscribing || voiceError) && (
              <div className="mb-1.5 flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/60 px-3 py-1.5 text-xs">
                {recorder.isRecording ? (
                  <>
                    <div className="flex items-center gap-2 text-primary">
                      <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
                      <span className="font-medium">
                        Listening ({Math.floor(recorder.durationMs / 1000)}s)
                      </span>
                      <div className="flex items-center gap-0.5">
                        {[0.5, 1, 0.75, 1.15, 0.6].map((m, i) => (
                          <span
                            key={i}
                            style={{ height: `${Math.max(4, Math.round(5 + recorder.audioLevel * 12 * m))}px` }}
                            className="w-0.5 rounded-full bg-primary transition-[height] duration-75"
                          />
                        ))}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => recorder.cancelRecording()}
                        className="rounded-md px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-background hover:text-foreground"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleToggleMic}
                        className="rounded-md bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground"
                      >
                        Done
                      </button>
                    </div>
                  </>
                ) : isTranscribing ? (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                    <span>Transcribing speech…</span>
                  </div>
                ) : (
                  <div className="flex w-full items-center justify-between gap-2 text-red-600 dark:text-red-300">
                    <span className="truncate">{voiceError}</span>
                    <button
                      type="button"
                      onClick={() => setVoiceError(null)}
                      className="rounded p-0.5 hover:bg-red-500/15"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="relative">
              {/* Animated prompt hides cleanly on focus OR while typing so it never fights the real cursor */}
              {!value && !focused && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 flex min-h-[42px] items-center px-2.5 py-1.5"
                >
                  <span className="intelligence-marquee inline-flex items-center gap-2 text-[12.5px] font-bold uppercase tracking-[0.14em] sm:text-[13.5px]">
                    <span className="intelligence-spark-dot h-2 w-2 shrink-0 rounded-full" />
                    <span className="intelligence-shimmer-text">YOUR INTELLIGENCE IS HERE</span>
                  </span>
                </div>
              )}
              <textarea
                ref={textareaRef}
                value={value}
                onChange={(e) => onChange(e.target.value)}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                onKeyDown={handleKeyDown}
                rows={1}
                disabled={disabled}
                aria-label="Ask anything"
                placeholder={focused ? "Ask anything or type / to switch mode..." : ""}
                className="relative z-10 max-h-[180px] min-h-[42px] w-full resize-none bg-transparent px-2.5 py-1.5 text-[14.5px] leading-relaxed text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
              />
            </div>

            <div className="mt-1 flex items-center justify-between gap-2 px-0.5 sm:px-1">
              <div className="flex min-w-0 items-center gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onUploadClick}
                  className="press-motion h-8 shrink-0 rounded-xl px-2 text-xs text-muted-foreground hover:bg-white/60 hover:text-foreground sm:px-2.5 dark:hover:bg-white/10"
                  title="Attach PDF or DOCX"
                >
                  <Paperclip className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Attach</span>
                </Button>

                {/* Clean Markdown-style dropdown mode selector */}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="press-motion inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-border/70 bg-muted/60 px-2.5 text-xs font-semibold text-foreground transition-colors hover:border-primary/40 hover:bg-accent"
                    >
                      <ActiveIcon className={cn("h-3.5 w-3.5", activeMeta.accent)} />
                      <span>{activeMeta.label}</span>
                      {autoHint && autoHint !== "Auto" && (
                        <span className="hidden rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary sm:inline">
                          → {autoHint}
                        </span>
                      )}
                      <ChevronDown className="h-3 w-3 opacity-65" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="glass-panel w-64 rounded-2xl p-1.5">
                    <DropdownMenuLabel className="px-2.5 py-1 text-[10.5px] uppercase tracking-wider text-muted-foreground">
                      Retrieval Source (or type /)
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    {MODE_OPTIONS.map((opt) => {
                      const Icon = opt.icon;
                      const selected = mode === opt.id || (mode === "mixed" && opt.id === "hybrid");
                      return (
                        <DropdownMenuItem
                          key={opt.id}
                          onClick={() => onModeChange(opt.id)}
                          className="flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2"
                        >
                          <Icon className={cn("h-4 w-4 shrink-0", opt.accent)} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 text-xs font-semibold">
                              <span>{opt.label}</span>
                              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[9.5px] text-muted-foreground">
                                {opt.cmd}
                              </code>
                            </div>
                            <div className="text-[10.5px] text-muted-foreground">{opt.desc}</div>
                          </div>
                          {selected && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>

              <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
                {voiceEnabled && !isStreaming && (
                  <>
                    <Button
                      type="button"
                      variant={recorder.isRecording ? "destructive" : "ghost"}
                      size="icon-sm"
                      onClick={handleToggleMic}
                      disabled={isTranscribing || disabled}
                      className={cn(
                        "press-motion h-8 w-8 rounded-full",
                        !recorder.isRecording &&
                          "text-muted-foreground hover:bg-white/60 hover:text-foreground dark:hover:bg-white/10"
                      )}
                      title={
                        recorder.isRecording
                          ? "Stop & transcribe"
                          : "Voice input (auto-detects English & Telugu)"
                      }
                      aria-label={recorder.isRecording ? "Stop recording" : "Start voice input"}
                    >
                      {isTranscribing ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : recorder.isRecording ? (
                        <Square className="h-3 w-3 fill-current" />
                      ) : (
                        <Mic className="h-4 w-4" />
                      )}
                    </Button>
                    {onOpenVoiceMode && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={onOpenVoiceMode}
                        disabled={disabled}
                        className="press-motion h-8 w-8 rounded-full text-primary hover:bg-primary/10"
                        title="Open Voice Conversation Mode"
                        aria-label="Open Voice Conversation Mode"
                      >
                        <AudioLines className="h-4 w-4" />
                      </Button>
                    )}
                  </>
                )}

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
        </div>
      </div>
    </div>
  );
}
