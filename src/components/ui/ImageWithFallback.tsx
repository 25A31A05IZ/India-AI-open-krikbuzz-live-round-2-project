import { useState } from 'react';
import { Trophy } from 'lucide-react';

interface ImageWithFallbackProps {
  src: string;
  alt: string;
  className?: string;
  fallbackTitle?: string;
}

export function ImageWithFallback({
  src,
  alt,
  className = '',
  fallbackTitle = 'Krikbuzz Live',
}: ImageWithFallbackProps) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#0C172B] via-[#13223E] to-[#1E3A8A] text-slate-200 ${className}`}
        role="img"
        aria-label={alt}
      >
        <Trophy className="h-8 w-8 text-[#FACC15]" aria-hidden="true" />
        <span className="mt-2 text-xs font-medium tracking-wide text-slate-300">
          {fallbackTitle}
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
