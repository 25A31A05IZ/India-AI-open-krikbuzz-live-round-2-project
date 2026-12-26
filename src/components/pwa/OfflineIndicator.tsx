import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../../hooks/useOnlineStatus.ts';
import { loadOfflineScorecard } from '../../utils/offlineScorecard.ts';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  const cached = loadOfflineScorecard();
  const syncedText = cached
    ? new Date(cached.syncedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-16 left-4 right-4 z-50 flex items-center justify-between gap-3 rounded-lg border border-amber-400/50 bg-amber-950/95 px-4 py-2.5 text-xs font-medium text-amber-100 shadow-xl backdrop-blur-sm sm:bottom-4 sm:right-auto sm:max-w-md"
    >
      <span className="inline-flex items-center gap-2">
        <WifiOff className="h-4 w-4 shrink-0 text-[#FACC15]" aria-hidden="true" />
        <span>
          <strong className="font-semibold text-white">Offline Mode</strong>
          {syncedText
            ? ` — Showing cached scorecard from ${syncedText}. Auto-syncs when back online.`
            : ' — Reconnecting when internet returns.'}
        </span>
      </span>
    </div>
  );
}
