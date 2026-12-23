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
  VoiceLanguage,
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

const LANG_OPTIONS: Array<{ id: VoiceLanguage; label: string }> = [
  { id: "auto", label: "Auto (EN+TE)" },
  { id: "en-IN", label: "English (IN)" },
  { id: "te-IN", label: "తెలుగు (TE)" },
];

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
  const handsFreeRef = useRef(voicePrefs.handsFree);
  handsFreeRef.current = voicePrefs.handsFree;
  const mutedRef = useRef(isMuted);
  mutedRef.current = isMuted;
  const requestStartRef = useRef(0);
  const sttAbortRef = useRef<AbortController | null>(null);
  const activeRunIdRef = useRef(0);

  const recorder = useVoiceRecorder();

  const beginListeningRef = useRef<() => Promise<void>>(async () => {});

  const speechQueue = useSpeechQueue({
    azureConfigured: voiceConfig?.tts?.configured === true,
    onFirstAudio(latencyMs) {
      setMetrics((m) => ({ ...m, firstAudioMs: latencyMs }));
    },
    onQueueComplete() {
      if (!mountedOpenRef.current) return;
      if (handsFreeRef.current && !mutedRef.current) {
        setVoiceState("completed");
        // Short acoustic cushion so speakers stop ringing before mic reopens
        window.setTimeout(() => {
          if (mountedOpenRef.current && handsFreeRef.current && !mutedRef.current) {
            beginListeningRef.current();
          }
        }, 420);
      } else {
        setVoiceState("completed");
      }
    },
    onError(msg) {
      setErrorMsg(msg);
    },
  });

  const submitTranscriptToChat = useCallback(
    async (text: string, detectedLang?: string) => {
      const clean = text.trim();
      if (!clean) {
        setVoiceState("idle");
        return;
      }

      const runId = ++activeRunIdRef.current;
      speechQueue.stopAll();
      setErrorMsg(null);
      setAssistantText("");
      setSourceBadge(null);
      setCitationsCount(0);
      sentenceBufferRef.current = "";
      setVoiceState("processing");
      requestStartRef.current = Date.now();
      let gotFirstToken = false;

      const effectiveOutputLang = voicePrefs.outputLanguage;

      await sendStream(
        {
          conversationId: conversationId || undefined,
          message: clean,
          mode,
          selectedDocumentIds,
          selectedKnowledgeBaseIds,
          model: activeModel,
          inputSource: "voice",
          detectedLanguage: detectedLang || detectSpeechLanguage(clean).languageCode,
          outputLanguage: effectiveOutputLang,
        },
        {
          onMeta(meta) {
            if (runId !== activeRunIdRef.current) return;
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
            setVoiceState("speaking");
            setAssistantText((prev) => prev + delta);
            sentenceBufferRef.current += delta;

            const { ready, remainder } = extractCompletedSentences(sentenceBufferRef.current);
            sentenceBufferRef.current = remainder;
            for (const sentence of ready) {
              speechQueue.enqueueSentence(sentence, {
                language: effectiveOutputLang,
                voiceEn: voicePrefs.voiceEn,
                voiceTe: voicePrefs.voiceTe,
                speed: voicePrefs.speed,
                volume: voicePrefs.volume,
              });
            }
          },
          onDone(done) {
            if (runId !== activeRunIdRef.current) return;
            onChatDone({
              conversation: done.conversation,
              assistantMessage: done.assistantMessage,
            });
            const tail = sentenceBufferRef.current.trim();
            sentenceBufferRef.current = "";
            if (tail) {
              speechQueue.enqueueSentence(tail, {
                language: effectiveOutputLang,
                voiceEn: voicePrefs.voiceEn,
                voiceTe: voicePrefs.voiceTe,
                speed: voicePrefs.speed,
                volume: voicePrefs.volume,
                messageId: done.assistantMessage.id,
              });
            }
            setLastAssistantText(done.assistantMessage.content);
            setCitationsCount(done.assistantMessage.citations?.length || 0);
            // If no speech ended up playing (e.g. missing Telugu voice), return cleanly to completed
            if (!speechQueue.isSpeaking && !tail) {
              setVoiceState("completed");
            }
          },
          onError(msg) {
            if (runId !== activeRunIdRef.current) return;
            setErrorMsg(msg);
            setVoiceState("error");
            onChatError(msg);
          },
        }
      );
    },
    [
      activeModel,
      conversationId,
      mode,
      onChatDone,
      onChatError,
      onChatMeta,
      selectedDocumentIds,
      selectedKnowledgeBaseIds,
      sendStream,
      speechQueue,
      voicePrefs,
    ]
  );

  const handleAudioBlob = useCallback(
    async (blob: Blob) => {
      if (!mountedOpenRef.current) return;
      if (blob.size < 250) {
        setErrorMsg("Didn't catch any audio. Please speak a bit closer to the microphone.");
        setVoiceState("idle");
        return;
      }

      setErrorMsg(null);
      setVoiceState("transcribing");
      const ac = new AbortController();
      sttAbortRef.current = ac;

      try {
        const res = await transcribeAudioBlob({
          blob,
          language: voicePrefs.inputLanguage,
          highAccuracy: voicePrefs.highAccuracyStt,
          signal: ac.signal,
        });
        sttAbortRef.current = null;
        if (!mountedOpenRef.current) return;

        setMetrics((m) => ({ ...m, sttMs: res.latencyMs, modelUsed: res.modelUsed }));
        const label =
          res.scriptMix === "mixed"
            ? "Telugu + English"
            : res.languageCode === "te-IN"
            ? "Telugu (te-IN)"
            : "English (en-IN)";
        setDetectedLangLabel(label);
        setTranscript(res.transcript);

        if (!res.transcript.trim()) {
          setErrorMsg("Could not recognize speech clearly. Please try again.");
          setVoiceState("error");
          return;
        }

        if (voicePrefs.confirmTranscript || res.needsReview || !voicePrefs.handsFree) {
          setVoiceState("reviewing_transcript");
          return;
        }

        await submitTranscriptToChat(res.transcript, res.languageCode);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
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
      voicePrefs.inputLanguage,
    ]
  );

  const beginListening = useCallback(async () => {
    if (!mountedOpenRef.current || mutedRef.current) return;
    speechQueue.stopAll();
    stopStream();
    activeRunIdRef.current += 1;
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
      setVoiceState("recording");
    }
  }, [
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
      setErrorMsg(null);
      setVoiceState("idle");
      setTranscript("");
      setAssistantText("");
      setSourceBadge(null);
      setCitationsCount(0);

      startVoiceSessionApi({
        conversationId,
        inputLanguage: voicePrefs.inputLanguage,
        outputLanguage: voicePrefs.outputLanguage,
      })
        .then((sess) => {
          sessionIdRef.current = sess.id;
        })
        .catch(() => {
          // Non-fatal; direct transcribe + chat still works
        });

      if (!isMuted) {
        beginListening();
      }
    } else {
      mountedOpenRef.current = false;
      activeRunIdRef.current += 1;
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleStopOrSendRecording = async () => {
    const blob = await recorder.stopRecording();
    if (blob) await handleAudioBlob(blob);
  };

  const handleInterrupt = () => {
    activeRunIdRef.current += 1;
    sttAbortRef.current?.abort();
    speechQueue.stopAll();
    stopStream();
    recorder.cancelRecording();
    setVoiceState("interrupted");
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
    setVoiceState("speaking");
    speechQueue.speakFullMessage(lastAssistantText, {
      language: voicePrefs.outputLanguage,
      voiceEn: voicePrefs.voiceEn,
      voiceTe: voicePrefs.voiceTe,
      speed: voicePrefs.speed,
      volume: voicePrefs.volume,
    });
  };

  if (!open) return null;

  const isBusy =
    voiceState === "transcribing" ||
    voiceState === "processing" ||
    voiceState === "searching_knowledge" ||
    voiceState === "generating";

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-slate-950/92 text-slate-50 backdrop-blur-2xl animate-fade-up"
      role="dialog"
      aria-modal="true"
      aria-label="Voice Conversation Mode"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 shadow-lg">
            <Sparkles className="h-4 w-4 text-white" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight">CHATBOT + Voice</div>
            <div className="flex items-center gap-2 text-[11px] text-slate-400">
              <span>{voicePrefs.handsFree ? "Hands-Free" : "Push-to-Talk"}</span>
              <span>·</span>
              <span className="capitalize">{mode === "normal" ? "General AI" : mode} Mode</span>
              {voiceConfig?.tts?.configured ? (
                <span className="text-emerald-400">· Azure Neural TTS</span>
              ) : (
                <span className="text-amber-300">· Browser Voice Fallback</span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden items-center rounded-xl border border-white/10 bg-white/5 p-0.5 sm:flex">
            {LANG_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onUpdateVoicePrefs({ inputLanguage: opt.id })}
                className={cn(
                  "rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors",
                  voicePrefs.inputLanguage === opt.id
                    ? "bg-blue-600 text-white"
                    : "text-slate-300 hover:bg-white/10"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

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
            title="Exit Voice Mode"
          >
            <X className="h-5 w-5" />
          </Button>
        </div>
      </div>

      {/* Quick Settings Drawer */}
      {showQuickSettings && (
        <div className="border-b border-white/10 bg-slate-900/90 px-4 py-3 text-xs sm:px-6">
          <div className="mx-auto grid max-w-3xl grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label className="text-[11px] text-slate-300">Input Language</Label>
              <select
                value={voicePrefs.inputLanguage}
                onChange={(e) =>
                  onUpdateVoicePrefs({ inputLanguage: e.target.value as VoiceLanguage })
                }
                className="h-8 w-full rounded-lg border border-white/15 bg-slate-950 px-2 text-xs text-white"
              >
                <option value="auto">Auto Detect (EN + TE)</option>
                <option value="en-IN">English (India)</option>
                <option value="te-IN">Telugu (India)</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-[11px] text-slate-300">Output Language</Label>
              <select
                value={voicePrefs.outputLanguage}
                onChange={(e) =>
                  onUpdateVoicePrefs({ outputLanguage: e.target.value as VoiceLanguage })
                }
                className="h-8 w-full rounded-lg border border-white/15 bg-slate-950 px-2 text-xs text-white"
              >
                <option value="auto">Auto (Match User)</option>
                <option value="en-IN">English (India)</option>
                <option value="te-IN">Telugu (India)</option>
              </select>
            </div>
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
            <div className="flex items-center justify-between gap-2">
              <Label className="text-[11px] text-slate-300">Hands-Free Auto Listen</Label>
              <Switch
                checked={voicePrefs.handsFree}
                onCheckedChange={(checked) => onUpdateVoicePrefs({ handsFree: checked })}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <Label className="text-[11px] text-slate-300">Confirm Transcript</Label>
              <Switch
                checked={voicePrefs.confirmTranscript}
                onCheckedChange={(checked) => onUpdateVoicePrefs({ confirmTranscript: checked })}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <Label className="text-[11px] text-slate-300">High-Accuracy Whisper v3</Label>
              <Switch
                checked={voicePrefs.highAccuracyStt}
                onCheckedChange={(checked) => onUpdateVoicePrefs({ highAccuracyStt: checked })}
              />
            </div>
          </div>
        </div>
      )}

      {/* Center Stage */}
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-5 overflow-y-auto px-4 py-6 sm:px-8">
        <VoiceOrb state={voiceState} audioLevel={recorder.audioLevel} />

        {/* Mobile language switcher */}
        <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-white/5 p-0.5 sm:hidden">
          {LANG_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onUpdateVoicePrefs({ inputLanguage: opt.id })}
              className={cn(
                "rounded-lg px-2.5 py-1 text-[11px] font-semibold",
                voicePrefs.inputLanguage === opt.id
                  ? "bg-blue-600 text-white"
                  : "text-slate-300"
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* Source & Latency pills */}
        <div className="flex flex-wrap items-center justify-center gap-2 text-[11px]">
          {detectedLangLabel && (
            <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-slate-200">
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

        {/* Transcript Review or Live Display */}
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
                onClick={() => submitTranscriptToChat(transcript)}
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
              <div className="max-h-40 overflow-y-auto rounded-2xl border border-blue-400/20 bg-blue-500/10 px-4 py-3 text-left text-sm leading-relaxed text-slate-100">
                {assistantText}
              </div>
            )}
          </div>
        )}

        {errorMsg && (
          <div className="max-w-lg rounded-xl border border-red-400/40 bg-red-500/15 px-4 py-2.5 text-center text-xs text-red-200">
            {errorMsg}
          </div>
        )}
      </div>

      {/* Bottom Controls */}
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
            <Button
              onClick={handleStopOrSendRecording}
              className="h-14 rounded-full bg-gradient-to-r from-cyan-500 to-blue-600 px-6 text-sm font-semibold text-white shadow-lg hover:opacity-95"
            >
              <Check className="h-5 w-5" />
              Send ({Math.floor(recorder.durationMs / 1000)}s)
            </Button>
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

          {lastAssistantText && !speechQueue.isSpeaking && (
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
