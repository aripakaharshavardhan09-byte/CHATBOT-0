import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Database,
  FileText,
  Layers,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Settings2,
  Sparkles,
  Square,
  Volume2,
  X,
} from "lucide-react";
import { VoiceOrb } from "./VoiceOrb";
import { MarkdownRenderer } from "@/components/chat/MarkdownRenderer";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { useVoiceRecorder } from "@/hooks/useVoiceRecorder";
import { useSpeechQueue } from "@/hooks/useSpeechQueue";
import {
  startVoiceSessionApi,
  stopVoiceSessionApi,
  transcribeAudioBlob,
} from "@/services/voiceApi";
import {
  detectSpeechLanguage,
  extractCompletedSentences,
} from "@/utils/speechFormatter";
import { cn } from "@/utils/cn";
import type {
  ChatMode,
  Citation,
  ConversationItem,
  MessageItem,
  VoiceConfig,
  VoicePreferences,
  VoiceState,
} from "@/types";
import type { StreamCallbacks, StreamChatParams } from "@/hooks/useChatStream";

interface VoiceModeOverlayProps {
  open: boolean;
  onClose: () => void;
  voiceConfig: VoiceConfig | null;
  voicePrefs: VoicePreferences;
  onUpdateVoicePrefs: (patch: Partial<VoicePreferences>) => void;
  conversationId: string | null;
  mode: ChatMode;
  selectedDocumentIds: string[];
  selectedKnowledgeBaseIds: string[];
  activeModel: string;
  sendStream: (params: StreamChatParams, callbacks: StreamCallbacks) => Promise<void>;
  stopStream: () => void;
  onChatMeta: (meta: {
    conversation: ConversationItem;
    userMessage: MessageItem | null;
    citations: Citation[];
    routeMeta?: MessageItem["routeMeta"];
    model: string;
    mode: ChatMode;
  }) => void;
  onChatDone: (done: {
    conversation: ConversationItem;
    assistantMessage: MessageItem;
  }) => void;
  onChatError: (msg: string) => void;
}

export function VoiceModeOverlay({
  open,
  onClose,
  voiceConfig,
  voicePrefs,
  onUpdateVoicePrefs,
  conversationId,
  mode,
  selectedDocumentIds,
  selectedKnowledgeBaseIds,
  activeModel,
  sendStream,
  stopStream,
  onChatMeta,
  onChatDone,
  onChatError,
}: VoiceModeOverlayProps) {
  const [voiceState, setVoiceState] = useState<VoiceState>("idle");
  const [transcript, setTranscript] = useState("");
  const [detectedLangLabel, setDetectedLangLabel] = useState<string | null>(null);
  const [assistantText, setAssistantText] = useState("");
  const [lastAssistantText, setLastAssistantText] = useState("");
  const [sourceBadge, setSourceBadge] = useState<string | null>(null);
  const [citationsCount, setCitationsCount] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [showQuickSettings, setShowQuickSettings] = useState(false);
  const [metrics, setMetrics] = useState<{
    sttMs?: number;
    firstTokenMs?: number;
    firstAudioMs?: number;
    modelUsed?: string;
  }>({});

  const sessionIdRef = useRef<string | null>(null);
  const sentenceBufferRef = useRef("");
  const mountedOpenRef = useRef(false);
  const activeConvIdRef = useRef<string | null>(conversationId);
  const handsFreeRef = useRef(voicePrefs.handsFree);
  handsFreeRef.current = voicePrefs.handsFree;
  const mutedRef = useRef(isMuted);
  mutedRef.current = isMuted;
  const requestStartRef = useRef(0);
  const sttAbortRef = useRef<AbortController | null>(null);
  const sttRequestIdRef = useRef(0);
  const activeRunIdRef = useRef(0);
  const streamEndedRef = useRef(true);
  const handsFreeTimerRef = useRef<number | null>(null);
  const lastSubmittedRef = useRef<{ reqId: number; text: string } | null>(null);
  const lastDetectedLangRef = useRef<"en-IN" | "te-IN">("en-IN");

  const clearHandsFreeTimer = useCallback(() => {
    if (handsFreeTimerRef.current !== null) {
      window.clearTimeout(handsFreeTimerRef.current);
      handsFreeTimerRef.current = null;
    }
  }, []);

  // Keep conversationId ref always fresh so Turn 2+ never creates duplicate chats!
  useEffect(() => {
    if (conversationId) activeConvIdRef.current = conversationId;
  }, [conversationId]);

  const recorder = useVoiceRecorder();
  const beginListeningRef = useRef<() => Promise<void>>(async () => {});

  const speechQueue = useSpeechQueue({
    azureConfigured: voiceConfig?.tts?.configured === true,
    onPlaybackStart() {
      if (!mountedOpenRef.current) return;
      // Speaking animation ONLY runs while audio is genuinely playing!
      setVoiceState("speaking");
    },
    onPlaybackPause() {
      if (!mountedOpenRef.current) return;
      setVoiceState((prev) => (prev === "speaking" ? "idle" : prev));
    },
    onFirstAudio(latencyMs) {
      setMetrics((m) => ({ ...m, firstAudioMs: latencyMs }));
    },
    onQueueComplete() {
      if (!mountedOpenRef.current) return;
      // Don't reopen mic while the LLM is still streaming more sentences
      if (!streamEndedRef.current) {
        setVoiceState("processing");
        return;
      }

      clearHandsFreeTimer();
      if (handsFreeRef.current && !mutedRef.current) {
        setVoiceState("completed");
        handsFreeTimerRef.current = window.setTimeout(() => {
          handsFreeTimerRef.current = null;
          if (
            mountedOpenRef.current &&
            handsFreeRef.current &&
            !mutedRef.current &&
            streamEndedRef.current
          ) {
            beginListeningRef.current();
          }
        }, 420);
      } else {
        setVoiceState("idle");
      }
    },
    onError(msg) {
      setErrorMsg(msg);
      if (mountedOpenRef.current && streamEndedRef.current) {
        setVoiceState("idle");
      }
    },
  });

  const submitTranscriptToChat = useCallback(
    async (text: string, detectedLang?: string, sourceReqId?: number) => {
      const clean = text.trim();
      if (!clean) {
        setVoiceState("idle");
        return;
      }

      // Deduplicate: never submit the exact same finalized transcript twice for the same turn
      if (
        sourceReqId !== undefined &&
        lastSubmittedRef.current &&
        lastSubmittedRef.current.reqId === sourceReqId &&
        lastSubmittedRef.current.text === clean
      ) {
        return;
      }
      lastSubmittedRef.current = { reqId: sourceReqId ?? -1, text: clean };

      clearHandsFreeTimer();
      const runId = ++activeRunIdRef.current;
      streamEndedRef.current = false;
      speechQueue.stopAll();
      setErrorMsg(null);
      setAssistantText("");
      setSourceBadge(null);
      setCitationsCount(0);
      sentenceBufferRef.current = "";
      setVoiceState("processing");
      requestStartRef.current = Date.now();
      let gotFirstToken = false;

      const resolvedLang =
        detectedLang || detectSpeechLanguage(clean).languageCode;

      await sendStream(
        {
          conversationId: activeConvIdRef.current || undefined,
          message: clean,
          mode,
          selectedDocumentIds,
          selectedKnowledgeBaseIds,
          model: activeModel,
          inputSource: "voice",
          detectedLanguage: resolvedLang,
          outputLanguage: "auto",
        },
        {
          onMeta(meta) {
            if (runId !== activeRunIdRef.current) return;
            if (meta.conversation?.id) {
              activeConvIdRef.current = meta.conversation.id;
            }
            onChatMeta(meta);
            const eff = meta.routeMeta?.effectiveSource;
            setSourceBadge(
              eff === "hybrid"
                ? "Hybrid RAG"
                : eff === "knowledge"
                ? "Knowledge RAG"
                : eff === "document"
                ? "Document RAG"
                : eff === "general"
                ? "General AI"
                : null
            );
            setCitationsCount(meta.citations?.length || 0);
          },
          onStatus(msg) {
            if (runId !== activeRunIdRef.current) return;
            if (/search/i.test(msg)) setVoiceState("searching_knowledge");
            else setVoiceState("generating");
          },
          onToken(delta) {
            if (runId !== activeRunIdRef.current) return;
            if (!gotFirstToken) {
              gotFirstToken = true;
              setMetrics((m) => ({ ...m, firstTokenMs: Date.now() - requestStartRef.current }));
            }
            // Stay in "generating" until speechQueue.onPlaybackStart fires from actual audio!
            setVoiceState((prev) => (prev === "speaking" ? "speaking" : "generating"));
            setAssistantText((prev) => prev + delta);
            sentenceBufferRef.current += delta;

            const { ready, remainder } = extractCompletedSentences(sentenceBufferRef.current);
            sentenceBufferRef.current = remainder;
            for (const sentence of ready) {
              speechQueue.enqueueSentence(sentence, {
                language: "auto",
                voiceEn: voicePrefs.voiceEn,
                voiceTe: voicePrefs.voiceTe,
                speed: voicePrefs.speed,
                volume: voicePrefs.volume,
              });
            }
          },
          onDone(done) {
            if (runId !== activeRunIdRef.current) return;
            streamEndedRef.current = true;
            if (done.conversation?.id) {
              activeConvIdRef.current = done.conversation.id;
            }
            onChatDone({
              conversation: done.conversation,
              assistantMessage: done.assistantMessage,
            });
            const tail = sentenceBufferRef.current.trim();
            sentenceBufferRef.current = "";
            if (tail) {
              speechQueue.enqueueSentence(tail, {
                language: "auto",
                voiceEn: voicePrefs.voiceEn,
                voiceTe: voicePrefs.voiceTe,
                speed: voicePrefs.speed,
                volume: voicePrefs.volume,
                messageId: done.assistantMessage.id,
              });
            }
            setLastAssistantText(done.assistantMessage.content);
            setCitationsCount(done.assistantMessage.citations?.length || 0);

            // If no TTS audio is active/queued (e.g. missing browser voice), return cleanly out of speaking/generating!
            if (!speechQueue.isActive()) {
              setVoiceState("idle");
              clearHandsFreeTimer();
              if (handsFreeRef.current && !mutedRef.current) {
                handsFreeTimerRef.current = window.setTimeout(() => {
                  handsFreeTimerRef.current = null;
                  if (mountedOpenRef.current && handsFreeRef.current && !mutedRef.current) {
                    beginListeningRef.current();
                  }
                }, 480);
              }
            }
          },
          onError(msg) {
            if (runId !== activeRunIdRef.current) return;
            streamEndedRef.current = true;
            clearHandsFreeTimer();
            setErrorMsg(msg);
            setVoiceState("error");
            onChatError(msg);
          },
        }
      );
    },
    [
      activeModel,
      clearHandsFreeTimer,
      mode,
      onChatDone,
      onChatError,
      onChatMeta,
      selectedDocumentIds,
      selectedKnowledgeBaseIds,
      sendStream,
      speechQueue,
      voicePrefs.speed,
      voicePrefs.voiceEn,
      voicePrefs.voiceTe,
      voicePrefs.volume,
    ]
  );

  const handleAudioBlob = useCallback(
    async (blob: Blob) => {
      if (!mountedOpenRef.current) return;
      if (blob.size < 300) {
        setErrorMsg("Didn't catch enough audio. Please speak clearly and try again.");
        setVoiceState("idle");
        return;
      }

      const reqId = ++sttRequestIdRef.current;
      sttAbortRef.current?.abort();
      const ac = new AbortController();
      sttAbortRef.current = ac;

      setErrorMsg(null);
      setVoiceState("finalizing");

      try {
        // Pure automatic language identification — no manual selector required!
        const res = await transcribeAudioBlob({
          blob,
          language: "auto",
          highAccuracy: voicePrefs.highAccuracyStt,
          signal: ac.signal,
        });
        if (reqId !== sttRequestIdRef.current || !mountedOpenRef.current) return;
        sttAbortRef.current = null;

        setMetrics((m) => ({ ...m, sttMs: res.latencyMs, modelUsed: res.modelUsed }));
        lastDetectedLangRef.current = res.languageCode;
        const label =
          res.scriptMix === "mixed"
            ? "Auto: Telugu + English"
            : res.languageCode === "te-IN"
            ? "Auto: Telugu"
            : "Auto: English";
        setDetectedLangLabel(label);

        const cleanTranscript = res.transcript.trim();
        if (!cleanTranscript) {
          setErrorMsg("Could not recognize speech clearly. Please try again.");
          setVoiceState("error");
          return;
        }
        setTranscript(cleanTranscript);

        // Only pause for confirmation if user explicitly enabled Confirm Transcript First
        if (voicePrefs.confirmTranscript) {
          setVoiceState("reviewing_transcript");
          return;
        }

        // Automatically submit the exact finalized transcript to the existing Multi-RAG chat API!
        await submitTranscriptToChat(cleanTranscript, res.languageCode, reqId);
      } catch (err) {
        if ((err as Error)?.name === "AbortError" || reqId !== sttRequestIdRef.current) return;
        const message =
          (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data
            ?.error?.message ||
          (err as Error)?.message ||
          "Transcription failed. Please try again.";
        setErrorMsg(message);
        setVoiceState("error");
      }
    },
    [
      submitTranscriptToChat,
      voicePrefs.confirmTranscript,
      voicePrefs.handsFree,
      voicePrefs.highAccuracyStt,
    ]
  );

  const beginListening = useCallback(async () => {
    if (!mountedOpenRef.current || mutedRef.current) return;
    clearHandsFreeTimer();
    sttRequestIdRef.current += 1;
    sttAbortRef.current?.abort();
    activeRunIdRef.current += 1;
    streamEndedRef.current = true;
    speechQueue.stopAll();
    stopStream();
    setErrorMsg(null);
    setVoiceState("requesting_permission");

    const ok = await recorder.startRecording({
      enableVad: voicePrefs.handsFree,
      vadSilenceMs: voicePrefs.vadSilenceMs,
      maxDurationSec: voiceConfig?.limits?.maxDurationSec || 180,
      onAutoStop: (blob) => {
        handleAudioBlob(blob);
      },
      onPermissionDenied: (msg) => {
        setErrorMsg(msg);
        setVoiceState("error");
      },
    });
    if (ok && mountedOpenRef.current) {
      setVoiceState("listening");
    }
  }, [
    clearHandsFreeTimer,
    handleAudioBlob,
    recorder,
    speechQueue,
    stopStream,
    voiceConfig?.limits?.maxDurationSec,
    voicePrefs.handsFree,
    voicePrefs.vadSilenceMs,
  ]);

  beginListeningRef.current = beginListening;

  // Open/close lifecycle (never leaves microphone open when closed!)
  useEffect(() => {
    if (open) {
      mountedOpenRef.current = true;
      activeConvIdRef.current = conversationId;
      streamEndedRef.current = true;
      setErrorMsg(null);
      setVoiceState("idle");
      setTranscript("");
      setDetectedLangLabel(null);
      setAssistantText("");
      setSourceBadge(null);
      setCitationsCount(0);

      startVoiceSessionApi({
        conversationId,
        inputLanguage: "auto",
        outputLanguage: "auto",
      })
        .then((sess) => {
          sessionIdRef.current = sess.id;
        })
        .catch(() => {});

      if (!isMuted) {
        beginListening();
      }
    } else {
      mountedOpenRef.current = false;
      clearHandsFreeTimer();
      activeRunIdRef.current += 1;
      sttRequestIdRef.current += 1;
      streamEndedRef.current = true;
      sttAbortRef.current?.abort();
      recorder.cancelRecording();
      speechQueue.stopAll();
      stopStream();
      if (sessionIdRef.current) {
        stopVoiceSessionApi(sessionIdRef.current).catch(() => {});
        sessionIdRef.current = null;
      }
      setVoiceState("idle");
    }
    return () => {
      clearHandsFreeTimer();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Stop & process (NOT cancel!)
  const handleStopAndSendRecording = async () => {
    clearHandsFreeTimer();
    const blob = await recorder.stopRecording();
    if (blob) await handleAudioBlob(blob);
  };

  // Explicit Cancel (discards recording without sending)
  const handleCancelRecording = () => {
    clearHandsFreeTimer();
    sttRequestIdRef.current += 1;
    recorder.cancelRecording();
    setVoiceState("idle");
  };

  // Interrupt: stop audio, cancel speech synthesis, stop mic, clear timers, reset cleanly to idle
  const handleInterrupt = () => {
    clearHandsFreeTimer();
    activeRunIdRef.current += 1;
    sttRequestIdRef.current += 1;
    streamEndedRef.current = true;
    sttAbortRef.current?.abort();
    speechQueue.stopAll();
    stopStream();
    recorder.cancelRecording();
    setVoiceState("idle");
  };

  const handleToggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    if (next) {
      recorder.cancelRecording();
      if (voiceState === "recording" || voiceState === "listening") {
        setVoiceState("interrupted");
      }
    } else {
      beginListening();
    }
  };

  const handleReplay = () => {
    if (!lastAssistantText) return;
    clearHandsFreeTimer();
    speechQueue.speakFullMessage(lastAssistantText, {
      language: "auto",
      voiceEn: voicePrefs.voiceEn,
      voiceTe: voicePrefs.voiceTe,
      speed: voicePrefs.speed,
      volume: voicePrefs.volume,
    });
  };

  if (!open) return null;

  const isBusy =
    voiceState === "finalizing" ||
    voiceState === "transcribing" ||
    voiceState === "processing" ||
    voiceState === "searching_knowledge" ||
    voiceState === "generating";

  return (
    <div
      className="dark fixed inset-0 z-50 flex flex-col bg-slate-950/92 text-slate-50 backdrop-blur-2xl animate-fade-up"
      role="dialog"
      aria-modal="true"
      aria-label="Voice Conversation Mode"
    >
      {/* Top Bar — Clean, zero manual language buttons */}
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 shadow-lg">
            <Sparkles className="h-4 w-4 text-white" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight">CHATBOT + Voice</div>
            <div className="flex items-center gap-2 text-[11px] text-slate-400">
              <span>Auto Language Detection</span>
              <span>·</span>
              <span>{voicePrefs.handsFree ? "Hands-Free" : "Push-to-Talk"}</span>
              {voiceConfig?.tts?.configured ? (
                <span className="hidden text-emerald-400 sm:inline">· Azure Neural TTS</span>
              ) : (
                <span className="hidden text-amber-300 sm:inline">· Browser Voice Fallback</span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={() => setShowQuickSettings((v) => !v)}
            className="text-slate-200 hover:bg-white/10 hover:text-white"
            title="Voice Settings"
          >
            <Settings2 className="h-4 w-4" />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={onClose}
            className="text-slate-200 hover:bg-white/10 hover:text-white"
            title="End Voice Session"
          >
            <X className="h-5 w-5" />
          </Button>
        </div>
      </div>

      {/* Quick Settings Drawer (No manual language dropdowns!) */}
      {showQuickSettings && (
        <div className="border-b border-white/10 bg-slate-900/90 px-4 py-3 text-xs sm:px-6">
          <div className="mx-auto grid max-w-3xl grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-[11px] text-slate-300">
                Speaking Speed ({voicePrefs.speed.toFixed(2)}x)
              </Label>
              <input
                type="range"
                min={0.75}
                max={1.75}
                step={0.05}
                value={voicePrefs.speed}
                onChange={(e) => onUpdateVoicePrefs({ speed: Number(e.target.value) })}
                className="w-full accent-blue-500"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-[11px] text-slate-300">
                Speech-End Pause ({(voicePrefs.vadSilenceMs / 1000).toFixed(1)}s)
              </Label>
              <input
                type="range"
                min={1000}
                max={3200}
                step={100}
                value={voicePrefs.vadSilenceMs}
                onChange={(e) => onUpdateVoicePrefs({ vadSilenceMs: Number(e.target.value) })}
                className="w-full accent-blue-500"
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <Label className="text-[11px] text-slate-300">Hands-Free Auto Listen</Label>
              <Switch
                checked={voicePrefs.handsFree}
                onCheckedChange={(checked) => onUpdateVoicePrefs({ handsFree: checked })}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <Label className="text-[11px] text-slate-300">Confirm Transcript First</Label>
              <Switch
                checked={voicePrefs.confirmTranscript}
                onCheckedChange={(checked) => onUpdateVoicePrefs({ confirmTranscript: checked })}
              />
            </div>
          </div>
        </div>
      )}

      {/* Center Stage */}
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-5 overflow-y-auto px-4 py-6 sm:px-8">
        <VoiceOrb state={voiceState} audioLevel={recorder.audioLevel} />

        {/* Detected Language, Source & Live Latency pills */}
        <div className="flex flex-wrap items-center justify-center gap-2 text-[11px]">
          {detectedLangLabel && (
            <span className="rounded-full border border-sky-400/30 bg-sky-500/15 px-2.5 py-0.5 font-medium text-sky-200">
              {detectedLangLabel}
            </span>
          )}
          {sourceBadge && (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-0.5 font-medium text-emerald-300">
              {sourceBadge === "Hybrid RAG" ? (
                <Layers className="h-3 w-3" />
              ) : sourceBadge === "Knowledge RAG" ? (
                <Database className="h-3 w-3" />
              ) : (
                <FileText className="h-3 w-3" />
              )}
              {sourceBadge}
              {citationsCount > 0 ? ` · ${citationsCount} source${citationsCount > 1 ? "s" : ""}` : ""}
            </span>
          )}
          {metrics.sttMs !== undefined && (
            <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 font-mono text-slate-400">
              STT {(metrics.sttMs / 1000).toFixed(2)}s
            </span>
          )}
          {metrics.firstTokenMs !== undefined && (
            <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 font-mono text-slate-400">
              TTFT {(metrics.firstTokenMs / 1000).toFixed(2)}s
            </span>
          )}
          {metrics.firstAudioMs !== undefined && (
            <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 font-mono text-slate-400">
              Audio {(metrics.firstAudioMs / 1000).toFixed(2)}s
            </span>
          )}
        </div>

        {/* Transcript Review / Retry or Live Display */}
        {voiceState === "reviewing_transcript" ? (
          <div className="w-full max-w-xl space-y-3 rounded-2xl border border-white/15 bg-white/5 p-4 backdrop-blur">
            <div className="text-xs font-semibold uppercase tracking-wider text-amber-300">
              Confirm or edit your question
            </div>
            <Textarea
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              rows={3}
              className="resize-none border-white/20 bg-slate-950/70 text-sm text-white"
            />
            <div className="flex items-center justify-end gap-2">
              <Button
                size="sm"
                variant="ghost"
                onClick={beginListening}
                className="text-slate-300 hover:bg-white/10"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Re-record
              </Button>
              <Button
                size="sm"
                onClick={() => submitTranscriptToChat(transcript, lastDetectedLangRef.current)}
                disabled={!transcript.trim()}
              >
                <Send className="h-3.5 w-3.5" />
                Ask Assistant
              </Button>
            </div>
          </div>
        ) : (
          <div className="w-full max-w-2xl space-y-3 text-center">
            {transcript && (
              <p className="rounded-2xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm text-slate-200">
                “{transcript}”
              </p>
            )}
            {assistantText && (
              <div className="max-h-72 w-full overflow-y-auto rounded-2xl border border-white/15 bg-slate-900/80 px-4 py-3.5 text-left shadow-inner backdrop-blur sm:px-5 sm:py-4">
                <MarkdownRenderer content={assistantText} />
              </div>
            )}
            {voiceState === "error" && transcript && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => submitTranscriptToChat(transcript, lastDetectedLangRef.current)}
                className="border-white/20 bg-white/10 text-white hover:bg-white/20"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Retry Last Transcript
              </Button>
            )}
          </div>
        )}

        {errorMsg && (
          <div className="max-w-lg rounded-xl border border-red-400/40 bg-red-500/15 px-4 py-2.5 text-center text-xs text-red-200">
            {errorMsg}
          </div>
        )}
      </div>

      {/* Bottom Controls — clear Stop/Send vs Cancel separation */}
      <div className="border-t border-white/10 bg-slate-950/80 px-4 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
        <div className="mx-auto flex max-w-lg items-center justify-center gap-3 sm:gap-4">
          <Button
            size="icon"
            variant="ghost"
            onClick={handleToggleMute}
            className={cn(
              "h-12 w-12 rounded-full border border-white/15 bg-white/10 text-white hover:bg-white/20",
              isMuted && "border-red-400/50 bg-red-500/20 text-red-200"
            )}
            title={isMuted ? "Unmute microphone" : "Mute microphone"}
          >
            {isMuted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
          </Button>

          {recorder.isRecording ? (
            <>
              <Button
                onClick={handleCancelRecording}
                variant="ghost"
                className="h-12 rounded-full border border-white/15 bg-white/10 px-4 text-xs font-semibold text-slate-200 hover:bg-white/20"
                title="Discard recording"
              >
                Cancel
              </Button>
              <Button
                onClick={handleStopAndSendRecording}
                className="h-14 rounded-full bg-gradient-to-r from-cyan-500 to-blue-600 px-6 text-sm font-semibold text-white shadow-lg hover:opacity-95"
                title="Stop and process recording"
              >
                <Check className="h-5 w-5" />
                Stop &amp; Send ({Math.floor(recorder.durationMs / 1000)}s)
              </Button>
            </>
          ) : voiceState === "speaking" || isBusy || speechQueue.isSpeaking ? (
            <Button
              onClick={handleInterrupt}
              variant="destructive"
              className="h-14 rounded-full px-6 text-sm font-semibold shadow-lg"
            >
              <Square className="h-4 w-4 fill-current" />
              Interrupt
            </Button>
          ) : (
            <Button
              onClick={beginListening}
              disabled={isMuted}
              className="h-14 rounded-full bg-gradient-to-r from-blue-600 to-indigo-600 px-6 text-sm font-semibold text-white shadow-lg hover:opacity-95"
            >
              <Mic className="h-5 w-5" />
              Speak
            </Button>
          )}

          {lastAssistantText && !speechQueue.isSpeaking && !recorder.isRecording && (
            <Button
              size="icon"
              variant="ghost"
              onClick={handleReplay}
              className="h-12 w-12 rounded-full border border-white/15 bg-white/10 text-white hover:bg-white/20"
              title="Replay last answer"
            >
              <Volume2 className="h-5 w-5" />
            </Button>
          )}

          <Button
            size="icon"
            variant="ghost"
            onClick={onClose}
            className="h-12 w-12 rounded-full border border-red-400/30 bg-red-500/20 text-red-200 hover:bg-red-500/35 hover:text-white"
            title="End Voice Conversation"
          >
            <X className="h-5 w-5" />
          </Button>
        </div>
      </div>
    </div>
  );
}
