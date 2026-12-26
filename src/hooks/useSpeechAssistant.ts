import { useCallback, useEffect, useRef, useState } from 'react';

export type VoiceStatus =
  | 'idle'
  | 'requesting_permission'
  | 'listening'
  | 'processing'
  | 'stopped'
  | 'error';

export type VoiceCaptureMode = 'single' | 'continuous';

export interface SpeechRecognitionAlternativeLike {
  readonly transcript: string;
}

export interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  readonly 0: SpeechRecognitionAlternativeLike;
}

export interface SpeechRecognitionEventLike {
  readonly resultIndex: number;
  readonly results: ArrayLike<SpeechRecognitionResultLike>;
}

export interface SpeechRecognitionErrorEventLike {
  readonly error: string;
  readonly message?: string;
}

export interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

export function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionConstructor() !== null;
}

export function isSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance !== 'undefined'
  );
}

export function isSecureMicContext(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.isSecureContext) return true;
  const host = window.location?.hostname ?? '';
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

/**
 * Pure helper that accumulates ALL finalized segments plus the active interim segment
 * so multi-phrase spoken questions are never overwritten or truncated.
 */
export function accumulateSpeechResults(
  results: ArrayLike<SpeechRecognitionResultLike>,
): { finalText: string; interimText: string; combined: string; hasFinal: boolean } {
  const finalParts: string[] = [];
  const interimParts: string[] = [];

  for (let i = 0; i < results.length; i += 1) {
    const result = results[i];
    const chunk = result?.[0]?.transcript?.trim() ?? '';
    if (!chunk) continue;
    if (result?.isFinal) {
      finalParts.push(chunk);
    } else {
      interimParts.push(chunk);
    }
  }

  const finalText = finalParts.join(' ').trim();
  const interimText = interimParts.join(' ').trim();
  const combined = [finalText, interimText].filter(Boolean).join(' ').trim();

  return {
    finalText,
    interimText,
    combined,
    hasFinal: finalText.length > 0,
  };
}

export function mapSpeechErrorMessage(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'Microphone permission denied. Allow microphone access in browser settings (and reload if changed), or type your question below.';
    case 'SecurityError':
      return 'Microphone access is blocked by browser security policy. Open this app directly over HTTPS or localhost, or use text input.';
    case 'no-speech':
      return 'No speech detected. Speak clearly after tapping the mic, or type your question below.';
    case 'audio-capture':
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No microphone was found on this device. Connect a microphone or type your question below.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'Microphone is busy or used by another app. Close other apps using the mic and try again.';
    case 'network':
      return 'Speech recognition network error. Check your internet connection or use text input.';
    case 'insecure-context':
      return 'Voice input requires HTTPS or localhost. Please open over a secure connection or type your question below.';
    case 'unsupported':
      return 'Speech recognition is not supported in this browser (use Chrome, Edge, or Safari), or type your question below.';
    default:
      return 'Voice capture ended unexpectedly. Please retry or type your question below.';
  }
}

export interface UseSpeechAssistantOptions {
  mode?: VoiceCaptureMode;
  lang?: string;
  onTranscript?: (transcript: {
    finalText: string;
    interimText: string;
    combined: string;
  }) => void;
  onFinalQuestion?: (question: string) => void;
}

export function useSpeechAssistant(options?: UseSpeechAssistantOptions) {
  const mode: VoiceCaptureMode = options?.mode ?? 'single';
  const lang = options?.lang ?? 'en-US';

  const recognitionSupported = isSpeechRecognitionSupported();
  const ttsSupported = isSpeechSynthesisSupported();
  const secureContext = isSecureMicContext();

  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus>('idle');
  const [transcript, setTranscript] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [speechError, setSpeechError] = useState('');

  // Text-to-speech playback state
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [isPaused, setIsPaused] = useState(false);
  const [muted, setMuted] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const sessionIdRef = useRef(0);
  const latestTranscriptRef = useRef('');
  const submittedSessionRef = useRef<number>(-1);
  const manualStopRef = useRef(false);
  const ttsQueueTimerRef = useRef<number | null>(null);
  const mutedRef = useRef(muted);
  const speakingIdRef = useRef<string | null>(null);

  const onTranscriptRef = useRef(options?.onTranscript);
  const onFinalQuestionRef = useRef(options?.onFinalQuestion);

  useEffect(() => {
    onTranscriptRef.current = options?.onTranscript;
  }, [options?.onTranscript]);

  useEffect(() => {
    onFinalQuestionRef.current = options?.onFinalQuestion;
  }, [options?.onFinalQuestion]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    speakingIdRef.current = speakingId;
  }, [speakingId]);

  const releaseRecognitionInstance = useCallback((abort: boolean) => {
    const active = recognitionRef.current;
    recognitionRef.current = null;
    if (!active) return;
    active.onstart = null;
    active.onresult = null;
    active.onerror = null;
    active.onend = null;
    try {
      if (abort) {
        active.abort();
      } else {
        active.stop();
      }
    } catch {
      // Ignore already-stopped instance errors.
    }
  }, []);

  const stopListening = useCallback(
    (opts?: { submitCaptured?: boolean }) => {
      manualStopRef.current = true;
      const currentSession = sessionIdRef.current;
      const captured = latestTranscriptRef.current.trim();
      releaseRecognitionInstance(false);

      if (
        opts?.submitCaptured &&
        captured.length >= 2 &&
        submittedSessionRef.current !== currentSession
      ) {
        submittedSessionRef.current = currentSession;
        setVoiceStatus('processing');
        onFinalQuestionRef.current?.(captured);
      } else {
        setVoiceStatus('stopped');
      }
      setInterimTranscript('');
    },
    [releaseRecognitionInstance],
  );

  const startListening = useCallback(async () => {
    const Ctor = getSpeechRecognitionConstructor();
    if (!Ctor) {
      setVoiceStatus('error');
      setSpeechError(mapSpeechErrorMessage('unsupported'));
      return;
    }

    if (!isSecureMicContext()) {
      setVoiceStatus('error');
      setSpeechError(mapSpeechErrorMessage('insecure-context'));
      return;
    }

    // Cancel any active TTS so mic doesn't transcribe the assistant's own voice.
    if (isSpeechSynthesisSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore cancel errors.
      }
      setSpeakingId(null);
      setIsPaused(false);
    }

    releaseRecognitionInstance(true);
    sessionIdRef.current += 1;
    const sessionId = sessionIdRef.current;
    manualStopRef.current = false;
    latestTranscriptRef.current = '';
    setTranscript('');
    setInterimTranscript('');
    setSpeechError('');
    setVoiceStatus('requesting_permission');

    // Explicit getUserMedia preflight triggers browser/iframe microphone permission reliably.
    if (navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        // Release hardware tracks immediately so Web Speech API can bind the microphone cleanly.
        for (const track of stream.getTracks()) {
          track.stop();
        }
      } catch (err) {
        if (sessionIdRef.current !== sessionId) return;
        const name = err instanceof Error ? err.name : 'NotAllowedError';
        setVoiceStatus('error');
        setSpeechError(mapSpeechErrorMessage(name));
        return;
      }
    }

    if (sessionIdRef.current !== sessionId) return;

    try {
      const recognition = new Ctor();
      recognition.lang = lang;
      recognition.continuous = mode === 'continuous';
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        if (sessionIdRef.current !== sessionId) return;
        setVoiceStatus('listening');
      };

      recognition.onresult = (event) => {
        if (sessionIdRef.current !== sessionId) return;
        const acc = accumulateSpeechResults(event.results);
        latestTranscriptRef.current = acc.combined;
        setTranscript(acc.combined);
        setInterimTranscript(acc.interimText);
        onTranscriptRef.current?.({
          finalText: acc.finalText,
          interimText: acc.interimText,
          combined: acc.combined,
        });

        // In single-question mode, submit automatically once a final phrase arrives.
        if (
          mode === 'single' &&
          acc.hasFinal &&
          acc.finalText.length >= 2 &&
          submittedSessionRef.current !== sessionId
        ) {
          submittedSessionRef.current = sessionId;
          setVoiceStatus('processing');
          releaseRecognitionInstance(false);
          onFinalQuestionRef.current?.(acc.finalText);
        }
      };

      recognition.onerror = (event) => {
        if (sessionIdRef.current !== sessionId) return;
        releaseRecognitionInstance(true);
        if (event.error === 'aborted' && manualStopRef.current) {
          setVoiceStatus('stopped');
          return;
        }
        setVoiceStatus('error');
        setSpeechError(mapSpeechErrorMessage(event.error));
      };

      recognition.onend = () => {
        if (sessionIdRef.current !== sessionId) return;
        recognitionRef.current = null;
        setInterimTranscript('');

        // If the browser auto-ended with captured speech that hasn't been submitted yet, submit it.
        const captured = latestTranscriptRef.current.trim();
        if (
          !manualStopRef.current &&
          captured.length >= 2 &&
          submittedSessionRef.current !== sessionId
        ) {
          submittedSessionRef.current = sessionId;
          setVoiceStatus('processing');
          onFinalQuestionRef.current?.(captured);
          return;
        }

        if (submittedSessionRef.current === sessionId) {
          return;
        }

        setVoiceStatus((prev) => (prev === 'error' ? 'error' : 'stopped'));
      };

      recognitionRef.current = recognition;
      setVoiceStatus('listening');
      recognition.start();
    } catch (err) {
      if (sessionIdRef.current !== sessionId) return;
      releaseRecognitionInstance(true);
      const name = err instanceof Error ? err.name : 'unknown';
      setVoiceStatus('error');
      setSpeechError(mapSpeechErrorMessage(name));
    }
  }, [lang, mode, releaseRecognitionInstance]);

  const markProcessingDone = useCallback(() => {
    setVoiceStatus((prev) => (prev === 'processing' ? 'idle' : prev));
  }, []);

  const stopSpeaking = useCallback(() => {
    if (ttsQueueTimerRef.current !== null) {
      window.clearTimeout(ttsQueueTimerRef.current);
      ttsQueueTimerRef.current = null;
    }
    if (isSpeechSynthesisSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore cancel errors.
      }
    }
    setSpeakingId(null);
    setIsPaused(false);
  }, []);

  const pauseSpeaking = useCallback(() => {
    if (!isSpeechSynthesisSupported()) return;
    try {
      if (window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
        window.speechSynthesis.pause();
        setIsPaused(true);
      }
    } catch {
      // Ignore pause errors.
    }
  }, []);

  const resumeSpeaking = useCallback(() => {
    if (!isSpeechSynthesisSupported()) return;
    try {
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
        setIsPaused(false);
      }
    } catch {
      // Ignore resume errors.
    }
  }, []);

  const speakText = useCallback(
    (id: string, text: string, opts?: { force?: boolean }) => {
      if (!isSpeechSynthesisSupported() || !text.trim()) return;
      if (mutedRef.current && !opts?.force) return;

      if (ttsQueueTimerRef.current !== null) {
        window.clearTimeout(ttsQueueTimerRef.current);
        ttsQueueTimerRef.current = null;
      }

      const startUtterance = () => {
        try {
          const utterance = new SpeechSynthesisUtterance(text);
          const voices = window.speechSynthesis.getVoices();
          const preferredVoice =
            voices.find((v) => v.lang.toLowerCase() === 'en-in') ??
            voices.find((v) => v.lang.toLowerCase().startsWith('en-us')) ??
            voices.find((v) => v.lang.toLowerCase().startsWith('en-'));
          if (preferredVoice) {
            utterance.voice = preferredVoice;
          }
          utterance.lang = preferredVoice?.lang ?? lang;
          utterance.rate = 1.0;
          utterance.pitch = 1.0;

          utterance.onstart = () => {
            setSpeakingId(id);
            setIsPaused(false);
          };
          utterance.onpause = () => {
            setIsPaused(true);
          };
          utterance.onresume = () => {
            setIsPaused(false);
          };
          utterance.onend = () => {
            if (speakingIdRef.current === id) {
              setSpeakingId(null);
              setIsPaused(false);
            }
          };
          utterance.onerror = () => {
            if (speakingIdRef.current === id) {
              setSpeakingId(null);
              setIsPaused(false);
            }
          };

          setSpeakingId(id);
          setIsPaused(false);
          window.speechSynthesis.speak(utterance);
        } catch {
          setSpeakingId(null);
          setIsPaused(false);
        }
      };

      // Chrome silently drops speak() if called synchronously right after cancel().
      const wasActive =
        window.speechSynthesis.speaking || window.speechSynthesis.pending;
      if (wasActive) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore cancel errors.
        }
        ttsQueueTimerRef.current = window.setTimeout(() => {
          ttsQueueTimerRef.current = null;
          startUtterance();
        }, 60);
      } else {
        startUtterance();
      }
    },
    [lang],
  );

  const replayText = useCallback(
    (id: string, text: string) => {
      speakText(id, text, { force: true });
    },
    [speakText],
  );

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      if (next) {
        stopSpeaking();
      }
      return next;
    });
  }, [stopSpeaking]);

  useEffect(() => {
    return () => {
      sessionIdRef.current += 1;
      releaseRecognitionInstance(true);
      if (ttsQueueTimerRef.current !== null) {
        window.clearTimeout(ttsQueueTimerRef.current);
      }
      if (isSpeechSynthesisSupported()) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore unmount cleanup errors.
        }
      }
    };
  }, [releaseRecognitionInstance]);

  return {
    recognitionSupported,
    ttsSupported,
    secureContext,
    voiceStatus,
    listening: voiceStatus === 'listening',
    requestingPermission: voiceStatus === 'requesting_permission',
    transcript,
    interimTranscript,
    speechError,
    clearSpeechError: () => setSpeechError(''),
    speakingId,
    isPaused,
    muted,
    startListening,
    stopListening,
    markProcessingDone,
    speakText,
    pauseSpeaking,
    resumeSpeaking,
    stopSpeaking,
    replayText,
    toggleMute,
  };
}
