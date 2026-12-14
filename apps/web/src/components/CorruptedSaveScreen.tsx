import { AlertDialog, Button } from '@heroui/react';
import { ClockCounterClockwiseIcon, FileXIcon, TrashIcon } from '@phosphor-icons/react';
import { useId, useState } from 'react';
import { useGameLocale } from '../i18n';
import { gameRuntime } from '../runtime/game-runtime';
import { slotNumber } from '../storage/slot-library';
import { useGameStore, useGameStoreShallow } from '../store/game-store';
import { ExportButton } from './SaveTransfer';

/** 坏档恢复与设置页共用的二次确认清空按钮。 */
export function ResetSlotButton() {
  const { t } = useGameLocale();
  const [id, name] = useGameStoreShallow(s => [s.slotId, s.characterName] as const);
  const slot = t('slotLabel', { number: slotNumber(id) });
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const descriptionId = useId();

  async function handleReset() {
    if (pending) return;
    setPending(true);
    try {
      await gameRuntime.resetCurrentSlot();
    } finally {
      setOpen(false);
      setPending(false);
    }
  }

  return (
    <AlertDialog
      isOpen={open}
      onOpenChange={(next) => {
        if (!pending) setOpen(next);
      }}
    >
      <Button variant="danger-soft" size="sm">
        <TrashIcon aria-hidden size={15} />
        {t('reset')}
      </Button>
      <AlertDialog.Backdrop isKeyboardDismissDisabled={pending}>
        <AlertDialog.Container placement="center">
          <AlertDialog.Dialog aria-describedby={descriptionId}>
            <AlertDialog.Header>
              <AlertDialog.Icon status="danger" />
              <AlertDialog.Heading>{t('reset')}</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p id={descriptionId} className="text-sm text-muted">
                {t('confirmReset', { slot, name: name || t('slotError') })}
              </p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button autoFocus variant="secondary" isDisabled={pending} onPress={() => setOpen(false)}>
                {t('cancel')}
              </Button>
              <Button
                variant="danger"
                isDisabled={pending}
                onPress={() => {
                  void handleReset();
                }}
              >
                {t('reset')}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </AlertDialog>
  );
}

export function CorruptedSaveScreen() {
  const { t } = useGameLocale();
  const phase = useGameStore((s) => s.phase);
  const [id, backups, rescue] = useGameStoreShallow(s => [s.slotId, s.backups, s.hasRescue] as const);
  const partial = useGameStore(s => s.loadError === 'RESCUE_PARTIAL');
  const [discard, setDiscard] = useState(false);
  const corrupted = phase === 'corrupted_save';
  const recovering = corrupted || phase === 'backups';

  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <section className="w-full max-w-md space-y-4 rounded-3xl bg-surface p-6">
        <span className={`grid size-12 place-items-center rounded-2xl ${phase === 'backups' ? 'bg-accent-soft text-accent' : 'bg-danger-soft text-danger'}`}>
          {phase === 'backups' ? <ClockCounterClockwiseIcon aria-hidden size={26} /> : <FileXIcon aria-hidden size={26} weight="duotone" />}
        </span>
        {id && <p className="text-sm text-muted">{t('slotLabel', { number: slotNumber(id) })}</p>}
        <h1 className="text-xl font-bold">{t(corrupted ? 'corrupt' : phase)}</h1>
        <p role="alert" className="text-sm leading-relaxed text-muted">
          {t(rescue ? 'rescueHint' : corrupted ? 'preserved' : `${phase}Hint`)}
        </p>
        {partial && <p role="alert" className="text-sm text-danger">{t('RESCUE_PARTIAL')}</p>}
        {recovering && (
          <div className="space-y-2">
            {backups.length === 0 && <p className="text-sm text-muted">{t('noBackups')}</p>}
            {backups.map(({ name, updatedAt, index }) => (
              <Button key={index} className="h-auto w-full whitespace-normal py-3 [overflow-wrap:anywhere]" variant="secondary"
                onPress={() => gameRuntime.restoreBackup(index)}>
                {t('restoreBackup', { name, time: new Date(updatedAt).toLocaleString('zh-CN') })}
              </Button>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {rescue && <ExportButton label={t('exportRescue')} load={() => gameRuntime.exportRescue()} />}
          {rescue && discard ? <>
            <Button variant="secondary" onPress={() => setDiscard(false)}>{t('cancel')}</Button>
            <Button variant="danger" onPress={() => void gameRuntime.returnToSlots()}>{t('discardRescue')}</Button>
          </> : (
            <Button variant="secondary" onPress={() => rescue ? setDiscard(true) : void gameRuntime.returnToSlots()}>
              {t('slotBack')}
            </Button>
          )}
          {(phase === 'session_error' || phase === 'storage_error') && (
            <Button variant="secondary" onPress={() => window.location.reload()}>{t('retryLoad')}</Button>
          )}
          {corrupted && <ResetSlotButton />}
        </div>
      </section>
    </main>
  );
}
