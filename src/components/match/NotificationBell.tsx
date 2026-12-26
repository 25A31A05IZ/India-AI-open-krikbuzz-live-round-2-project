import { useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck, Flame, Trash2, Trophy, X, Zap } from 'lucide-react';
import { useNotifications } from '../../context/NotificationsContext.tsx';
import type { MatchNotificationKind } from '../../shared/notificationTypes.ts';

function kindIcon(kind: MatchNotificationKind) {
  if (kind === 'wicket') return <Flame className="h-4 w-4 text-red-400" aria-hidden="true" />;
  if (kind === 'over_complete') {
    return <CheckCheck className="h-4 w-4 text-[#FACC15]" aria-hidden="true" />;
  }
  if (kind === 'six') return <Zap className="h-4 w-4 text-emerald-400" aria-hidden="true" />;
  return <Trophy className="h-4 w-4 text-[#3B82F6]" aria-hidden="true" />;
}

export function NotificationBell() {
  const {
    notifications,
    unreadCount,
    preferences,
    updatePreferences,
    markAllRead,
    clearAll,
  } = useNotifications();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  const handleToggle = () => {
    const next = !open;
    setOpen(next);
    if (next && unreadCount > 0) {
      markAllRead();
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={open}
        aria-label={`Match notifications (${unreadCount} unread)`}
        className="relative flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-200 transition-colors hover:bg-white/15 hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15]"
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unreadCount > 0 ? (
          <span
            aria-hidden="true"
            className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#FACC15] px-1 font-mono text-[10px] font-bold text-[#08101E]"
          >
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Match notifications and preferences"
          className="fixed left-4 right-4 top-16 z-50 overflow-hidden rounded-xl border border-white/15 bg-[#0C172B] text-slate-100 shadow-2xl sm:absolute sm:left-auto sm:right-0 sm:top-12 sm:w-96"
        >
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <div>
              <h2 className="font-display text-lg font-bold text-white">
                Match Alerts
              </h2>
              <p className="text-[11px] text-slate-400">
                Real-time deduplicated events from WebSocket
              </p>
            </div>
            <div className="flex items-center gap-1">
              {notifications.length > 0 ? (
                <button
                  type="button"
                  onClick={clearAll}
                  aria-label="Clear notifications"
                  className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close notifications"
                className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Notification Preferences */}
          <div className="grid grid-cols-2 gap-2 border-b border-white/10 bg-black/20 px-4 py-3 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={preferences.wickets}
                onChange={(e) => void updatePreferences({ wickets: e.target.checked })}
                className="accent-[#FACC15]"
              />
              <span>Wickets</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={preferences.overComplete}
                onChange={(e) =>
                  void updatePreferences({ overComplete: e.target.checked })
                }
                className="accent-[#FACC15]"
              />
              <span>Over complete</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={preferences.importantEvents}
                onChange={(e) =>
                  void updatePreferences({ importantEvents: e.target.checked })
                }
                className="accent-[#FACC15]"
              />
              <span>Sixes & innings</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={preferences.browserAlerts}
                onChange={(e) =>
                  void updatePreferences({ browserAlerts: e.target.checked })
                }
                className="accent-[#FACC15]"
              />
              <span>Browser push</span>
            </label>
          </div>

          {/* Recent Alerts List */}
          <div className="max-h-72 overflow-y-auto divide-y divide-white/10">
            {notifications.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-slate-400">
                No match alerts yet. Wickets, over completions, sixes, and innings changes
                appear here live.
              </p>
            ) : (
              notifications.map((note) => (
                <div key={note.id} className="flex items-start gap-3 px-4 py-3">
                  <div className="mt-0.5 shrink-0">{kindIcon(note.kind)}</div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-white">{note.title}</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-slate-300">
                      {note.body}
                    </p>
                    <p className="mt-1 font-mono text-[10px] text-slate-500">
                      {note.matchId} · seq #{note.seq} ·{' '}
                      {new Date(note.createdAt).toLocaleTimeString()}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function NotificationToasts() {
  const { toasts, dismissToast } = useNotifications();
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed right-4 top-16 z-40 flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2"
    >
      {toasts.map(({ notification }) => (
        <div
          key={notification.id}
          className="flex items-start gap-3 rounded-xl border border-white/15 bg-[#0C172B]/95 p-3.5 text-slate-100 shadow-2xl backdrop-blur-md"
        >
          <div className="mt-0.5 shrink-0">{kindIcon(notification.kind)}</div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-white">{notification.title}</p>
            <p className="mt-0.5 text-[11px] text-slate-300">{notification.body}</p>
          </div>
          <button
            type="button"
            onClick={() => dismissToast(notification.id)}
            aria-label="Dismiss notification"
            className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
