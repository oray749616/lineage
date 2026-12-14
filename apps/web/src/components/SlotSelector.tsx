import { Button, Card } from '@heroui/react';
import { ArrowClockwiseIcon, ArrowRightIcon, ClockCounterClockwiseIcon, PlusIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { useGameLocale } from '../i18n';
import { gameRuntime } from '../runtime/game-runtime';
import { slotNumber, type SlotView } from '../storage/slot-library';
import { useGameStore } from '../store/game-store';
import { Crest } from './Crest';
import { ExportButton, ImportButton, SaveDescription } from './SaveTransfer';

function SlotCard({ slot, primary }: { slot: SlotView; primary: boolean }) {
  const { t } = useGameLocale();
  const label = t('slotLabel', { number: slotNumber(slot.slotId) });
  const open = () => void gameRuntime.openSlot(slot);
  const saved = slot.kind === 'saved';
  const empty = slot.kind === 'empty';
  return (
    <li aria-label={label}>
      <Card className="gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xs font-medium text-muted">{label}</h2>
            {saved && slot.hasBackups && (
              <Button variant="ghost" size="sm" className="h-8 px-2 text-xs" onPress={() => void gameRuntime.openSlot(slot, true)}>
                <ClockCounterClockwiseIcon aria-hidden />{t('backups')}
              </Button>
            )}
          </div>
          {saved ? <SaveDescription save={slot} /> : empty ? (
            <p className="font-semibold text-muted">{t('emptySlot')}</p>
          ) : (
            <p className="flex items-center gap-2 font-medium text-danger">
              <WarningCircleIcon aria-hidden />{t(slot.kind === 'corrupt' ? 'slotError' : 'storage_error')}
            </p>
          )}
        </div>
        <Card.Footer className="flex flex-wrap items-center gap-1.5 p-0 sm:justify-end">
          {saved || empty ? <>
            <Button className="px-3" variant={primary ? 'primary' : 'secondary'} onPress={open}>
              {saved ? <>{t('slotContinue')}<ArrowRightIcon aria-hidden /></> : <><PlusIcon aria-hidden />{t('slotNew')}</>}
            </Button>
            <ImportButton target={slot} />
            {saved && <ExportButton compact label={t('exportSave')} load={() => gameRuntime.exportSlot(slot)} />}
          </> : <Button variant="secondary" onPress={open}>{t(slot.kind === 'corrupt' ? 'slotRecover' : 'retryLoad')}</Button>}
        </Card.Footer>
      </Card>
    </li>
  );
}

export function SlotSelector() {
  const { t } = useGameLocale();
  const slots = useGameStore(s => s.slots);
  const primary = slots.find(s => s.kind === 'saved') ?? slots.find(s => s.kind === 'empty');
  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col justify-center gap-6 px-4 py-8 sm:gap-8 sm:px-8 sm:py-12">
      <header className="space-y-3">
        <div className="flex items-center gap-2 font-semibold text-accent"><Crest />{t('brand')}</div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('slotSelect')}</h1>
          <Button variant="tertiary" size="sm" onPress={() => void gameRuntime.returnToSlots()}>
            <ArrowClockwiseIcon aria-hidden />{t('slotRefresh')}
          </Button>
        </div>
        <p className="text-sm text-muted">{t('slotIntro')}</p>
      </header>
      <ol className="space-y-3">
        {slots.map(slot => <SlotCard key={slot.slotId} slot={slot} primary={slot === primary} />)}
      </ol>
      <footer className="flex flex-wrap justify-between gap-2 text-xs text-muted">
        <span>{t('saveMode')}</span><span>{t('offlineLimit')}</span>
      </footer>
    </main>
  );
}
