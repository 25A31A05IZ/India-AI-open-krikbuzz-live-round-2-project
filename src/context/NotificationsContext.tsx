import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  deriveNotificationsFromBall,
  shouldDeliverNotification,
  type MatchNotification,
  type NotificationPreferences,
} from '../shared/notificationTypes.ts';
import type { BallEventDTO, ScoreboardDTO } from '../shared/matchTypes.ts';

const PREFS_STORAGE_KEY = 'krikbuzz_notification_prefs_v1';
const MAX_STORED_NOTIFICATIONS = 40;
const TOAST_TTL_MS = 6000;

interface ToastItem {
  notification: MatchNotification;
  expiresAt: number;
}

interface NotificationsContextValue {
  notifications: MatchNotification[];
  unreadCount: number;
  preferences: NotificationPreferences;
  toasts: ToastItem[];
  ingestLiveBall: (params: {
    ball: BallEventDTO;
    scoreboard?: ScoreboardDTO | null;
    replayed?: boolean;
  }) => void;
  updatePreferences: (patch: Partial<NotificationPreferences>) => Promise<void>;
  markAllRead: () => void;
  clearAll: () => void;
  dismissToast: (id: string) => void;
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

function loadPreferences(): NotificationPreferences {
  if (typeof window === 'undefined' || !window.localStorage) {
    return DEFAULT_NOTIFICATION_PREFERENCES;
  }
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_NOTIFICATION_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<NotificationPreferences>;
    return {
      wickets:
        typeof parsed.wickets === 'boolean'
          ? parsed.wickets
          : DEFAULT_NOTIFICATION_PREFERENCES.wickets,
      overComplete:
        typeof parsed.overComplete === 'boolean'
          ? parsed.overComplete
          : DEFAULT_NOTIFICATION_PREFERENCES.overComplete,
      importantEvents:
        typeof parsed.importantEvents === 'boolean'
          ? parsed.importantEvents
          : DEFAULT_NOTIFICATION_PREFERENCES.importantEvents,
      browserAlerts:
        typeof parsed.browserAlerts === 'boolean'
          ? parsed.browserAlerts
          : DEFAULT_NOTIFICATION_PREFERENCES.browserAlerts,
    };
  } catch {
    return DEFAULT_NOTIFICATION_PREFERENCES;
  }
}

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const [notifications, setNotifications] = useState<MatchNotification[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [preferences, setPreferences] = useState<NotificationPreferences>(() =>
    loadPreferences(),
  );

  // Deduplication set prevents duplicate notifications across reconnects / replays.
  const seenIdsRef = useRef<Set<string>>(new Set());
  const lastInningsByMatchRef = useRef<Map<string, number>>(new Map());
  const prefsRef = useRef<NotificationPreferences>(preferences);

  useEffect(() => {
    prefsRef.current = preferences;
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(preferences));
      } catch {
        // Ignore storage errors gracefully.
      }
    }
  }, [preferences]);

  // Periodically remove expired toast alerts.
  useEffect(() => {
    if (toasts.length === 0) return;
    const handle = window.setInterval(() => {
      const now = Date.now();
      setToasts((prev) => prev.filter((item) => item.expiresAt > now));
    }, 500);
    return () => window.clearInterval(handle);
  }, [toasts.length]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.notification.id !== id));
  }, []);

  const ingestLiveBall = useCallback(
    (params: {
      ball: BallEventDTO;
      scoreboard?: ScoreboardDTO | null;
      replayed?: boolean;
    }) => {
      const { ball, scoreboard, replayed } = params;
      const previousInningsNumber =
        lastInningsByMatchRef.current.get(ball.matchId) ?? null;
      lastInningsByMatchRef.current.set(ball.matchId, ball.inningsNumber);

      const derived = deriveNotificationsFromBall({
        ball,
        scoreboard,
        previousInningsNumber,
      });
      if (derived.length === 0) return;

      const fresh: MatchNotification[] = [];
      for (const note of derived) {
        if (seenIdsRef.current.has(note.id)) {
          continue;
        }
        seenIdsRef.current.add(note.id);
        if (!shouldDeliverNotification(note.kind, prefsRef.current)) {
          continue;
        }
        // On reconnect replays, record dedupe key without flooding the user with old popups.
        if (replayed) {
          continue;
        }
        fresh.push(note);
      }

      if (fresh.length === 0) return;

      setNotifications((prev) => [...fresh, ...prev].slice(0, MAX_STORED_NOTIFICATIONS));
      const expiresAt = Date.now() + TOAST_TTL_MS;
      setToasts((prev) =>
        [...fresh.map((notification) => ({ notification, expiresAt })), ...prev].slice(0, 3),
      );

      // Optional native browser notifications when opted in and permitted.
      if (
        prefsRef.current.browserAlerts &&
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted'
      ) {
        for (const note of fresh) {
          try {
            new Notification(note.title, {
              body: note.body,
              tag: note.id,
              icon: '/pwa-192x192.png',
            });
          } catch {
            // Ignore restricted browser notification errors (e.g. iframe policy).
          }
        }
      }
    },
    [],
  );

  const updatePreferences = useCallback(
    async (patch: Partial<NotificationPreferences>) => {
      let nextBrowserAlerts = patch.browserAlerts;
      if (
        nextBrowserAlerts === true &&
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'default'
      ) {
        try {
          const result = await Notification.requestPermission();
          if (result !== 'granted') {
            nextBrowserAlerts = false;
          }
        } catch {
          nextBrowserAlerts = false;
        }
      } else if (
        nextBrowserAlerts === true &&
        (typeof window === 'undefined' ||
          !('Notification' in window) ||
          Notification.permission !== 'granted')
      ) {
        nextBrowserAlerts = false;
      }

      setPreferences((prev) => ({
        ...prev,
        ...patch,
        ...(nextBrowserAlerts !== undefined ? { browserAlerts: nextBrowserAlerts } : {}),
      }));
    },
    [],
  );

  const markAllRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => (n.read ? n : { ...n, read: true })));
  }, []);

  const clearAll = useCallback(() => {
    setNotifications([]);
  }, []);

  const unreadCount = useMemo(
    () => notifications.reduce((sum, n) => sum + (n.read ? 0 : 1), 0),
    [notifications],
  );

  const value = useMemo<NotificationsContextValue>(
    () => ({
      notifications,
      unreadCount,
      preferences,
      toasts,
      ingestLiveBall,
      updatePreferences,
      markAllRead,
      clearAll,
      dismissToast,
    }),
    [
      clearAll,
      dismissToast,
      ingestLiveBall,
      markAllRead,
      notifications,
      preferences,
      toasts,
      unreadCount,
      updatePreferences,
    ],
  );

  return (
    <NotificationsContext.Provider value={value}>
      {children}
    </NotificationsContext.Provider>
  );
}

export function useNotifications(): NotificationsContextValue {
  const ctx = useContext(NotificationsContext);
  if (!ctx) {
    throw new Error('useNotifications must be used within NotificationsProvider');
  }
  return ctx;
}
