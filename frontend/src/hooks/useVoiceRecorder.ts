import { useCallback, useEffect, useRef, useState } from "react";

export interface RecorderOptions {
  enableVad?: boolean;
  vadSilenceMs?: number;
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

/**
 * Reliable browser microphone recorder with:
 * - Per-recording session IDs (prevents old `onstop` events from killing a newer recording!)
 * - Adaptive ambient noise-floor calibration for VAD (works on quiet laptop mics & noisy rooms)
 * - Automatic AudioContext.resume() for Chrome/Safari autoplay policies
 * - `mr.requestData()` flush before `mr.stop()` so the final syllable is never clipped
 * - Clean distinction between Stop (finalize & return Blob) vs Cancel (discard)
 * - Brief-pause immunity so mid-sentence breaths don't terminate recording prematurely
 * - Guaranteed mic track teardown on stop, cancel, and unmount
 */
export function useVoiceRecorder() {
  const [isRecording, setIsRecording] = useState(false);
  const [isRequestingPermission, setIsRequestingPermission] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const recordingIdRef = useRef<number>(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const startTimeRef = useRef<number>(0);
  const cancelledIdsRef = useRef<Set<number>>(new Set());
  const resolveStopRef = useRef<{ id: number; resolve: (blob: Blob | null) => void } | null>(null);
  const onAutoStopRef = useRef<{ id: number; cb: RecorderOptions["onAutoStop"] } | null>(null);
  const stoppingRef = useRef<boolean>(false);

  const cleanupMediaForId = useCallback((id: number) => {
    // Only clean up shared refs if this session is still the active one!
    if (id !== recordingIdRef.current) return;

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
      audioCtxRef.current.close().catch(() => {});
    }
    audioCtxRef.current = null;
    stoppingRef.current = false;
    setAudioLevel(0);
  }, []);

  const stopRecording = useCallback((): Promise<Blob | null> => {
    return new Promise((resolve) => {
      const mr = mediaRecorderRef.current;
      const activeId = recordingIdRef.current;
      if (!mr || mr.state === "inactive") {
        cleanupMediaForId(activeId);
        setIsRecording(false);
        setDurationMs(0);
        resolve(null);
        return;
      }

      if (stoppingRef.current && resolveStopRef.current?.id === activeId) {
        // Already stopping — attach resolver cleanly
        const prev = resolveStopRef.current.resolve;
        resolveStopRef.current = {
          id: activeId,
          resolve: (blob) => {
            prev(blob);
            resolve(blob);
          },
        };
        return;
      }

      stoppingRef.current = true;
      resolveStopRef.current = { id: activeId, resolve };

      try {
        // Flush any buffered audio frames before finalizing
        if (mr.state === "recording" && typeof mr.requestData === "function") {
          mr.requestData();
        }
      } catch {
        // ignore if unsupported in current browser state
      }

      try {
        mr.stop();
      } catch {
        cleanupMediaForId(activeId);
        setIsRecording(false);
        setDurationMs(0);
        resolveStopRef.current = null;
        resolve(null);
      }
    });
  }, [cleanupMediaForId]);

  const cancelRecording = useCallback(() => {
    const activeId = recordingIdRef.current;
    cancelledIdsRef.current.add(activeId);
    onAutoStopRef.current = null;
    const mr = mediaRecorderRef.current;
    mediaRecorderRef.current = null;

    if (mr && mr.state !== "inactive") {
      try {
        mr.stop();
      } catch {
        // ignore
      }
    }

    chunksRef.current = [];
    cleanupMediaForId(activeId);
    setIsRecording(false);
    setDurationMs(0);
    setIsRequestingPermission(false);

    if (resolveStopRef.current && resolveStopRef.current.id === activeId) {
      const { resolve } = resolveStopRef.current;
      resolveStopRef.current = null;
      resolve(null);
    }
  }, [cleanupMediaForId]);

  const startRecording = useCallback(
    async (options: RecorderOptions = {}): Promise<boolean> => {
      setError(null);
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        const msg =
          "Microphone recording is not supported in this browser. Please use HTTPS on Chrome, Edge, Safari, or Firefox.";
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

      // Safely cancel any previous active session first
      cancelRecording();
      const myId = ++recordingIdRef.current;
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
        if (myId !== recordingIdRef.current) return false;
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

      // If caller cancelled or started another recording while awaiting permission, release immediately
      if (myId !== recordingIdRef.current || cancelledIdsRef.current.has(myId)) {
        stream.getTracks().forEach((t) => t.stop());
        return false;
      }

      // Monitor unexpected OS/headset mic disconnects cleanly
      stream.getAudioTracks().forEach((track) => {
        track.onended = () => {
          if (myId === recordingIdRef.current && mediaRecorderRef.current?.state === "recording") {
            stopRecording();
          }
        };
      });

      setIsRequestingPermission(false);
      streamRef.current = stream;
      chunksRef.current = [];
      stoppingRef.current = false;
      startTimeRef.current = Date.now();
      onAutoStopRef.current = options.onAutoStop ? { id: myId, cb: options.onAutoStop } : null;

      const mimeType = pickSupportedMimeType();
      let mr: MediaRecorder;
      try {
        mr = mimeType
          ? new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 64000 })
          : new MediaRecorder(stream);
      } catch {
        mr = new MediaRecorder(stream);
      }
      mediaRecorderRef.current = mr;
      const localChunks: BlobPart[] = [];
      chunksRef.current = localChunks;

      mr.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0 && !cancelledIdsRef.current.has(myId)) {
          localChunks.push(ev.data);
        }
      };

      mr.onstop = () => {
        const elapsed = Date.now() - startTimeRef.current;
        const wasCancelled = cancelledIdsRef.current.has(myId);
        cancelledIdsRef.current.delete(myId);

        const recordedType = mr.mimeType || mimeType || "audio/webm";
        const blob =
          !wasCancelled && localChunks.length > 0
            ? new Blob(localChunks, { type: recordedType })
            : null;

        if (myId === recordingIdRef.current) {
          mediaRecorderRef.current = null;
          chunksRef.current = [];
          cleanupMediaForId(myId);
          setIsRecording(false);
          setDurationMs(0);
        }

        if (resolveStopRef.current && resolveStopRef.current.id === myId) {
          const { resolve } = resolveStopRef.current;
          resolveStopRef.current = null;
          onAutoStopRef.current = null;
          resolve(blob);
          return;
        }

        if (blob && onAutoStopRef.current && onAutoStopRef.current.id === myId) {
          const { cb } = onAutoStopRef.current;
          onAutoStopRef.current = null;
          cb?.(blob, elapsed);
        }
      };

      mr.onerror = () => {
        if (myId !== recordingIdRef.current) return;
        setError("Recording encountered an audio error. Please try again.");
        cancelRecording();
      };

      // Use 250ms timeslice for responsive buffering without fragmenting headers excessively
      mr.start(250);
      setIsRecording(true);

      // Web Audio Analyser for real-time waveform + adaptive VAD
      const enableVad = Boolean(options.enableVad);
      const vadSilenceMs = options.vadSilenceMs ?? 1900;
      const maxDurationMs = (options.maxDurationSec ?? 180) * 1000;

      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          if (ctx.state === "suspended") {
            await ctx.resume().catch(() => {});
          }
          if (myId !== recordingIdRef.current) {
            ctx.close().catch(() => {});
            return false;
          }

          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 1024;
          analyser.smoothingTimeConstant = 0.72;
          source.connect(analyser);

          const dataArray = new Uint8Array(analyser.fftSize);
          let noiseSamples = 0;
          let noiseSum = 0;
          let adaptiveThreshold = 0.022;
          let speechFrames = 0;
          let speechStarted = false;
          let lastVoiceTime = Date.now();

          const tick = () => {
            if (myId !== recordingIdRef.current) return;
            const activeMr = mediaRecorderRef.current;
            if (!activeMr || activeMr.state === "inactive") return;

            analyser.getByteTimeDomainData(dataArray);
            let sum = 0;
            for (let i = 0; i < dataArray.length; i += 1) {
              const v = (dataArray[i] - 128) / 128;
              sum += v * v;
            }
            const rms = Math.sqrt(sum / dataArray.length);
            setAudioLevel(Math.min(1, rms * 6.0));

            const now = Date.now();
            const elapsed = now - startTimeRef.current;

            if (elapsed >= maxDurationMs) {
              stopRecording();
              return;
            }

            // Calibrate ambient room noise floor during the first ~300ms
            if (elapsed < 300) {
              noiseSum += rms;
              noiseSamples += 1;
              const avgNoise = noiseSum / noiseSamples;
              adaptiveThreshold = Math.max(0.014, Math.min(0.055, avgNoise * 2.8));
            } else if (enableVad) {
              if (rms >= adaptiveThreshold) {
                speechFrames += 1;
                // Require ~2 consecutive speech frames to avoid clicks/coughs triggering VAD
                if (speechFrames >= 2) {
                  speechStarted = true;
                  lastVoiceTime = now;
                }
              } else {
                speechFrames = 0;
              }

              // Wait at least 950ms total + full silence window so mid-sentence pauses aren't clipped
              if (speechStarted && elapsed > 950 && now - lastVoiceTime >= vadSilenceMs) {
                // Finalize recording cleanly via onAutoStop (NOT resolveStopRef!)
                if (!stoppingRef.current && activeMr.state === "recording") {
                  stoppingRef.current = true;
                  try {
                    if (typeof activeMr.requestData === "function") activeMr.requestData();
                  } catch {
                    // ignore
                  }
                  try {
                    activeMr.stop();
                  } catch {
                    // ignore
                  }
                }
                return;
              }
            }

            rafRef.current = requestAnimationFrame(tick);
          };
          rafRef.current = requestAnimationFrame(tick);
        }
      } catch {
        // Proceed with recording cleanly even if Web Audio analyser isn't available
      }

      timerRef.current = window.setInterval(() => {
        if (myId === recordingIdRef.current) {
          setDurationMs(Date.now() - startTimeRef.current);
        }
      }, 150);

      return true;
    },
    [cancelRecording, cleanupMediaForId, stopRecording]
  );

  // Release mic tracks immediately on unmount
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
