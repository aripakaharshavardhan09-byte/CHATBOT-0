import { useCallback, useRef, useState } from "react";
import { API_BASE_URL, getAccessToken, refreshAccessToken } from "@/services/api";
import type { ChatMode, Citation, ConversationItem, MessageItem, RouteMeta } from "@/types";

export interface StreamCallbacks {
  onMeta?: (data: {
    conversation: ConversationItem;
    userMessage: MessageItem | null;
    citations: Citation[];
    retrievalMethod: string | null;
    routeMeta?: RouteMeta;
    model: string;
    mode: ChatMode;
  }) => void;
  onStatus?: (message: string) => void;
  onToken?: (delta: string) => void;
  onDone?: (data: {
    conversation: ConversationItem;
    assistantMessage: MessageItem;
    citations: Citation[];
    routeMeta?: RouteMeta;
    model: string;
  }) => void;
  onError?: (message: string) => void;
}

export interface StreamChatParams {
  conversationId?: string;
  message: string;
  mode: ChatMode;
  selectedDocumentIds: string[];
  selectedKnowledgeBaseIds?: string[];
  model?: string;
  editMessageId?: string;
  regenerateFromMessageId?: string;
  inputSource?: "text" | "voice";
  detectedLanguage?: string;
  outputLanguage?: "auto" | "en-IN" | "te-IN";
}

export function useChatStream() {
  const [isStreaming, setIsStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsStreaming(false);
  }, []);

  const sendStream = useCallback(
    async (params: StreamChatParams, callbacks: StreamCallbacks) => {
      stop();
      const controller = new AbortController();
      abortRef.current = controller;
      setIsStreaming(true);

      const doFetch = async (token: string | null) =>
        fetch(`${API_BASE_URL}/chat`, {
          method: "POST",
          credentials: "include",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ ...params, stream: true }),
        });

      try {
        let token = getAccessToken();
        let response = await doFetch(token);

        if (response.status === 401) {
          token = await refreshAccessToken();
          if (token) {
            response = await doFetch(token);
          }
        }

        if (!response.ok) {
          let errMsg = `Request failed (${response.status})`;
          try {
            const errJson = await response.json();
            errMsg = errJson?.error?.message || errMsg;
          } catch {
            // Keep default
          }
          callbacks.onError?.(errMsg);
          return;
        }

        const reader = response.body?.getReader();
        if (!reader) {
          callbacks.onError?.("Streaming is not supported in this browser.");
          return;
        }

        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const parts = buffer.split("\n\n");
          buffer = parts.pop() || "";

          for (const rawBlock of parts) {
            const lines = rawBlock.split("\n");
            let eventName = "message";
            let dataStr = "";
            for (const line of lines) {
              if (line.startsWith("event:")) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith("data:")) {
                dataStr += line.slice(5).trim();
              }
            }
            if (!dataStr) continue;
            try {
              const payload = JSON.parse(dataStr);
              if (eventName === "meta") {
                callbacks.onMeta?.(payload);
              } else if (eventName === "status") {
                callbacks.onStatus?.(payload.message || "");
              } else if (eventName === "token") {
                callbacks.onToken?.(payload.delta || "");
              } else if (eventName === "done") {
                callbacks.onDone?.(payload);
              } else if (eventName === "error") {
                callbacks.onError?.(payload.message || "Streaming error.");
              }
            } catch {
              // Ignore malformed SSE fragment
            }
          }
        }
      } catch (err) {
        if ((err as Error)?.name === "AbortError") {
          return;
        }
        callbacks.onError?.((err as Error)?.message || "Connection lost while streaming.");
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setIsStreaming(false);
      }
    },
    [stop]
  );

  return { isStreaming, sendStream, stop };
}
