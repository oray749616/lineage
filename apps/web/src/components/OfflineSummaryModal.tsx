import { Button, Chip, Modal } from '@heroui/react';
import { ClockCounterClockwiseIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { useGameLocale } from '../i18n';
import { gameStoreActions, useGameStore } from '../store/game-store';
import { OfflineDuration } from './OfflineProgressOverlay';

function Tally({
  title,
  values,
  labelFor,
}: {
  title: string;
  values: Record<string, number>;
  labelFor: (id: string) => string;
}) {
  const entries = Object.entries(values).filter(([, n]) => n > 0);
  if (!entries.length) return null;

  return (
    <details className="border-b border-separator py-2.5">
      <summary className="cursor-pointer text-sm font-semibold">
        {title} <span className="font-normal text-muted">({entries.length})</span>
      </summary>
      <dl className="mt-2 divide-y divide-separator">
        {entries.map(([id, n]) => (
          <div key={id} className="flex justify-between gap-3 py-1.5 text-sm">
            <dt>{labelFor(id)}</dt>
            <dd className="font-medium tabular-nums">{n.toLocaleString()}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/** 仅订阅离线总结开关，不订阅高频 Tick。 */
export function OfflineSummaryModal() {
  const { t, entityName, skillName } = useGameLocale();
  const summary = useGameStore((state) => state.offlineSummary);
  if (!summary) return null;

  const stats = [
    ['gold', summary.goldGained],
    ['xp', summary.classXpGained],
    ['sp', summary.spGained],
    ['tick', summary.ticks],
  ] as const;

  const tallies = [
    ['defeated', summary.monstersDefeated, entityName],
    ['gained', summary.itemsGained, entityName],
    ['consumed', summary.itemsConsumed, entityName],
    ['lifeXp', summary.skillXpGained, skillName],
  ] as const;

  const isEmpty =
    !summary.goldGained &&
    !summary.classXpGained &&
    !summary.spGained &&
    !summary.classXpLost &&
    !tallies.some(([, table]) => Object.values(table).some((n) => n > 0));

  const close = gameStoreActions.dismissOfflineSummary;

  return (
    <Modal.Backdrop
      isOpen
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Modal.Container placement="center" scroll="inside" size="md">
        <Modal.Dialog aria-label={t('offline')}>
          <Modal.Header className="flex flex-row items-center gap-3 pb-2">
            <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent">
              <ClockCounterClockwiseIcon aria-hidden size={22} weight="duotone" />
            </span>
            <Modal.Heading className="text-lg font-bold">{t('offline')}</Modal.Heading>
          </Modal.Header>

          <Modal.Body className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
              <dl className="flex flex-wrap gap-x-6 gap-y-2">
                <div>
                  <dt className="text-xs text-muted">{t('requested')}</dt>
                  <dd className="mt-0.5 font-semibold">
                    <OfflineDuration ms={summary.requestedMs} />
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">{t('simulated')}</dt>
                  <dd className="mt-0.5 font-semibold">
                    <OfflineDuration ms={summary.simulatedMs} />
                  </dd>
                </div>
              </dl>
              {summary.capped && (
                <Chip size="sm" color="warning" variant="soft">
                  {t('cap')}
                </Chip>
              )}
            </div>

            <dl className="grid grid-cols-2 gap-2.5">
              {stats.map(([key, value]) => {
                const formatted = value.toLocaleString();
                return (
                  <div
                    key={key}
                    className={`border-b border-separator py-3 ${formatted.length > 12 ? 'col-span-2' : ''}`}
                  >
                    <dt className="text-xs text-muted">{t(key)}</dt>
                    <dd className="mt-1 overflow-x-auto text-lg font-bold whitespace-nowrap tabular-nums">
                      {formatted}
                    </dd>
                  </div>
                );
              })}
            </dl>

            {summary.classXpLost > 0 && (
              <p className="rounded-xl bg-danger-soft px-3.5 py-2 text-sm font-semibold text-danger">
                {t('lost')} −{summary.classXpLost.toLocaleString()}
              </p>
            )}

            {(summary.playerDefeated || summary.stoppedReason) && (
              <div className="flex items-start gap-2.5 rounded-2xl bg-warning-soft p-3.5 text-sm text-warning-soft-foreground">
                <WarningCircleIcon aria-hidden size={18} className="mt-0.5 shrink-0" />
                <div>
                  {summary.playerDefeated && summary.stoppedReason !== 'PLAYER_DEFEATED' && (
                    <p>{t('dead')}</p>
                  )}
                  {summary.stoppedReason && <p>{t(summary.stoppedReason)}</p>}
                </div>
              </div>
            )}

            {isEmpty ? (
              !summary.playerDefeated &&
              !summary.stoppedReason && (
                <p className="rounded-2xl bg-surface-secondary px-4 py-3 text-sm text-muted">{t('empty')}</p>
              )
            ) : (
              <div className="space-y-2">
                {tallies.map(([key, table, labelFor]) => (
                  <Tally key={key} title={t(key)} values={table} labelFor={labelFor} />
                ))}
              </div>
            )}
          </Modal.Body>

          <Modal.Footer>
            <Button variant="primary" onPress={close}>
              {t('close')}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
