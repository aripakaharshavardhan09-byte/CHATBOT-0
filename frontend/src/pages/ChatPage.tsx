import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useOutletContext, useSearchParams } from "react-router-dom";
import { AlertCircle, CheckCircle2, FileText } from "lucide-react";
import { BotMascot } from "@/components/brand/Logo";
import { WelcomeScreen } from "@/components/chat/WelcomeScreen";
import { MessageBubble } from "@/components/chat/MessageBubble";
import { ChatInput } from "@/components/chat/ChatInput";
import { UploadDropzone } from "@/components/documents/UploadDropzone";
import { DocumentPreviewModal } from "@/components/documents/DocumentPreviewModal";
import { VoiceModeOverlay } from "@/components/voice/VoiceModeOverlay";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/context/AuthContext";
import { useChatStream } from "@/hooks/useChatStream";
import { useVoicePreferences } from "@/hooks/useVoicePreferences";
import { useSpeechQueue } from "@/hooks/useSpeechQueue";
import { fetchVoiceConfig } from "@/services/voiceApi";
import { api } from "@/services/api";
import { extractErrorMessage, isProcessingActive } from "@/utils/format";
import type { WorkspaceOutletContext } from "@/layouts/AppLayout";
import type {
  ChatMode,
  Citation,
  ConversationItem,
  DocumentItem,
  MessageItem,
  VoiceConfig,
} from "@/types";

// Instant in-memory chat cache (synced live with NeonDB on every open/send)
const chatHistoryCache = new Map<
  string,
  { conversation: ConversationItem; messages: MessageItem[] }
>();

export function ChatPage() {
  const { user, settings } = useAuth();
  const {
    activeConversationId,
    setActiveConversationId,
    upsertConversation,
    setHeaderTitle,
    setHeaderModeLabel,
    activeModel,
  } = useOutletContext<WorkspaceOutletContext>();

  const [searchParams, setSearchParams] = useSearchParams();
  const convParam = searchParams.get("c");
  const docParam = searchParams.get("doc");
  const kbParam = searchParams.get("kb");
  const modeParam = searchParams.get("mode") as ChatMode | null;

  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [input, setInput] = useState("");
  const [mode, setMode] = useState<ChatMode>(
    modeParam && ["auto", "normal", "document", "knowledge", "hybrid", "mixed"].includes(modeParam)
      ? modeParam
      : user?.preferences?.defaultMode || "auto"
  );
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [selectedKbIds, setSelectedKbIds] = useState<string[]>(kbParam ? [kbParam] : []);
  const [loadingConv, setLoadingConv] = useState(false);
  const [streamStatus, setStreamStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [voiceModeOpen, setVoiceModeOpen] = useState(false);
  const [voiceConfig, setVoiceConfig] = useState<VoiceConfig | null>(null);
  const [pendingVoiceMeta, setPendingVoiceMeta] = useState<{
    transcript: string;
    languageCode: string;
  } | null>(null);
  const [previewState, setPreviewState] = useState<{
    open: boolean;
    documentId: string | null;
    page: number;
  }>({ open: false, documentId: null, page: 1 });

  const { prefs: voicePrefs, updatePrefs: updateVoicePrefs } = useVoicePreferences();
  const { isStreaming, sendStream, stop } = useChatStream();
  const speechQueue = useSpeechQueue({
    azureConfigured: voiceConfig?.tts?.configured === true,
    onError(msg) {
      setError(msg);
    },
  });
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetchVoiceConfig()
      .then((cfg) => setVoiceConfig(cfg))
      .catch(() => {
        // Non-fatal: voice controls degrade gracefully
      });
  }, []);
  // Prevent useEffect([convParam]) from wiping live messages when a brand-new chat gets its URL ?c=<id>
  const skipNextFetchConvIdRef = useRef<string | null>(null);
  const isStreamingRef = useRef(false);
  isStreamingRef.current = isStreaming;

  const loadDocuments = useCallback(async () => {
    try {
      const res = await api.get("/documents", { params: { limit: 100 } });
      setDocuments(res.data?.data?.documents || []);
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    loadDocuments();
  }, [loadDocuments]);

  // Poll any active processing document every 2.5s
  useEffect(() => {
    const hasActive = documents.some((d) => isProcessingActive(d.processingStatus));
    if (!hasActive) return;
    const timer = setInterval(loadDocuments, 2500);
    return () => clearInterval(timer);
  }, [documents, loadDocuments]);

  // Sync URL ?doc=... and ?kb=... for "Start Document Chat" / "Ask in Chat"
  useEffect(() => {
    if (docParam) {
      setSelectedDocIds((prev) => (prev.includes(docParam) ? prev : [...prev, docParam]));
      setMode("document");
    }
    if (kbParam) {
      setSelectedKbIds((prev) => (prev.includes(kbParam) ? prev : [...prev, kbParam]));
      if (modeParam) setMode(modeParam);
      else setMode("knowledge");
    }
  }, [docParam, kbParam, modeParam]);

  // Load messages smoothly when URL conversation ID changes (instant from cache + live NeonDB sync)
  useEffect(() => {
    if (!convParam) {
      // Do not clear messages if a stream is actively creating a new chat right now
      if (isStreamingRef.current) return;
      setActiveConversationId(null);
      setMessages([]);
      setLoadingConv(false);
      setHeaderTitle("New Chat");
      if (!docParam && !kbParam) {
        setSelectedDocIds([]);
        setSelectedKbIds([]);
        setMode(user?.preferences?.defaultMode || "auto");
      }
      return;
    }

    // If this convParam was just assigned mid-stream by onMeta, keep the live streaming messages intact!
    if (skipNextFetchConvIdRef.current === convParam) {
      skipNextFetchConvIdRef.current = null;
      return;
    }

    let active = true;
    setError(null);
    setActiveConversationId(convParam);

    const cached = chatHistoryCache.get(convParam);
    if (cached) {
      setMessages(cached.messages);
      setHeaderTitle(cached.conversation.title);
      setMode(cached.conversation.mode || "normal");
      setSelectedDocIds(cached.conversation.selectedDocumentIds || []);
      setLoadingConv(false);
    } else {
      setMessages([]);
      setLoadingConv(true);
    }

    api
      .get(`/chat/conversations/${convParam}/messages`)
      .then((res) => {
        if (!active) return;
        const conv: ConversationItem | undefined = res.data?.data?.conversation;
        const msgs: MessageItem[] = res.data?.data?.messages || [];
        if (conv) {
          chatHistoryCache.set(convParam, { conversation: conv, messages: msgs });
          setHeaderTitle(conv.title);
          setMode(conv.mode || "normal");
          setSelectedDocIds(conv.selectedDocumentIds || []);
        }
        setMessages(msgs);
      })
      .catch((err) => {
        if (!active) return;
        const status = (err as { response?: { status?: number } })?.response?.status;
        if (status === 404) {
          chatHistoryCache.delete(convParam);
          setActiveConversationId(null);
          setHeaderTitle("New Chat");
          setMessages([]);
          setSearchParams({}, { replace: true });
          return;
        }
        if (!cached) {
          setError(extractErrorMessage(err, "Failed to load conversation."));
        }
      })
      .finally(() => {
        if (active) setLoadingConv(false);
      });

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [convParam]);

  useEffect(() => {
    setHeaderModeLabel(
      mode === "auto"
        ? "Auto Multi-RAG"
        : mode === "document"
        ? "Document RAG"
        : mode === "knowledge"
        ? "Knowledge RAG"
        : mode === "hybrid"
        ? "Hybrid RAG"
        : mode === "mixed"
        ? "Mixed Mode"
        : null
    );
  }, [mode, setHeaderModeLabel]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isStreaming]);

  const selectedDocuments = useMemo(
    () => documents.filter((d) => selectedDocIds.includes(d.id)),
    [documents, selectedDocIds]
  );

  const runChatRequest = useCallback(
    async (
      promptText: string,
      opts?: {
        editMessageId?: string;
        regenerateFromMessageId?: string;
        inputSource?: "text" | "voice";
        detectedLanguage?: string;
      }
    ) => {
      speechQueue.stopAll();
      setError(null);
      setStreamStatus(
        selectedDocIds.length > 0 || mode === "hybrid"
          ? "Searching your sources..."
          : mode === "knowledge"
          ? "Searching your Knowledge Base..."
          : "Thinking..."
      );
      const effectiveMode = mode;

      const tempUserId = opts?.editMessageId || `temp-user-${Date.now()}`;
      const tempAssistantId = `temp-assistant-${Date.now()}`;

      if (!opts?.regenerateFromMessageId && !opts?.editMessageId) {
        setMessages((prev) => [
          ...prev,
          {
            id: tempUserId,
            conversationId: activeConversationId || "",
            role: "user",
            content: promptText,
            mode: effectiveMode,
            model: null,
            citations: [],
            tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
            inputSource: opts?.inputSource || "text",
            detectedLanguage: opts?.detectedLanguage || null,
            createdAt: new Date().toISOString(),
          },
        ]);
      }

      if (opts?.editMessageId) {
        setMessages((prev) => {
          const idx = prev.findIndex((m) => m.id === opts.editMessageId);
          if (idx === -1) return prev;
          const kept = prev.slice(0, idx + 1);
          kept[idx] = { ...kept[idx], content: promptText, isEdited: true };
          return kept;
        });
      }

      if (opts?.regenerateFromMessageId) {
        setMessages((prev) => prev.filter((m) => m.id !== opts.regenerateFromMessageId));
      }

      setMessages((prev) => [
        ...prev,
        {
          id: tempAssistantId,
          conversationId: activeConversationId || "",
          role: "assistant",
          content: "",
          mode: effectiveMode,
          model: activeModel,
          citations: [],
          tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
          createdAt: new Date().toISOString(),
        },
      ]);

      await sendStream(
        {
          conversationId: activeConversationId || undefined,
          message: promptText,
          mode: effectiveMode,
          selectedDocumentIds: selectedDocIds,
          selectedKnowledgeBaseIds: selectedKbIds,
          model: activeModel,
          editMessageId: opts?.editMessageId,
          regenerateFromMessageId: opts?.regenerateFromMessageId,
          inputSource: opts?.inputSource || "text",
          detectedLanguage: opts?.detectedLanguage,
          outputLanguage: voicePrefs.outputLanguage,
        },
        {
          onMeta(meta) {
            upsertConversation(meta.conversation);
            setHeaderTitle(meta.conversation.title);
            if (!activeConversationId && meta.conversation.id) {
              skipNextFetchConvIdRef.current = meta.conversation.id;
              setActiveConversationId(meta.conversation.id);
              setSearchParams({ c: meta.conversation.id }, { replace: true });
            }
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id === tempUserId && meta.userMessage) return meta.userMessage;
                if (m.id === tempAssistantId) {
                  return {
                    ...m,
                    conversationId: meta.conversation.id,
                    citations: meta.citations || [],
                    routeMeta: meta.routeMeta,
                    model: meta.model,
                    mode: meta.mode,
                  };
                }
                return m;
              })
            );
          },
          onStatus(msg) {
            if (msg) setStreamStatus(msg);
          },
          onToken(delta) {
            setStreamStatus(null);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId ? { ...m, content: m.content + delta } : m
              )
            );
          },
          onDone(done) {
            setStreamStatus(null);
            upsertConversation(done.conversation);
            setMessages((prev) => {
              const updated = prev.map((m) =>
                m.id === tempAssistantId ? done.assistantMessage : m
              );
              chatHistoryCache.set(done.conversation.id, {
                conversation: done.conversation,
                messages: updated,
              });
              return updated;
            });
            if (voicePrefs.autoSpeak && done.assistantMessage?.content) {
              speechQueue.speakFullMessage(done.assistantMessage.content, {
                language: voicePrefs.outputLanguage,
                voiceEn: voicePrefs.voiceEn,
                voiceTe: voicePrefs.voiceTe,
                speed: voicePrefs.speed,
                volume: voicePrefs.volume,
                messageId: done.assistantMessage.id,
              });
            }
          },
          onError(errMsg) {
            setStreamStatus(null);
            setError(errMsg);
            setMessages((prev) =>
              prev.filter((m) => !(m.id === tempAssistantId && !m.content))
            );
          },
        }
      );
    },
    [
      activeConversationId,
      activeModel,
      mode,
      selectedDocIds,
      selectedKbIds,
      sendStream,
      setActiveConversationId,
      setHeaderTitle,
      setSearchParams,
      speechQueue,
      upsertConversation,
      voicePrefs.autoSpeak,
      voicePrefs.outputLanguage,
      voicePrefs.speed,
      voicePrefs.voiceEn,
      voicePrefs.voiceTe,
      voicePrefs.volume,
    ]
  );

  const handleSend = async () => {
    const trimmed = input.trim();
    if (!trimmed || isStreaming) return;
    setInput("");
    const voiceMeta = pendingVoiceMeta;
    setPendingVoiceMeta(null);
    await runChatRequest(trimmed, {
      inputSource: voiceMeta ? "voice" : "text",
      detectedLanguage: voiceMeta?.languageCode,
    });
  };

  const handleRegenerate = async (assistantMessageId: string) => {
    if (isStreaming) return;
    const idx = messages.findIndex((m) => m.id === assistantMessageId);
    const precedingUser = [...messages.slice(0, idx)].reverse().find((m) => m.role === "user");
    if (!precedingUser) return;
    await runChatRequest(precedingUser.content, { regenerateFromMessageId: assistantMessageId });
  };

  const handleEditUserMessage = async (messageId: string, newContent: string) => {
    if (isStreaming) return;
    await runChatRequest(newContent, { editMessageId: messageId });
  };

  const handleOpenCitation = (citation: Citation) => {
    if (!citation.documentId) return;
    setPreviewState({
      open: true,
      documentId: citation.documentId,
      page: citation.pageStart || 1,
    });
  };

  const handleFeedback = async (messageId: string, feedback: "up" | "down" | null) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, feedback } : m))
    );
    try {
      await api.post(`/chat/messages/${messageId}/feedback`, { feedback });
    } catch {
      // Non-fatal
    }
  };

  const handleSaveToKnowledgeBase = async (msg: MessageItem): Promise<boolean> => {
    try {
      const idx = messages.findIndex((m) => m.id === msg.id);
      const prevUser = [...messages.slice(0, idx)].reverse().find((m) => m.role === "user");
      const rawTitle = prevUser?.content || msg.content.slice(0, 60);
      const title = rawTitle.replace(/\s+/g, " ").trim().slice(0, 120) || "Saved Answer";
      await api.post("/knowledge/items", {
        title,
        content: msg.content,
        category: "Saved Answers",
        sourceType: "manual",
        tags: msg.inputSource === "voice" ? ["voice", "saved"] : ["saved"],
      });
      return true;
    } catch (err) {
      setError(extractErrorMessage(err, "Could not save answer to Knowledge Base."));
      return false;
    }
  };

  const handleToggleDocument = (docId: string) => {
    setSelectedDocIds((prev) => {
      const next = prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId];
      if (next.length > 0 && mode === "normal") setMode("document");
      if (next.length === 0 && mode === "document") setMode("normal");
      return next;
    });
  };

  const lastAssistantId = [...messages].reverse().find((m) => m.role === "assistant")?.id;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex-1 overflow-y-auto px-3.5 py-4 sm:px-6 sm:py-6">
        {loadingConv ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
            <BotMascot size={56} mode="loading" />
            <span className="text-xs font-medium">Loading conversation...</span>
            <div className="shimmer-track h-1.5 w-40 rounded-full" />
          </div>
        ) : messages.length === 0 ? (
          <WelcomeScreen
            hasSelectedDocs={selectedDocuments.some((d) => d.processingStatus === "completed")}
            onSelectPrompt={(prompt) => {
              setInput(prompt);
            }}
            onUploadClick={() => setUploadModalOpen(true)}
          />
        ) : (
          <div className="mx-auto max-w-4xl space-y-8 px-1 pb-8 sm:px-2">
            {messages.map((msg) => (
              <MessageBubble
                key={msg.id}
                message={msg}
                isStreaming={isStreaming && msg.id === lastAssistantId}
                isLastAssistant={msg.id === lastAssistantId}
                statusMessage={isStreaming && msg.id === lastAssistantId ? streamStatus : null}
                onRegenerate={handleRegenerate}
                onEditUserMessage={handleEditUserMessage}
                onOpenCitation={handleOpenCitation}
                onFeedback={handleFeedback}
                isSpeakingThis={speechQueue.activeMessageId === msg.id && speechQueue.isSpeaking}
                isPausedSpeech={speechQueue.isPaused}
                onSpeak={(m) =>
                  speechQueue.speakFullMessage(m.content, {
                    language: voicePrefs.outputLanguage,
                    voiceEn: voicePrefs.voiceEn,
                    voiceTe: voicePrefs.voiceTe,
                    speed: voicePrefs.speed,
                    volume: voicePrefs.volume,
                    messageId: m.id,
                  })
                }
                onPauseSpeech={speechQueue.pause}
                onResumeSpeech={speechQueue.resume}
                onStopSpeech={speechQueue.stopAll}
                onSaveToKnowledgeBase={handleSaveToKnowledgeBase}
              />
            ))}
          </div>
        )}

        {error && (
          <div className="mx-auto mt-3 flex max-w-4xl items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      <ChatInput
        value={input}
        onChange={setInput}
        onSend={handleSend}
        onStop={stop}
        isStreaming={isStreaming}
        mode={mode}
        onModeChange={setMode}
        selectedDocuments={selectedDocuments}
        availableDocuments={documents}
        onToggleDocument={handleToggleDocument}
        onRemoveDocument={(docId) => handleToggleDocument(docId)}
        onUploadClick={() => setUploadModalOpen(true)}
        voiceEnabled={voiceConfig?.enabled !== false}
        highAccuracyStt={voicePrefs.highAccuracyStt}
        autoSubmitVoice={!voicePrefs.confirmTranscript}
        onOpenVoiceMode={() => {
          speechQueue.stopAll();
          setVoiceModeOpen(true);
        }}
        onVoiceTranscript={(res) => setPendingVoiceMeta(res)}
        onAutoSubmitVoice={async (res) => {
          if (isStreaming) return;
          setPendingVoiceMeta(null);
          await runChatRequest(res.transcript, {
            inputSource: "voice",
            detectedLanguage: res.languageCode,
          });
        }}
      />

      {/* Fullscreen ChatGPT-Style Voice Conversation Mode */}
      <VoiceModeOverlay
        open={voiceModeOpen}
        onClose={() => setVoiceModeOpen(false)}
        voiceConfig={voiceConfig}
        voicePrefs={voicePrefs}
        onUpdateVoicePrefs={updateVoicePrefs}
        conversationId={activeConversationId}
        mode={mode}
        selectedDocumentIds={selectedDocIds}
        selectedKnowledgeBaseIds={selectedKbIds}
        activeModel={activeModel}
        sendStream={sendStream}
        stopStream={stop}
        onChatMeta={(meta) => {
          upsertConversation(meta.conversation);
          setHeaderTitle(meta.conversation.title);
          if (!activeConversationId && meta.conversation.id) {
            skipNextFetchConvIdRef.current = meta.conversation.id;
            setActiveConversationId(meta.conversation.id);
            setSearchParams({ c: meta.conversation.id }, { replace: true });
          }
          if (meta.userMessage) {
            setMessages((prev) =>
              prev.some((m) => m.id === meta.userMessage!.id)
                ? prev
                : [...prev, meta.userMessage!]
            );
          }
        }}
        onChatDone={(done) => {
          upsertConversation(done.conversation);
          setMessages((prev) => {
            const exists = prev.some((m) => m.id === done.assistantMessage.id);
            const updated = exists
              ? prev.map((m) => (m.id === done.assistantMessage.id ? done.assistantMessage : m))
              : [...prev, done.assistantMessage];
            chatHistoryCache.set(done.conversation.id, {
              conversation: done.conversation,
              messages: updated,
            });
            return updated;
          });
        }}
        onChatError={(msg) => setError(msg)}
      />

      {/* Upload & Select Document Modal */}
      <Dialog open={uploadModalOpen} onOpenChange={setUploadModalOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Attach or Upload Documents</DialogTitle>
            <DialogDescription>
              Upload a new PDF or DOCX, or select existing documents from your private library.
            </DialogDescription>
          </DialogHeader>

          <UploadDropzone
            compact
            maxPages={settings?.limits?.maxPages || 200}
            maxSizeMb={settings?.limits?.maxUploadSizeMb || 100}
            onUploaded={(newDocs) => {
              setDocuments((prev) => [...newDocs, ...prev]);
              setSelectedDocIds((prev) => [
                ...new Set([...prev, ...newDocs.map((d) => d.id)]),
              ]);
              setMode("document");
            }}
          />

          <div className="space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Your Library ({documents.length})
            </div>
            {documents.length === 0 ? (
              <p className="rounded-lg border border-dashed py-5 text-center text-xs text-muted-foreground">
                No documents uploaded yet.
              </p>
            ) : (
              <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                {documents.map((doc) => {
                  const selected = selectedDocIds.includes(doc.id);
                  const ready = doc.processingStatus === "completed";
                  return (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => handleToggleDocument(doc.id)}
                      className={`flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                        selected
                          ? "border-primary bg-accent text-accent-foreground"
                          : "bg-card hover:bg-muted/60"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <FileText className="h-4 w-4 shrink-0 text-primary" />
                        <div className="min-w-0">
                          <div className="truncate font-medium">{doc.originalFileName}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {doc.totalPages || 0} pages ·{" "}
                            {ready ? "Ready for RAG" : doc.processingStatus}
                          </div>
                        </div>
                      </div>
                      {selected && (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Citation / Document Page Preview */}
      <DocumentPreviewModal
        documentId={previewState.documentId}
        initialPage={previewState.page}
        open={previewState.open}
        onOpenChange={(open) => setPreviewState((s) => ({ ...s, open }))}
        onReprocessed={loadDocuments}
      />
    </div>
  );
}
