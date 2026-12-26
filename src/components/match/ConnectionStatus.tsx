import type { ConnectionState } from '../../hooks/useLiveMatch.ts';

interface ConnectionStatusProps {
  state: ConnectionState;
  reconnectAttempt?: number;
  onSignInClick?: () => void;
}

export function ConnectionStatus({
  state,
  reconnectAttempt = 0,
  onSignInClick,
}: ConnectionStatusProps) {
  if (state === 'connected') {
    return (
      <span className="inline-flex items-center gap-2 text-xs font-medium text-emerald-300">
        <span
          aria-hidden="true"
          className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse"
        />
        Live WebSocket connected
      </span>
    );
  }

  if (state === 'reconnecting') {
    return (
      <span className="inline-flex items-center gap-2 text-xs font-medium text-[#FACC15]">
        <span
          aria-hidden="true"
          className="h-2 w-2 rounded-full bg-[#FACC15] animate-pulse"
        />
        Reconnecting{reconnectAttempt > 0 ? ` (attempt ${reconnectAttempt})` : '...'}
      </span>
    );
  }

  if (state === 'connecting') {
    return (
      <span className="inline-flex items-center gap-2 text-xs font-medium text-sky-300">
        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-sky-400" />
        Connecting stream...
      </span>
    );
  }

  if (state === 'auth_required') {
    return (
      <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-300">
        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-slate-500" />
        <span>Snapshot mode ·</span>
        {onSignInClick ? (
          <button
            type="button"
            onClick={onSignInClick}
            className="font-semibold text-[#FACC15] hover:underline cursor-pointer"
          >
            Sign in for live stream
          </button>
        ) : (
          <span>Sign in for live WebSocket</span>
        )}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-2 text-xs font-medium text-red-300">
      <span aria-hidden="true" className="h-2 w-2 rounded-full bg-red-400" />
      Stream disconnected
    </span>
  );
}
