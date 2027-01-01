import { useTranslation } from 'react-i18next';
import { alertVariants } from '@/components/ui/alert';
import { useWake } from '@/lib/server-wake';
import { cn } from '@/lib/utils';

export function WakeText() {
  const { t } = useTranslation();
  const wake = useWake();
  if (wake === 'idle') return null;
  return (
    <span className="inline-flex items-center gap-2">
      <span className="spin flex-none" aria-hidden="true" />
      {t(wake === 'slow' ? 'wake.slow' : 'wake.waking')}
    </span>
  );
}

/** Floats over the page, so nothing moves when it comes and goes. The status region stays, so a screen reader hears it. */
export function WakeNote() {
  const wake = useWake();
  return (
    <div role="status" className="pointer-events-none fixed inset-x-4 top-3 z-50 flex justify-center">
      {wake === 'idle' ? null : <div className={cn(alertVariants({ kind: 'info' }), 'shadow-card')}><WakeText /></div>}
    </div>
  );
}
