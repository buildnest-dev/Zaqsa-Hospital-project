import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { subscribeSlowServer } from '../lib/api';

export function ServerWakeupBanner({ className = '' }: { className?: string }) {
  const [waking, setWaking] = useState(false);

  useEffect(() => subscribeSlowServer(setWaking), []);

  if (!waking) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex items-center gap-2.5 px-4 py-3 text-sm ${className}`}
      style={{
        background: 'var(--warn-bg)',
        border: '1px solid rgba(122, 82, 18, 0.25)',
        borderRadius: 'var(--radius)',
        color: 'var(--warn-fg)',
      }}
    >
      <Clock size={16} strokeWidth={1.75} className="shrink-0" />
      <span>Server is waking up, please wait up to a minute…</span>
    </div>
  );
}
