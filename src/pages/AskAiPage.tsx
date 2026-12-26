import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Loader2,
  Lock,
  Mic,
  MicOff,
  Pause,
  Play,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ModuleShell } from '../components/layout/ModuleShell.tsx';
import { ConnectionStatus } from '../components/match/ConnectionStatus.tsx';
import { Button } from '../components/ui/Button.tsx';
import { SurfaceCard } from '../components/ui/Card.tsx';
import { ImageWithFallback } from '../components/ui/ImageWithFallback.tsx';
import { EmptyState, LoadingState } from '../components/ui/StateViews.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { useLiveMatch } from '../hooks/useLiveMatch.ts';
import {
  useSpeechAssistant,
  type VoiceCaptureMode,
  type VoiceStatus,
} from '../hooks/useSpeechAssistant.ts';
import {
  ApiClientError,
  askMatchAiApi,
  type AskHistoryTurn,
} from '../services/api.ts';
import { HERO_IMAGES, type AppPage } from '../types/navigation.ts';

interface AskAiPageProps {
  onNavigate: (page: AppPage) => void;
}

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  source?: 'voice' | 'text';
  matchId: string;
  lastSeq?: number;
  contextSeqs?: number[];
  createdAt: string;
}

const SUGGESTED_QUESTIONS: readonly string[] = [
  'Who is the current top scorer?',
  'How many wickets have fallen?',
  'What is the current run rate?',
  'How many runs were scored in the previous over?',
  'Explain the current match situation.',
  'Summarize the last 6 balls.',
];

function formatSeqContext(lastSeq?: number, contextSeqs?: number[]): string {
  if (contextSeqs && contextSeqs.length > 0) {
    const first = contextSeqs[0];
    const last = contextSeqs[contextSeqs.length - 1];
    if (first === last) return `seq #${first}`;
    return `seq #${first}–#${last}`;
  }
  if (typeof lastSeq === 'number' && lastSeq > 0) {
    return `as of #${lastSeq}`;
  }
  return 'no balls yet';
}

function voiceStatusLabel(params: {
  status: VoiceStatus;
  submitting: boolean;
  recognitionSupported: boolean;
  secureContext: boolean;
}): { text: string; tone: 'neutral' | 'active' | 'warn' | 'error' } {
  if (params.submitting || params.status === 'processing') {
    return { text: 'Processing answer...', tone: 'active' };
  }
  if (!params.recognitionSupported) {
    return { text: 'Voice unsupported — text mode active', tone: 'warn' };
  }
  if (!params.secureContext) {
    return { text: 'HTTPS or localhost required for mic', tone: 'warn' };
  }
  switch (params.status) {
    case 'requesting_permission':
      return { text: 'Requesting microphone access...', tone: 'active' };
    case 'listening':
      return { text: 'Listening — speak your question', tone: 'active' };
    case 'stopped':
      return { text: 'Recording stopped', tone: 'neutral' };
    case 'error':
      return { text: 'Voice error — see message below', tone: 'error' };
    case 'idle':
    default:
      return { text: 'Ready for voice or text', tone: 'neutral' };
  }
}

export function AskAiPage({ onNavigate }: AskAiPageProps) {
  const { isAuthenticated, token, logout } = useAuth();
  const {
    matches,
    activeMatch,
    selectedMatchId,
    setSelectedMatchId,
    loading: matchesLoading,
    connectionState,
    reconnectAttempt,
  } = useLiveMatch({ includeBalls: false });

  const [messages, setMessages] = useState<ChatTurn[]>([]);
  const [questionInput, setQuestionInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [failedQuestion, setFailedQuestion] = useState<string | null>(null);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [captureMode, setCaptureMode] = useState<VoiceCaptureMode>('single');

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  // Synchronous in-flight guard prevents duplicate API calls from rapid voice-end + click events.
  const inFlightRef = useRef(false);
  const messagesRef = useRef<ChatTurn[]>([]);
  const lastSeqRef = useRef<number | undefined>(activeMatch?.lastSeq);

  const activeMatchId = activeMatch?.matchId ?? selectedMatchId ?? 'demo';

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    lastSeqRef.current = activeMatch?.lastSeq;
  }, [activeMatch?.lastSeq]);

  const sendQuestionRef = useRef<
    (rawQuestion: string, appendUserTurn: boolean, source: 'voice' | 'text') => Promise<void>
  >(async () => {});

  const {
    recognitionSupported,
    ttsSupported,
    secureContext,
    voiceStatus,
    listening,
    requestingPermission,
    transcript,
    speechError,
    clearSpeechError,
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
  } = useSpeechAssistant({
    mode: captureMode,
    onTranscript: ({ combined }) => {
      setQuestionInput(combined.slice(0, 500));
    },
    onFinalQuestion: (spokenQuestion) => {
      setQuestionInput(spokenQuestion.slice(0, 500));
      void sendQuestionRef.current(spokenQuestion, true, 'voice');
    },
  });

  const sendQuestion = useCallback(
    async (rawQuestion: string, appendUserTurn: boolean, source: 'voice' | 'text') => {
      const question = rawQuestion.trim();
      if (!question || !token || inFlightRef.current) {
        markProcessingDone();
        return;
      }

      inFlightRef.current = true;
      setSubmitting(true);
      setErrorMsg('');
      setFailedQuestion(null);

      const priorHistory: AskHistoryTurn[] = messagesRef.current.slice(-6).map((m) => ({
        role: m.role,
        text: m.text,
      }));

      if (appendUserTurn) {
        const userTurn: ChatTurn = {
          id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          role: 'user',
          text: question,
          source,
          matchId: activeMatchId,
          createdAt: new Date().toISOString(),
        };
        setMessages((prev) => [...prev, userTurn]);
        setQuestionInput('');
      }

      try {
        const res = await askMatchAiApi(activeMatchId, token, {
          question,
          history: priorHistory,
          lastSeq: lastSeqRef.current,
        });

        const assistantTurn: ChatTurn = {
          id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          role: 'assistant',
          text: res.answer,
          matchId: res.matchId,
          lastSeq: res.lastSeq,
          contextSeqs: res.contextSeqs,
          createdAt: new Date().toISOString(),
        };
        setMessages((prev) => [...prev, assistantTurn]);

        if (autoSpeak && !muted && ttsSupported) {
          speakText(assistantTurn.id, assistantTurn.text);
        }
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 401) {
          logout();
        }
        setErrorMsg(
          error instanceof Error
            ? error.message
            : 'Unable to reach the Match Assistant right now.',
        );
        setFailedQuestion(question);
      } finally {
        inFlightRef.current = false;
        setSubmitting(false);
        markProcessingDone();
      }
    },
    [
      activeMatchId,
      autoSpeak,
      logout,
      markProcessingDone,
      muted,
      speakText,
      token,
      ttsSupported,
    ],
  );

  useEffect(() => {
    sendQuestionRef.current = sendQuestion;
  }, [sendQuestion]);

  // Reset conversation and stop active audio/mic cleanly on match switch.
  useEffect(() => {
    stopListening();
    stopSpeaking();
    setMessages([]);
    setErrorMsg('');
    setFailedQuestion(null);
  }, [activeMatchId, stopListening, stopSpeaking]);

  useEffect(() => {
    if (messages.length > 0 || submitting) {
      threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, submitting]);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (listening) {
      stopListening({ submitCaptured: false });
    }
    void sendQuestion(questionInput, true, 'text');
  };

  const handleRetry = () => {
    if (!failedQuestion) return;
    void sendQuestion(failedQuestion, false, 'text');
  };

  const handleClear = () => {
    stopSpeaking();
    setMessages([]);
    setErrorMsg('');
    setFailedQuestion(null);
  };

  const statusMeta = voiceStatusLabel({
    status: voiceStatus,
    submitting,
    recognitionSupported,
    secureContext,
  });

  const canStartVoice =
    isAuthenticated && recognitionSupported && secureContext && !submitting && !requestingPermission;

  return (
    <ModuleShell
      sectionLabel="Live Match Intelligence"
      title="Voice & AI Match Assistant"
      description="Ask questions by microphone or text grounded strictly in PostgreSQL innings, batting, bowling, and ball-by-ball records, with full speech playback controls."
      endpoint="POST /api/matches/:id/ask"
      onNavigate={onNavigate}
    >
      <div className="grid gap-6 lg:grid-cols-12 lg:items-start">
        <SurfaceCard tone="white" className="overflow-hidden lg:col-span-8">
          {/* Match Context Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-3">
              {matches.length > 1 ? (
                <select
                  aria-label="Select match"
                  value={activeMatchId}
                  onChange={(e) => setSelectedMatchId(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-900 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                >
                  {matches.map((m) => (
                    <option key={m.matchId} value={m.matchId}>
                      {m.name} ({m.matchId})
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-sm font-semibold text-slate-900">
                  {activeMatch?.name ?? `Match: ${activeMatchId}`}
                </span>
              )}

              {activeMatch ? (
                <span className="font-mono text-xs text-slate-600 tabular-nums">
                  {activeMatch.battingTeam} {activeMatch.scoreLabel} ({activeMatch.overs} ov · RR{' '}
                  {activeMatch.runRate.toFixed(2)} · #{activeMatch.lastSeq})
                </span>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {ttsSupported ? (
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-pressed={muted}
                  aria-label={muted ? 'Unmute voice responses' : 'Mute voice responses'}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    muted
                      ? 'bg-red-50 text-red-700 border border-red-200'
                      : 'text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {muted ? (
                    <>
                      <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                      Muted
                    </>
                  ) : (
                    <>
                      <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Sound On
                    </>
                  )}
                </button>
              ) : null}
              {messages.length > 0 ? (
                <button
                  type="button"
                  onClick={handleClear}
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-200 hover:text-slate-900 disabled:opacity-50 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Clear
                </button>
              ) : null}
            </div>
          </div>

          {!isAuthenticated ? (
            <EmptyState
              icon={<Lock className="h-6 w-6" aria-hidden="true" />}
              title="Sign in to use Voice & AI Match Assistant"
              description="Match Assistant queries are authenticated and rate-limited per user. Sign in to speak or type questions grounded in live PostgreSQL match data."
              endpoint="POST /api/matches/:id/ask"
              actionLabel="Sign In"
              onAction={() => onNavigate('auth')}
            />
          ) : matchesLoading && !activeMatch ? (
            <LoadingState label="Loading live match context..." />
          ) : (
            <div className="flex flex-col">
              {/* Dedicated Voice Assistant Control Bar */}
              <div className="border-b border-slate-200 bg-gradient-to-r from-[#0C172B] to-[#112240] px-5 py-4 text-white">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-4">
                    <div className="relative flex shrink-0 items-center justify-center">
                      {listening ? (
                        <span
                          aria-hidden="true"
                          className="absolute inset-0 rounded-full bg-[#FACC15]/35 animate-ping"
                        />
                      ) : null}
                      <button
                        type="button"
                        onClick={() => {
                          if (listening) {
                            stopListening({ submitCaptured: captureMode === 'continuous' });
                          } else {
                            void startListening();
                          }
                        }}
                        disabled={!canStartVoice && !listening}
                        aria-label={
                          listening
                            ? 'Stop recording voice question'
                            : requestingPermission
                              ? 'Requesting microphone permission'
                              : 'Start speaking your question'
                        }
                        aria-pressed={listening}
                        className={`relative z-10 flex h-12 w-12 items-center justify-center rounded-full font-semibold shadow-md transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0C172B] disabled:cursor-not-allowed disabled:opacity-50 ${
                          listening
                            ? 'bg-[#FACC15] text-[#08101E] hover:bg-[#EAB308]'
                            : 'bg-[#2563EB] text-white hover:bg-[#1D4ED8]'
                        }`}
                      >
                        {requestingPermission || submitting ? (
                          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                        ) : listening ? (
                          <MicOff className="h-5 w-5" aria-hidden="true" />
                        ) : (
                          <Mic className="h-5 w-5" aria-hidden="true" />
                        )}
                      </button>
                    </div>

                    <div className="min-w-0">
                      <p
                        className={`text-sm font-semibold ${
                          statusMeta.tone === 'active'
                            ? 'text-[#FACC15]'
                            : statusMeta.tone === 'warn'
                              ? 'text-amber-300'
                              : statusMeta.tone === 'error'
                                ? 'text-red-300'
                                : 'text-white'
                        }`}
                        role="status"
                        aria-live="polite"
                      >
                        {statusMeta.text}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-300 truncate">
                        {listening
                          ? transcript
                            ? `Heard: "${transcript}"`
                            : 'Speak clearly — your question will appear here.'
                          : captureMode === 'single'
                            ? 'Single-question mode: automatically sends when you finish speaking.'
                            : 'Continuous mode: tap Stop when finished to send your question.'}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <div
                      className="inline-flex rounded-lg border border-white/15 bg-black/25 p-0.5 text-[11px]"
                      role="group"
                      aria-label="Voice capture mode"
                    >
                      <button
                        type="button"
                        onClick={() => setCaptureMode('single')}
                        disabled={listening}
                        className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer disabled:opacity-60 ${
                          captureMode === 'single'
                            ? 'bg-[#2563EB] text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        Single
                      </button>
                      <button
                        type="button"
                        onClick={() => setCaptureMode('continuous')}
                        disabled={listening}
                        className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer disabled:opacity-60 ${
                          captureMode === 'continuous'
                            ? 'bg-[#2563EB] text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        Continuous
                      </button>
                    </div>

                    {listening ? (
                      <Button
                        type="button"
                        variant="accent"
                        size="sm"
                        onClick={() =>
                          stopListening({ submitCaptured: captureMode === 'continuous' })
                        }
                      >
                        <Square className="h-3.5 w-3.5" aria-hidden="true" />
                        {captureMode === 'continuous' ? 'Stop & Ask' : 'Stop'}
                      </Button>
                    ) : null}

                    {ttsSupported ? (
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none pl-1">
                        <input
                          type="checkbox"
                          checked={autoSpeak && !muted}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setAutoSpeak(checked);
                            if (checked && muted) toggleMute();
                          }}
                          className="accent-[#FACC15]"
                        />
                        Auto-speak
                      </label>
                    ) : null}
                  </div>
                </div>

                {speechError ? (
                  <div
                    role="alert"
                    className="mt-3 flex items-start justify-between gap-3 rounded-lg border border-amber-400/40 bg-amber-950/60 px-3.5 py-2.5 text-xs text-amber-100"
                  >
                    <span className="inline-flex items-start gap-2">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FACC15]" aria-hidden="true" />
                      <span>{speechError}</span>
                    </span>
                    <button
                      type="button"
                      onClick={clearSpeechError}
                      className="font-semibold text-[#FACC15] hover:underline shrink-0 cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                ) : null}

                {!recognitionSupported ? (
                  <p className="mt-2.5 text-[11px] text-amber-200/90">
                    Browser speech recognition is unavailable here. Use the text input below — AI
                    answers work identically in every browser.
                  </p>
                ) : !ttsSupported ? (
                  <p className="mt-2.5 text-[11px] text-slate-300">
                    Speech playback (SpeechSynthesis) is not supported in this browser; answers are
                    displayed as text.
                  </p>
                ) : null}
              </div>

              {/* Conversation Thread */}
              <div className="min-h-[300px] max-h-[440px] overflow-y-auto px-5 py-6 space-y-4">
                {messages.length === 0 && !submitting ? (
                  <div className="flex flex-col items-center justify-center py-4 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-50 text-[#2563EB]">
                      <Sparkles className="h-6 w-6" aria-hidden="true" />
                    </div>
                    <h2 className="mt-4 font-display text-2xl font-bold text-slate-900">
                      Ask about {activeMatch?.battingTeam ?? 'the live match'}
                    </h2>
                    <p className="mt-1.5 max-w-md text-sm text-slate-600">
                      Tap the microphone button above to speak or choose a quick question below.
                      Answers come strictly from stored PostgreSQL match data.
                    </p>

                    <div className="mt-6 flex flex-wrap justify-center gap-2">
                      {SUGGESTED_QUESTIONS.map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => void sendQuestion(q, true, 'text')}
                          className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:border-[#2563EB] hover:bg-blue-50 hover:text-[#2563EB] cursor-pointer"
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <>
                    {messages.map((msg) => {
                      const isSpeakingThis = speakingId === msg.id;
                      const isPausedThis = isSpeakingThis && isPaused;

                      return (
                        <div
                          key={msg.id}
                          className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                        >
                          <div
                            className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                              msg.role === 'user'
                                ? 'bg-[#2563EB] text-white'
                                : 'border border-slate-200 bg-slate-50 text-slate-900'
                            }`}
                          >
                            {msg.role === 'user' && msg.source === 'voice' ? (
                              <span className="mb-1 inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-blue-100">
                                <Mic className="h-3 w-3" aria-hidden="true" />
                                Spoken question
                              </span>
                            ) : null}
                            <p>{msg.text}</p>

                            {msg.role === 'assistant' ? (
                              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2">
                                <p className="font-mono text-[11px] text-slate-500">
                                  Match: {msg.matchId} ·{' '}
                                  {formatSeqContext(msg.lastSeq, msg.contextSeqs)}
                                </p>

                                {ttsSupported ? (
                                  <div
                                    className="flex flex-wrap items-center gap-1"
                                    role="group"
                                    aria-label="Voice playback controls"
                                  >
                                    {!isSpeakingThis ? (
                                      <button
                                        type="button"
                                        onClick={() => replayText(msg.id, msg.text)}
                                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-[#2563EB] hover:bg-blue-50 cursor-pointer"
                                        aria-label="Play answer audio"
                                      >
                                        <Play className="h-3 w-3" aria-hidden="true" />
                                        Play
                                      </button>
                                    ) : isPausedThis ? (
                                      <button
                                        type="button"
                                        onClick={resumeSpeaking}
                                        className="inline-flex items-center gap-1 rounded-md border border-[#2563EB] bg-blue-50 px-2 py-1 text-[11px] font-semibold text-[#1D4ED8] hover:bg-blue-100 cursor-pointer"
                                        aria-label="Resume answer audio"
                                      >
                                        <Play className="h-3 w-3" aria-hidden="true" />
                                        Resume
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={pauseSpeaking}
                                        className="inline-flex items-center gap-1 rounded-md border border-[#2563EB] bg-blue-50 px-2 py-1 text-[11px] font-semibold text-[#1D4ED8] hover:bg-blue-100 cursor-pointer"
                                        aria-label="Pause answer audio"
                                      >
                                        <Pause className="h-3 w-3" aria-hidden="true" />
                                        Pause
                                      </button>
                                    )}

                                    {isSpeakingThis ? (
                                      <button
                                        type="button"
                                        onClick={stopSpeaking}
                                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-red-600 hover:bg-red-50 cursor-pointer"
                                        aria-label="Stop answer audio"
                                      >
                                        <Square className="h-3 w-3" aria-hidden="true" />
                                        Stop
                                      </button>
                                    ) : null}

                                    <button
                                      type="button"
                                      onClick={() => replayText(msg.id, msg.text)}
                                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
                                      aria-label="Replay answer audio"
                                    >
                                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                                      Replay
                                    </button>
                                  </div>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}

                    {submitting ? (
                      <div className="flex justify-start">
                        <div className="inline-flex items-center gap-2.5 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                          <Loader2
                            className="h-4 w-4 animate-spin text-[#2563EB]"
                            aria-hidden="true"
                          />
                          <span>
                            Analyzing live match data (seq #{activeMatch?.lastSeq ?? 0})...
                          </span>
                        </div>
                      </div>
                    ) : null}
                  </>
                )}

                {errorMsg ? (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                  >
                    <span>{errorMsg}</span>
                    {failedQuestion ? (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={submitting}
                        onClick={handleRetry}
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        Retry
                      </Button>
                    ) : null}
                  </div>
                ) : null}

                <div ref={threadEndRef} />
              </div>

              {/* Text Input Fallback Composer */}
              <form
                onSubmit={handleSubmit}
                className="border-t border-slate-200 bg-white px-5 py-4 space-y-3"
              >
                {messages.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {SUGGESTED_QUESTIONS.slice(0, 4).map((q) => (
                      <button
                        key={q}
                        type="button"
                        disabled={submitting}
                        onClick={() => void sendQuestion(q, true, 'text')}
                        className="rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-[#2563EB] hover:text-[#2563EB] disabled:opacity-50 cursor-pointer"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                ) : null}

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={questionInput}
                    onChange={(e) => setQuestionInput(e.target.value)}
                    disabled={submitting}
                    maxLength={500}
                    placeholder="Type a question or use the microphone button above..."
                    aria-label="Ask a question about the selected live match"
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 disabled:opacity-60"
                  />
                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    disabled={submitting || questionInput.trim().length < 2}
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Send className="h-4 w-4" aria-hidden="true" />
                    )}
                    Ask
                  </Button>
                </div>
              </form>
            </div>
          )}
        </SurfaceCard>

        {/* Live Context Sidebar */}
        <div className="space-y-5 lg:col-span-4">
          <div className="relative min-h-[210px] overflow-hidden rounded-xl border border-white/10">
            <ImageWithFallback
              src={HERO_IMAGES.bowl}
              alt="Aerial view of a glowing international cricket stadium bowl at night"
              className="h-full w-full object-cover"
              fallbackTitle="Match Analytics"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-[#08101E]/95 via-[#08101E]/55 to-transparent"
            />
            <div className="absolute inset-x-0 bottom-0 p-5 space-y-2">
              <ConnectionStatus
                state={connectionState}
                reconnectAttempt={reconnectAttempt}
                onSignInClick={() => onNavigate('auth')}
              />
              <h2 className="font-display text-2xl font-bold text-white">
                {activeMatch ? activeMatch.scoreLabel : '—'}
                {activeMatch ? (
                  <span className="ml-2 font-mono text-sm font-normal text-[#FACC15]">
                    ({activeMatch.overs} ov)
                  </span>
                ) : null}
              </h2>
              <p className="text-xs leading-relaxed text-slate-200">
                {activeMatch
                  ? `${activeMatch.battingTeam} batting · RR ${activeMatch.runRate.toFixed(2)} · Delivery seq #${activeMatch.lastSeq}`
                  : 'Waiting for match data from PostgreSQL.'}
              </p>
            </div>
          </div>

          <SurfaceCard tone="navy" className="p-5 space-y-3">
            <h3 className="font-display text-lg font-bold text-white">
              Grounded in Live Records
            </h3>
            <ul className="space-y-2 text-xs leading-relaxed text-slate-300">
              <li>• Microphone requests permission safely over HTTPS or localhost.</li>
              <li>• Recognized speech sends directly to POST /api/matches/:id/ask.</li>
              <li>• Pulls real innings totals, batting &amp; bowling cards from PostgreSQL.</li>
              <li>• Refuses to guess unavailable facts such as weather, venue, or toss.</li>
            </ul>
          </SurfaceCard>
        </div>
      </div>
    </ModuleShell>
  );
}
