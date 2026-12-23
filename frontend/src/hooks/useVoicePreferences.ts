import { useCallback, useEffect, useState } from "react";
import type { VoicePreferences } from "@/types";

const STORAGE_KEY = "chatbot_plus_voice_prefs_v2";

// Automatic language detection is always active — no manual English/Telugu selector!
export const DEFAULT_VOICE_PREFERENCES: VoicePreferences = {
  inputLanguage: "auto",
  outputLanguage: "auto",
  voiceEn: "en-IN-AashiNeural",
  voiceTe: "te-IN-ShrutiNeural",
  speed: 1.0,
  volume: 1.0,
  autoSpeak: false,
  handsFree: true,
  confirmTranscript: false,
  vadSilenceMs: 1900,
  highAccuracyStt: false,
};

function readStored(): VoicePreferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_VOICE_PREFERENCES;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_VOICE_PREFERENCES,
      ...parsed,
      // Always auto-detect spoken & output language from actual utterance
      inputLanguage: "auto",
      outputLanguage: "auto",
    };
  } catch {
    return DEFAULT_VOICE_PREFERENCES;
  }
}

export function useVoicePreferences() {
  const [prefs, setPrefs] = useState<VoicePreferences>(() => readStored());

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage quota errors
    }
  }, [prefs]);

  const updatePrefs = useCallback((patch: Partial<VoicePreferences>) => {
    setPrefs((prev) => ({
      ...prev,
      ...patch,
      inputLanguage: "auto",
      outputLanguage: "auto",
    }));
  }, []);

  const resetPrefs = useCallback(() => {
    setPrefs(DEFAULT_VOICE_PREFERENCES);
  }, []);

  return { prefs, updatePrefs, resetPrefs };
}
