import { AlertDialog, Button } from '@heroui/react';
import { FileXIcon, TrashIcon } from '@phosphor-icons/react';
import { useId, useState } from 'react';
import { useGameLocale } from '../i18n';
import { gameRuntime } from '../runtime/game-runtime';
import { useGameStore } from '../store/game-store';

/** 坏档恢复与设置页共用的二次确认清空按钮。 */
export function ResetSlotButton() {
  const { t } = useGameLocale();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const descriptionId = useId();

  async function handleReset() {
    if (pending) return;
    setPending(true);
    try {
      await gameRuntime.resetCurrentSlot();
    } catch {
      // 运行时已保留恢复页并写入错误信息。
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
                {t('confirmReset')}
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
  const backupDates = useGameStore((s) => s.backupDates);
  const corrupted = phase === 'corrupted_save';

  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <section className="w-full max-w-md space-y-4 rounded-3xl p-6">
        <span className="grid size-12 place-items-center rounded-2xl bg-danger-soft text-danger">
          <FileXIcon aria-hidden size={26} weight="duotone" />
        </span>
        <h1 className="text-xl font-bold">{t(corrupted ? 'corrupt' : phase)}</h1>
        <p role="alert" className="text-sm leading-relaxed text-muted">
          {t(corrupted ? 'preserved' : `${phase}Hint`)}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onPress={() => window.location.reload()}>
            {t('retryLoad')}
          </Button>
          {corrupted && backupDates.map((time, index) => Number.isSafeInteger(time) && (
            <Button key={index} size="sm" onPress={() => gameRuntime.restoreBackup(index)}>
              {t('restoreBackup', { time: new Date(time).toLocaleString('zh-CN') })}
            </Button>
          ))}
          {corrupted && <ResetSlotButton />}
        </div>
      </section>
    </main>
  );
}
