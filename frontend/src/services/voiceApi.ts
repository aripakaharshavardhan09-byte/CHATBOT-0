import { API_BASE_URL, api, getAccessToken, refreshAccessToken } from "@/services/api";
import type { TranscribeResult, VoiceConfig, VoiceLanguage } from "@/types";

export async function fetchVoiceConfig(): Promise<VoiceConfig> {
  const res = await api.get("/voice/config");
  return res.data.data;
}

export async function transcribeAudioBlob(params: {
  blob: Blob;
  language: VoiceLanguage;
  highAccuracy?: boolean;
  promptHint?: string;
  signal?: AbortSignal;
}): Promise<TranscribeResult> {
  const form = new FormData();
  const ext = params.blob.type.includes("wav")
    ? "wav"
    : params.blob.type.includes("ogg")
    ? "ogg"
    : params.blob.type.includes("mp4")
    ? "m4a"
    : "webm";

  form.append("audio", params.blob, `recording.${ext}`);
  form.append("language", params.language);
  if (params.highAccuracy) form.append("highAccuracy", "true");
  if (params.promptHint) form.append("promptHint", params.promptHint);

  const res = await api.post("/voice/transcribe", form, {
    headers: { "Content-Type": "multipart/form-data" },
    timeout: 45000,
    signal: params.signal,
  });
  return res.data.data;
}

export async function synthesizeSpeechAudio(params: {
  text: string;
  language: VoiceLanguage;
  voice?: string;
  speed?: number;
  signal?: AbortSignal;
}): Promise<{ blob: Blob; provider: string; voiceId: string; languageCode: string; latencyMs: number }> {
  const doFetch = (token: string | null) =>
    fetch(`${API_BASE_URL}/voice/synthesize`, {
      method: "POST",
      credentials: "include",
      signal: params.signal,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        text: params.text,
        language: params.language,
        voice: params.voice,
        speed: params.speed ?? 1.0,
      }),
    });

  let token = getAccessToken();
  let response = await doFetch(token);
  if (response.status === 401) {
    token = await refreshAccessToken();
    if (token) response = await doFetch(token);
  }

  if (!response.ok) {
    let message = `TTS request failed (${response.status})`;
    let code = "TTS_ERROR";
    try {
      const json = await response.json();
      message = json?.error?.message || message;
      code = json?.error?.code || code;
    } catch {
      // ignore
    }
    const err = new Error(message) as Error & { code?: string; status?: number };
    err.code = code;
    err.status = response.status;
    throw err;
  }

  const blob = await response.blob();
  return {
    blob,
    provider: response.headers.get("X-Voice-Provider") || "azure",
    voiceId: response.headers.get("X-Voice-Id") || "",
    languageCode: response.headers.get("X-Voice-Language") || "en-IN",
    latencyMs: Number(response.headers.get("X-TTS-Latency-Ms") || 0),
  };
}

export async function startVoiceSessionApi(params: {
  conversationId?: string | null;
  inputLanguage: VoiceLanguage;
  outputLanguage: VoiceLanguage;
}): Promise<{ id: string }> {
  const res = await api.post("/voice/session", params);
  return res.data.data.session;
}

export async function stopVoiceSessionApi(sessionId: string): Promise<void> {
  await api.post(`/voice/session/${sessionId}/stop`);
}
