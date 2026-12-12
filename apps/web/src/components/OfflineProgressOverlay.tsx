import { HourglassMediumIcon } from '@phosphor-icons/react';
import { useGameLocale } from '../i18n';
import { useGameStore } from '../store/game-store';
import { SmoothProgressBar } from './SmoothProgressBar';

export function OfflineDuration({ ms }: { ms: number }) {
  const { t } = useGameLocale();
  const seconds = Math.floor(ms / 1000);
  if (ms > 0 && seconds === 0) {
    return <>{t('offlineMs', { count: Math.floor(ms) })}</>;
  }
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const remainder = seconds % 60;
  const parts = [
    hours && t('hours', { count: hours }),
    minutes && t('duration', { count: minutes }),
    remainder && t('offlineSec', { count: remainder }),
  ].filter(Boolean);
  return <>{parts.length ? parts.join(' ') : t('offlineSec', { count: 0 })}</>;
}

export function OfflineProgressOverlay() {
  const { t } = useGameLocale();
  const progress = useGameStore((s) => s.offlineProgress);

  return (
    <main className="fixed inset-0 z-50 grid place-items-center bg-background p-4">
      <div className="w-full max-w-sm rounded-3xl p-6">
        <div className="flex items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-warning-soft text-warning">
            <HourglassMediumIcon aria-hidden size={22} weight="duotone" />
          </span>
          <h1 className="text-base font-bold" role="status">
            {t('processing')}
          </h1>
        </div>

        <div className="my-5 flex items-center gap-3">
          <div className="flex-1">
            <SmoothProgressBar label={t('processing')} value={progress.fraction} variant="amber" size="lg" />
          </div>
          <span className="text-sm font-semibold tabular-nums text-foreground">
            {Math.round(progress.fraction * 100)}%
          </span>
        </div>

        <dl className="space-y-1.5 text-sm text-muted">
          <div className="flex justify-between gap-3">
            <dt>{t('requested')}</dt>
            <dd className="font-medium">
              <OfflineDuration ms={progress.requestedMs} />
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt>{t('simulated')}</dt>
            <dd className="font-medium">
              <OfflineDuration ms={progress.simulatedMs} />
            </dd>
          </div>
        </dl>
      </div>
    </main>
  );
}
