import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { useNotifications } from '../context/NotificationsContext.tsx';
import { fetchBallsSinceApi, fetchMatchesApi } from '../services/api.ts';
import type { ChatMessageDTO, WsChatMessage } from '../shared/chatTypes.ts';
import type { BallEventDTO, ScoreboardDTO } from '../shared/matchTypes.ts';
import { loadOfflineScorecard, saveOfflineScorecard } from '../utils/offlineScorecard.ts';
import { useOnlineStatus } from './useOnlineStatus.ts';

export type ConnectionState =
  | 'auth_required'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected';

interface WsIncomingBall {
  type: 'ball';
  seq: number;
  ball: BallEventDTO;
  scoreboard?: ScoreboardDTO;
  persistedAt?: number;
  replayed?: boolean;
}

interface WsReplayComplete {
  type: 'replay_complete';
  matchId: string;
  lastSeq: number;
  replayedCount: number;
  scoreboard?: ScoreboardDTO | null;
}

interface WsPong {
  type: 'pong';
  ts: number;
}

type WsFrame =
  | WsIncomingBall
  | WsReplayComplete
  | WsPong
  | WsChatMessage
  | { type: 'error'; error?: string };

export interface UseLiveMatchOptions {
  matchId?: string;
  includeBalls?: boolean;
  onChatMessage?: (message: ChatMessageDTO) => void;
}

function buildWsUrl(matchId: string, since: number, token: string): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const params = new URLSearchParams({
    matchId,
    since: String(Math.max(0, Math.floor(since))),
    token,
  });
  return `${protocol}//${window.location.host}/ws?${params.toString()}`;
}

export function useLiveMatch({
  matchId = 'demo',
  includeBalls = true,
  onChatMessage,
}: UseLiveMatchOptions = {}) {
  const { token, isAuthenticated } = useAuth();
  const { ingestLiveBall } = useNotifications();
  const isOnline = useOnlineStatus();
  const onChatMessageRef = useRef<UseLiveMatchOptions['onChatMessage']>(onChatMessage);
  useEffect(() => {
    onChatMessageRef.current = onChatMessage;
  }, [onChatMessage]);

  const [matches, setMatches] = useState<ScoreboardDTO[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState<string>(matchId);
  const [balls, setBalls] = useState<BallEventDTO[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [isOfflineSnapshot, setIsOfflineSnapshot] = useState<boolean>(false);
  const [connectionState, setConnectionState] = useState<ConnectionState>(
    token ? 'connecting' : 'auth_required',
  );
  const [reconnectAttempt, setReconnectAttempt] = useState<number>(0);

  const lastSeqRef = useRef<number>(0);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const unmountedRef = useRef<boolean>(false);
  const attemptRef = useRef<number>(0);

  const mergeBall = useCallback((ball: BallEventDTO) => {
    setBalls((prev) => {
      if (prev.some((existing) => existing.seq === ball.seq)) {
        return prev;
      }
      const next = [...prev, ball].sort((a, b) => a.seq - b.seq);
      const newest = next[next.length - 1];
      if (newest && newest.seq > lastSeqRef.current) {
        lastSeqRef.current = newest.seq;
      }
      return next;
    });
  }, []);

  const applyScoreboard = useCallback((scoreboard: ScoreboardDTO) => {
    setMatches((prev) => {
      const exists = prev.some((m) => m.matchId === scoreboard.matchId);
      if (!exists) return [...prev, scoreboard];
      return prev.map((m) => (m.matchId === scoreboard.matchId ? scoreboard : m));
    });
  }, []);

  const loadInitialSnapshot = useCallback(async () => {
    try {
      const matchesRes = await fetchMatchesApi();
      if (unmountedRef.current) return;

      const now = new Date();
      setMatches(matchesRes.matches);
      setIsOfflineSnapshot(false);
      saveOfflineScorecard(matchesRes.matches, now);

      const activeId =
        matchesRes.matches.some((m) => m.matchId === selectedMatchId)
          ? selectedMatchId
          : matchesRes.matches[0]?.matchId;

      if (!activeId) {
        setBalls([]);
        lastSeqRef.current = 0;
        setError('');
        setLastSyncedAt(now);
        return;
      }

      if (activeId !== selectedMatchId) {
        setSelectedMatchId(activeId);
      }

      if (includeBalls && !token) {
        const ballsRes = await fetchBallsSinceApi(activeId, 0, 200);
        if (unmountedRef.current) return;
        setBalls(ballsRes.balls);
        const newest = ballsRes.balls[ballsRes.balls.length - 1];
        lastSeqRef.current = newest ? newest.seq : 0;
      }

      setError('');
      setLastSyncedAt(now);
    } catch (err) {
      if (unmountedRef.current) return;
      const cached = loadOfflineScorecard();
      if (cached && cached.matches.length > 0) {
        setMatches(cached.matches);
        setLastSyncedAt(new Date(cached.syncedAt));
        setIsOfflineSnapshot(true);
        setError('');
      } else {
        setError(
          err instanceof Error ? err.message : 'Unable to fetch initial match snapshot.',
        );
      }
    } finally {
      if (!unmountedRef.current) {
        setLoading(false);
      }
    }
  }, [includeBalls, selectedMatchId, token]);

  const cleanupTimersAndSocket = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (pingTimerRef.current !== null) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    if (wsRef.current) {
      const socket = wsRef.current;
      wsRef.current = null;
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try {
        socket.close(1000, 'Client cleanup');
      } catch {
        // Ignore close errors.
      }
    }
  }, []);

  const connectWebSocket = useCallback(
    (isReconnect: boolean) => {
      if (!token || !isAuthenticated || !selectedMatchId || unmountedRef.current) {
        return;
      }

      cleanupTimersAndSocket();
      setConnectionState(isReconnect ? 'reconnecting' : 'connecting');

      const ws = new WebSocket(buildWsUrl(selectedMatchId, lastSeqRef.current, token));
      wsRef.current = ws;

      ws.onopen = () => {
        if (unmountedRef.current || wsRef.current !== ws) return;
        attemptRef.current = 0;
        setReconnectAttempt(0);
        setConnectionState('connected');
        setError('');

        pingTimerRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 20000);
      };

      ws.onmessage = (event) => {
        if (unmountedRef.current || wsRef.current !== ws) return;
        try {
          const frame = JSON.parse(String(event.data)) as WsFrame;
          if (frame.type === 'ball') {
            if (frame.seq > lastSeqRef.current) {
              lastSeqRef.current = frame.seq;
            }
            mergeBall(frame.ball);
            if (frame.scoreboard) {
              applyScoreboard(frame.scoreboard);
              setMatches((prev) => {
                const updated = prev.some((m) => m.matchId === frame.scoreboard!.matchId)
                  ? prev.map((m) =>
                      m.matchId === frame.scoreboard!.matchId ? frame.scoreboard! : m,
                    )
                  : [...prev, frame.scoreboard!];
                saveOfflineScorecard(updated, new Date());
                return updated;
              });
            }
            ingestLiveBall({
              ball: frame.ball,
              scoreboard: frame.scoreboard,
              replayed: Boolean(frame.replayed),
            });
            setIsOfflineSnapshot(false);
            setLastSyncedAt(new Date());
          } else if (frame.type === 'replay_complete') {
            if (frame.lastSeq > lastSeqRef.current) {
              lastSeqRef.current = frame.lastSeq;
            }
            if (frame.scoreboard) {
              applyScoreboard(frame.scoreboard);
            }
            setLastSyncedAt(new Date());
          } else if (frame.type === 'chat') {
            if (frame.matchId === selectedMatchId) {
              onChatMessageRef.current?.(frame.message);
            }
          } else if (frame.type === 'error' && frame.error) {
            setError(frame.error);
          }
        } catch {
          // Ignore malformed incoming frame safely.
        }
      };

      ws.onerror = () => {
        if (unmountedRef.current || wsRef.current !== ws) return;
        setError('WebSocket connection interrupted. Attempting to reconnect...');
      };

      ws.onclose = (event) => {
        if (pingTimerRef.current !== null) {
          window.clearInterval(pingTimerRef.current);
          pingTimerRef.current = null;
        }
        if (unmountedRef.current || wsRef.current !== ws) return;
        wsRef.current = null;

        // Do not endlessly retry normal close or unauthorized rejection.
        if (event.code === 1000) {
          setConnectionState('disconnected');
          return;
        }

        const nextAttempt = attemptRef.current + 1;
        attemptRef.current = nextAttempt;
        setReconnectAttempt(nextAttempt);
        setConnectionState('reconnecting');

        const baseDelay = Math.min(15000, 500 * 2 ** (nextAttempt - 1));
        const jitter = Math.floor(Math.random() * 250);
        reconnectTimerRef.current = window.setTimeout(() => {
          connectWebSocket(true);
        }, baseDelay + jitter);
      };
    },
    [applyScoreboard, cleanupTimersAndSocket, ingestLiveBall, isAuthenticated, mergeBall, selectedMatchId, token],
  );

  // Initial HTTP snapshot for immediate UI render on mount / match switch.
  useEffect(() => {
    unmountedRef.current = false;
    lastSeqRef.current = 0;
    setBalls([]);
    setLoading(true);
    void loadInitialSnapshot();

    return () => {
      unmountedRef.current = true;
    };
  }, [selectedMatchId, includeBalls]);

  // Automatically re-sync live state when internet connectivity returns.
  useEffect(() => {
    if (!isOnline) {
      setIsOfflineSnapshot(true);
      return;
    }
    if (isOfflineSnapshot) {
      void loadInitialSnapshot();
      if (isAuthenticated && token && connectionState !== 'connected') {
        connectWebSocket(true);
      }
    }
  }, [isOnline]);

  // Real WebSocket lifecycle (replaces polling whenever user holds a valid JWT).
  useEffect(() => {
    if (!isAuthenticated || !token) {
      cleanupTimersAndSocket();
      setConnectionState('auth_required');
      return;
    }

    connectWebSocket(false);

    return () => {
      cleanupTimersAndSocket();
    };
  }, [isAuthenticated, token, selectedMatchId, connectWebSocket, cleanupTimersAndSocket]);

  const activeMatch =
    matches.find((m) => m.matchId === selectedMatchId) ?? matches[0] ?? null;

  const manualRefresh = useCallback(async () => {
    await loadInitialSnapshot();
    if (isAuthenticated && token && connectionState !== 'connected') {
      connectWebSocket(true);
    }
  }, [connectWebSocket, connectionState, isAuthenticated, loadInitialSnapshot, token]);

  return {
    matches,
    activeMatch,
    selectedMatchId,
    setSelectedMatchId,
    balls,
    loading,
    error,
    lastSyncedAt,
    isOnline,
    isOfflineSnapshot,
    connectionState,
    reconnectAttempt,
    lastSeq: lastSeqRef.current,
    refresh: manualRefresh,
  };
}
