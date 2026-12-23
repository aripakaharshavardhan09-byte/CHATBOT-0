import { useCallback, useEffect, useRef, useState } from "react";

export interface RecorderOptions {
  enableVad?: boolean;
  vadSilenceMs?: number;
  vadThreshold?: number;
  maxDurationSec?: number;
  onAutoStop?: (blob: Blob, durationMs: number) => void;
  onPermissionDenied?: (message: string) => void;
}

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/mp4",
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return "";
}

export function useVoiceRecorder() {
  const [isRecording, setIsRecording] = useState(false);
  const [isRequestingPermission, setIsRequestingPermission] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const startTimeRef = useRef<number>(0);
  const speechDetectedRef = useRef<boolean>(false);
  const lastVoiceTimeRef = useRef<number>(0);
  const cancelledRef = useRef<boolean>(false);
  const resolveStopRef = useRef<((blob: Blob | null) => void) | null>(null);
  const onAutoStopRef = useRef<RecorderOptions["onAutoStop"]>(undefined);

  const cleanupMedia = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
      audioCtxRef.current.close().catch(() => {});
    }
    audioCtxRef.current = null;
    setAudioLevel(0);
  }, []);

  const stopRecording = useCallback((): Promise<Blob | null> => {
    return new Promise((resolve) => {
      const mr = mediaRecorderRef.current;
      if (!mr || mr.state === "inactive") {
        cleanupMedia();
        setIsRecording(false);
        resolve(null);
        return;
      }
      cancelledRef.current = false;
      resolveStopRef.current = resolve;
      try {
        mr.stop();
      } catch {
        cleanupMedia();
        setIsRecording(false);
        resolveStopRef.current = null;
        resolve(null);
      }
    });
  }, [cleanupMedia]);

  const cancelRecording = useCallback(() => {
    cancelledRef.current = true;
    onAutoStopRef.current = undefined;
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== "inactive") {
      try {
        mr.stop();
      } catch {
        // ignore
      }
    }
    mediaRecorderRef.current = null;
    chunksRef.current = [];
    cleanupMedia();
    setIsRecording(false);
    setDurationMs(0);
    if (resolveStopRef.current) {
      resolveStopRef.current(null);
      resolveStopRef.current = null;
    }
  }, [cleanupMedia]);

  const startRecording = useCallback(
    async (options: RecorderOptions = {}): Promise<boolean> => {
      setError(null);
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        const msg = "Microphone recording is not supported in this browser. Please use HTTPS on Chrome, Edge, Safari, or Firefox.";
        setError(msg);
        options.onPermissionDenied?.(msg);
        return false;
      }
      if (typeof MediaRecorder === "undefined") {
        const msg = "MediaRecorder is not supported in this browser.";
        setError(msg);
        options.onPermissionDenied?.(msg);
        return false;
      }

      cancelRecording();
      setIsRequestingPermission(true);

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
        });
      } catch (err) {
        setIsRequestingPermission(false);
        const name = (err as Error)?.name || "";
        const msg =
          name === "NotAllowedError" || name === "PermissionDeniedError"
            ? "Microphone permission was denied. Please allow microphone access in your browser settings."
            : name === "NotFoundError"
            ? "No microphone device was found."
            : "Could not access microphone. Please check device permissions.";
        setError(msg);
        options.onPermissionDenied?.(msg);
        return false;
      }

      setIsRequestingPermission(false);
      streamRef.current = stream;
      chunksRef.current = [];
      cancelledRef.current = false;
      speechDetectedRef.current = false;
      lastVoiceTimeRef.current = Date.now();
      startTimeRef.current = Date.now();
      onAutoStopRef.current = options.onAutoStop;

      const mimeType = pickSupportedMimeType();
      let mr: MediaRecorder;
      try {
        mr = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      } catch {
        mr = new MediaRecorder(stream);
      }
      mediaRecorderRef.current = mr;

      mr.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      mr.onstop = () => {
        const elapsed = Date.now() - startTimeRef.current;
        const wasCancelled = cancelledRef.current;
        const recordedType = mr.mimeType || mimeType || "audio/webm";
        const blob =
          !wasCancelled && chunksRef.current.length > 0
            ? new Blob(chunksRef.current, { type: recordedType })
            : null;
        chunksRef.current = [];
        mediaRecorderRef.current = null;
        cleanupMedia();
        setIsRecording(false);
        setDurationMs(0);

        if (resolveStopRef.current) {
          const cb = resolveStopRef.current;
          resolveStopRef.current = null;
          cb(blob);
          return;
        }
        if (blob && onAutoStopRef.current) {
          const autoCb = onAutoStopRef.current;
          onAutoStopRef.current = undefined;
          autoCb(blob, elapsed);
        }
      };

      mr.onerror = () => {
        setError("Recording encountered an audio error.");
        cancelRecording();
      };

      mr.start(200);
      setIsRecording(true);

      // Web Audio Analyser for real-time waveform level + automatic speech-end VAD
      const enableVad = Boolean(options.enableVad);
      const vadSilenceMs = options.vadSilenceMs ?? 1350;
      const vadThreshold = options.vadThreshold ?? 0.042;
      const maxDurationMs = (options.maxDurationSec ?? 180) * 1000;

      try {
        const AudioCtx =
          window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.72;
          source.connect(analyser);

          const dataArray = new Uint8Array(analyser.fftSize);
          const tick = () => {
            if (!mediaRecorderRef.current || mediaRecorderRef.current.state === "inactive") {
              return;
            }
            analyser.getByteTimeDomainData(dataArray);
            let sum = 0;
            for (let i = 0; i < dataArray.length; i += 1) {
              const v = (dataArray[i] - 128) / 128;
              sum += v * v;
            }
            const rms = Math.sqrt(sum / dataArray.length);
            const normalized = Math.min(1, rms * 5.2);
            setAudioLevel(normalized);

            const now = Date.now();
            const elapsed = now - startTimeRef.current;

            if (elapsed >= maxDurationMs) {
              stopRecording();
              return;
            }

            if (enableVad) {
              if (rms >= vadThreshold) {
                speechDetectedRef.current = true;
                lastVoiceTimeRef.current = now;
              } else if (
                speechDetectedRef.current &&
                elapsed > 750 &&
                now - lastVoiceTimeRef.current >= vadSilenceMs
              ) {
                // Automatic speech-end detected cleanly!
                stopRecording();
                return;
              }
            }

            rafRef.current = requestAnimationFrame(tick);
          };
          rafRef.current = requestAnimationFrame(tick);
        }
      } catch {
        // Proceed with recording even if Web Audio visualizer isn't available
      }

      timerRef.current = window.setInterval(() => {
        setDurationMs(Date.now() - startTimeRef.current);
      }, 150);

      return true;
    },
    [cancelRecording, cleanupMedia, stopRecording]
  );

  // Privacy guarantee: release mic tracks on unmount
  useEffect(() => {
    return () => {
      cancelRecording();
    };
  }, [cancelRecording]);

  return {
    isRecording,
    isRequestingPermission,
    audioLevel,
    durationMs,
    error,
    setError,
    startRecording,
    stopRecording,
    cancelRecording,
  };
}
