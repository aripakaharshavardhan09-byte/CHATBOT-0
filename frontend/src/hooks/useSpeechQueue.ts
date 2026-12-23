import { useCallback, useEffect, useRef, useState } from "react";
import { synthesizeSpeechAudio } from "@/services/voiceApi";
import {
  detectSpeechLanguage,
  formatTextForSpeech,
  splitIntoSentences,
} from "@/utils/speechFormatter";
import type { VoiceLanguage } from "@/types";

export interface BrowserVoiceInfo {
  hasTelugu: boolean;
  hasEnglish: boolean;
  voices: SpeechSynthesisVoice[];
}

export function getBrowserVoiceInfo(): BrowserVoiceInfo {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return { hasTelugu: false, hasEnglish: false, voices: [] };
  }
  const voices = window.speechSynthesis.getVoices() || [];
  const hasTelugu = voices.some((v) => /^te(-|_|$)/i.test(v.lang));
  const hasEnglish = voices.some((v) => /^en(-|_|$)/i.test(v.lang));
  return { hasTelugu, hasEnglish, voices };
}

function pickBrowserVoice(
  voices: SpeechSynthesisVoice[],
  lang: "en-IN" | "te-IN"
): SpeechSynthesisVoice | null {
  if (lang === "te-IN") {
    return (
      voices.find((v) => v.lang.toLowerCase() === "te-in") ||
      voices.find((v) => /^te(-|_|$)/i.test(v.lang)) ||
      null
    );
  }
  return (
    voices.find((v) => v.lang.toLowerCase() === "en-in") ||
    voices.find((v) => /^en-gb/i.test(v.lang)) ||
    voices.find((v) => /^en(-|_|$)/i.test(v.lang)) ||
    null
  );
}

interface QueueItem {
  text: string;
  language: VoiceLanguage;
  voice?: string;
  speed: number;
  volume: number;
  messageId?: string;
}

export function useSpeechQueue(options?: {
  azureConfigured?: boolean;
  onQueueComplete?: () => void;
  onFirstAudio?: (latencyMs: number) => void;
  onError?: (msg: string) => void;
}) {
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [activeMessageId, setActiveMessageId] = useState<string | null>(null);
  const [activeProvider, setActiveProvider] = useState<"azure" | "browser" | null>(null);
  const [ttsWarning, setTtsWarning] = useState<string | null>(null);

  const queueRef = useRef<QueueItem[]>([]);
  const processingRef = useRef(false);
  const sessionTokenRef = useRef(0);
  const currentAudioRef = useRef<HTMLAudioElement | null>(null);
  const currentAbortRef = useRef<AbortController | null>(null);
  const audioCacheRef = useRef<Map<string, string>>(new Map());
  const firstAudioReportedRef = useRef(false);
  const enqueueTimeRef = useRef(0);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const stopAll = useCallback(() => {
    sessionTokenRef.current += 1;
    queueRef.current = [];
    processingRef.current = false;

    if (currentAbortRef.current) {
      currentAbortRef.current.abort();
      currentAbortRef.current = null;
    }
    if (currentAudioRef.current) {
      try {
        currentAudioRef.current.pause();
        currentAudioRef.current.currentTime = 0;
        currentAudioRef.current.src = "";
      } catch {
        // ignore
      }
      currentAudioRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    setIsSpeaking(false);
    setIsPaused(false);
    setActiveMessageId(null);
  }, []);

  const pause = useCallback(() => {
    if (currentAudioRef.current && !currentAudioRef.current.paused) {
      currentAudioRef.current.pause();
      setIsPaused(true);
    } else if (typeof window !== "undefined" && "speechSynthesis" in window && window.speechSynthesis.speaking) {
      window.speechSynthesis.pause();
      setIsPaused(true);
    }
  }, []);

  const resume = useCallback(() => {
    if (currentAudioRef.current && currentAudioRef.current.paused) {
      currentAudioRef.current.play().catch(() => {});
      setIsPaused(false);
    } else if (typeof window !== "undefined" && "speechSynthesis" in window && window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
      setIsPaused(false);
    }
  }, []);

  const playWithBrowser = useCallback(
    (item: QueueItem, resolvedLang: "en-IN" | "te-IN", token: number): Promise<void> => {
      return new Promise((resolve) => {
        if (typeof window === "undefined" || !("speechSynthesis" in window)) {
          const msg = "Speech playback is not supported in this browser.";
          setTtsWarning(msg);
          optionsRef.current?.onError?.(msg);
          resolve();
          return;
        }

        const info = getBrowserVoiceInfo();
        const chosenVoice = pickBrowserVoice(info.voices, resolvedLang);

        // Honest disclosure: never pretend Telugu voice playback works when no Telugu voice exists
        if (resolvedLang === "te-IN" && !chosenVoice) {
          const msg =
            "No Telugu voice is installed in this browser. Add AZURE_SPEECH_KEY & AZURE_SPEECH_REGION on the server for natural Telugu neural TTS.";
          setTtsWarning(msg);
          optionsRef.current?.onError?.(msg);
          resolve();
          return;
        }

        setActiveProvider("browser");
        const utterance = new SpeechSynthesisUtterance(item.text);
        utterance.lang = chosenVoice?.lang || resolvedLang;
        if (chosenVoice) utterance.voice = chosenVoice;
        utterance.rate = Math.max(0.5, Math.min(2.0, item.speed));
        utterance.volume = Math.max(0, Math.min(1, item.volume));

        utterance.onstart = () => {
          if (token !== sessionTokenRef.current) return;
          if (!firstAudioReportedRef.current && enqueueTimeRef.current > 0) {
            firstAudioReportedRef.current = true;
            optionsRef.current?.onFirstAudio?.(Date.now() - enqueueTimeRef.current);
          }
        };
        utterance.onend = () => resolve();
        utterance.onerror = () => resolve();

        if (token !== sessionTokenRef.current) {
          resolve();
          return;
        }
        window.speechSynthesis.speak(utterance);
      });
    },
    []
  );

  const playNext = useCallback(
    async (token: number) => {
      if (token !== sessionTokenRef.current) return;
      const item = queueRef.current.shift();
      if (!item) {
        processingRef.current = false;
        setIsSpeaking(false);
        setIsPaused(false);
        setActiveMessageId(null);
        optionsRef.current?.onQueueComplete?.();
        return;
      }

      processingRef.current = true;
      setIsSpeaking(true);
      setIsPaused(false);
      if (item.messageId) setActiveMessageId(item.messageId);

      const detected = detectSpeechLanguage(item.text);
      const resolvedLang: "en-IN" | "te-IN" =
        item.language === "auto" ? detected.languageCode : item.language;

      const tryAzure = optionsRef.current?.azureConfigured !== false;
      const cacheKey = `${resolvedLang}|${item.voice || ""}|${item.speed.toFixed(2)}|${item.text}`;

      if (tryAzure) {
        try {
          let objectUrl = audioCacheRef.current.get(cacheKey);
          if (!objectUrl) {
            const ac = new AbortController();
            currentAbortRef.current = ac;
            const res = await synthesizeSpeechAudio({
              text: item.text,
              language: item.language,
              voice: item.voice,
              speed: item.speed,
              signal: ac.signal,
            });
            currentAbortRef.current = null;
            if (token !== sessionTokenRef.current) return;
            objectUrl = URL.createObjectURL(res.blob);
            // Bound cache to ~40 recent sentence clips
            if (audioCacheRef.current.size >= 40) {
              const oldestKey = audioCacheRef.current.keys().next().value;
              if (oldestKey) {
                const oldUrl = audioCacheRef.current.get(oldestKey);
                if (oldUrl) URL.revokeObjectURL(oldUrl);
                audioCacheRef.current.delete(oldestKey);
              }
            }
            audioCacheRef.current.set(cacheKey, objectUrl);
          }

          setActiveProvider("azure");
          setTtsWarning(null);
          const audio = new Audio(objectUrl);
          audio.volume = Math.max(0, Math.min(1, item.volume));
          currentAudioRef.current = audio;

          await new Promise<void>((resolve) => {
            audio.onplay = () => {
              if (!firstAudioReportedRef.current && enqueueTimeRef.current > 0) {
                firstAudioReportedRef.current = true;
                optionsRef.current?.onFirstAudio?.(Date.now() - enqueueTimeRef.current);
              }
            };
            audio.onended = () => resolve();
            audio.onerror = () => resolve();
            audio.play().catch(() => resolve());
          });

          if (currentAudioRef.current === audio) {
            currentAudioRef.current = null;
          }
          if (token === sessionTokenRef.current) {
            playNext(token);
          }
          return;
        } catch (err) {
          if ((err as Error)?.name === "AbortError" || token !== sessionTokenRef.current) {
            return;
          }
          // Gracefully fall back to real browser voices when Azure isn't configured or temporarily fails
          await playWithBrowser(item, resolvedLang, token);
          if (token === sessionTokenRef.current) {
            playNext(token);
          }
          return;
        }
      }

      await playWithBrowser(item, resolvedLang, token);
      if (token === sessionTokenRef.current) {
        playNext(token);
      }
    },
    [playWithBrowser]
  );

  const enqueueSentence = useCallback(
    (
      rawMarkdown: string,
      opts: {
        language?: VoiceLanguage;
        voiceEn?: string;
        voiceTe?: string;
        speed?: number;
        volume?: number;
        messageId?: string;
      } = {}
    ) => {
      const lang = opts.language || "auto";
      const detected = detectSpeechLanguage(rawMarkdown);
      const resolvedLang: "en-IN" | "te-IN" = lang === "auto" ? detected.languageCode : lang;
      const speechText = formatTextForSpeech(rawMarkdown, resolvedLang);
      if (!speechText) return;

      const selectedVoice = resolvedLang === "te-IN" ? opts.voiceTe : opts.voiceEn;
      const pieces = splitIntoSentences(speechText);
      if (pieces.length === 0) return;

      if (!processingRef.current) {
        enqueueTimeRef.current = Date.now();
        firstAudioReportedRef.current = false;
      }

      for (const piece of pieces) {
        queueRef.current.push({
          text: piece,
          language: lang,
          voice: selectedVoice,
          speed: opts.speed ?? 1.0,
          volume: opts.volume ?? 1.0,
          messageId: opts.messageId,
        });
      }

      if (!processingRef.current) {
        playNext(sessionTokenRef.current);
      }
    },
    [playNext]
  );

  const speakFullMessage = useCallback(
    (
      rawMarkdown: string,
      opts: {
        language?: VoiceLanguage;
        voiceEn?: string;
        voiceTe?: string;
        speed?: number;
        volume?: number;
        messageId?: string;
      } = {}
    ) => {
      stopAll();
      setTtsWarning(null);
      enqueueTimeRef.current = Date.now();
      firstAudioReportedRef.current = false;
      enqueueSentence(rawMarkdown, opts);
    },
    [enqueueSentence, stopAll]
  );

  // Clean up cached object URLs on unmount
  useEffect(() => {
    const cache = audioCacheRef.current;
    return () => {
      stopAll();
      for (const url of cache.values()) {
        URL.revokeObjectURL(url);
      }
      cache.clear();
    };
  }, [stopAll]);

  const isActive = useCallback(
    () => processingRef.current || queueRef.current.length > 0,
    []
  );

  return {
    isSpeaking,
    isPaused,
    activeMessageId,
    activeProvider,
    ttsWarning,
    setTtsWarning,
    isActive,
    enqueueSentence,
    speakFullMessage,
    pause,
    resume,
    stopAll,
  };
}
