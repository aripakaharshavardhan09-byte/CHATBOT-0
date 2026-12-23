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
  onPlaybackStart?: () => void;
  onPlaybackPause?: () => void;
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
  const actuallyPlayingRef = useRef(false);
  const sessionTokenRef = useRef(0);
  const currentAudioRef = useRef<HTMLAudioElement | null>(null);
  const currentAbortRef = useRef<AbortController | null>(null);
  const watchdogTimerRef = useRef<number | null>(null);
  const audioCacheRef = useRef<Map<string, string>>(new Map());
  const firstAudioReportedRef = useRef(false);
  const enqueueTimeRef = useRef(0);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const clearWatchdog = useCallback(() => {
    if (watchdogTimerRef.current !== null) {
      window.clearTimeout(watchdogTimerRef.current);
      watchdogTimerRef.current = null;
    }
  }, []);

  const stopAll = useCallback(() => {
    sessionTokenRef.current += 1;
    queueRef.current = [];
    processingRef.current = false;
    actuallyPlayingRef.current = false;
    clearWatchdog();

    if (currentAbortRef.current) {
      currentAbortRef.current.abort();
      currentAbortRef.current = null;
    }
    if (currentAudioRef.current) {
      const audio = currentAudioRef.current;
      currentAudioRef.current = null;
      try {
        audio.onplay = null;
        audio.onended = null;
        audio.onpause = null;
        audio.onerror = null;
        audio.pause();
        audio.currentTime = 0;
        audio.src = "";
      } catch {
        // ignore
      }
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
  }, [clearWatchdog]);

  const pause = useCallback(() => {
    if (currentAudioRef.current && !currentAudioRef.current.paused) {
      currentAudioRef.current.pause();
      setIsPaused(true);
      actuallyPlayingRef.current = false;
      optionsRef.current?.onPlaybackPause?.();
    } else if (
      typeof window !== "undefined" &&
      "speechSynthesis" in window &&
      window.speechSynthesis.speaking
    ) {
      window.speechSynthesis.pause();
      setIsPaused(true);
      actuallyPlayingRef.current = false;
      optionsRef.current?.onPlaybackPause?.();
    }
  }, []);

  const resume = useCallback(() => {
    if (currentAudioRef.current && currentAudioRef.current.paused) {
      currentAudioRef.current.play().catch(() => {});
      setIsPaused(false);
      actuallyPlayingRef.current = true;
      optionsRef.current?.onPlaybackStart?.();
    } else if (
      typeof window !== "undefined" &&
      "speechSynthesis" in window &&
      window.speechSynthesis.paused
    ) {
      window.speechSynthesis.resume();
      setIsPaused(false);
      actuallyPlayingRef.current = true;
      optionsRef.current?.onPlaybackStart?.();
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

        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearWatchdog();
          if (token === sessionTokenRef.current) {
            actuallyPlayingRef.current = false;
          }
          resolve();
        };

        setActiveProvider("browser");
        const utterance = new SpeechSynthesisUtterance(item.text);
        utterance.lang = chosenVoice?.lang || resolvedLang;
        if (chosenVoice) utterance.voice = chosenVoice;
        utterance.rate = Math.max(0.5, Math.min(2.0, item.speed));
        utterance.volume = Math.max(0, Math.min(1, item.volume));

        utterance.onstart = () => {
          if (token !== sessionTokenRef.current) {
            try {
              window.speechSynthesis.cancel();
            } catch {
              // ignore
            }
            finish();
            return;
          }
          actuallyPlayingRef.current = true;
          setIsSpeaking(true);
          setIsPaused(false);
          if (item.messageId) setActiveMessageId(item.messageId);
          optionsRef.current?.onPlaybackStart?.();
          if (!firstAudioReportedRef.current && enqueueTimeRef.current > 0) {
            firstAudioReportedRef.current = true;
            optionsRef.current?.onFirstAudio?.(Date.now() - enqueueTimeRef.current);
          }
        };

        utterance.onend = () => finish();
        utterance.onerror = () => finish();

        // Safety watchdog: Chrome speechSynthesis occasionally drops onend on long/backgrounded tabs
        const estimatedMs = Math.max(
          8000,
          Math.min(45000, Math.ceil((item.text.length * 130) / Math.max(0.5, item.speed)))
        );
        clearWatchdog();
        watchdogTimerRef.current = window.setTimeout(finish, estimatedMs);

        if (token !== sessionTokenRef.current) {
          finish();
          return;
        }

        try {
          window.speechSynthesis.speak(utterance);
        } catch {
          finish();
        }
      });
    },
    [clearWatchdog]
  );

  const playNext = useCallback(
    async (token: number) => {
      if (token !== sessionTokenRef.current) return;
      const item = queueRef.current.shift();
      if (!item) {
        processingRef.current = false;
        actuallyPlayingRef.current = false;
        clearWatchdog();
        setIsSpeaking(false);
        setIsPaused(false);
        setActiveMessageId(null);
        optionsRef.current?.onQueueComplete?.();
        return;
      }

      processingRef.current = true;
      if (item.messageId) setActiveMessageId(item.messageId);

      const detected = detectSpeechLanguage(item.text);
      const resolvedLang: "en-IN" | "te-IN" =
        item.language === "auto" ? detected.languageCode : item.language;

      const tryAzure = optionsRef.current?.azureConfigured === true;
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

          if (token !== sessionTokenRef.current) return;
          setActiveProvider("azure");
          setTtsWarning(null);
          const audio = new Audio(objectUrl);
          audio.volume = Math.max(0, Math.min(1, item.volume));
          currentAudioRef.current = audio;

          await new Promise<void>((resolve) => {
            let settled = false;
            const finish = () => {
              if (settled) return;
              settled = true;
              clearWatchdog();
              if (token === sessionTokenRef.current) {
                actuallyPlayingRef.current = false;
              }
              resolve();
            };

            audio.onplay = () => {
              if (token !== sessionTokenRef.current) {
                audio.pause();
                finish();
                return;
              }
              actuallyPlayingRef.current = true;
              setIsSpeaking(true);
              setIsPaused(false);
              if (item.messageId) setActiveMessageId(item.messageId);
              optionsRef.current?.onPlaybackStart?.();
              if (!firstAudioReportedRef.current && enqueueTimeRef.current > 0) {
                firstAudioReportedRef.current = true;
                optionsRef.current?.onFirstAudio?.(Date.now() - enqueueTimeRef.current);
              }
            };
            audio.onpause = () => {
              if (!audio.ended && token === sessionTokenRef.current) {
                actuallyPlayingRef.current = false;
                setIsPaused(true);
                optionsRef.current?.onPlaybackPause?.();
              }
            };
            audio.onended = () => finish();
            audio.onerror = () => finish();

            // Safety watchdog if browser blocks or hangs audio play
            clearWatchdog();
            watchdogTimerRef.current = window.setTimeout(finish, 45000);

            audio.play().catch(() => finish());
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
    [clearWatchdog, playWithBrowser]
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
    () => processingRef.current || queueRef.current.length > 0 || actuallyPlayingRef.current,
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
