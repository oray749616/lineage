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
  const error = useGameStore((s) => s.loadError);

  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <section className="w-full max-w-md space-y-4 rounded-3xl p-6">
        <span className="grid size-12 place-items-center rounded-2xl bg-danger-soft text-danger">
          <FileXIcon aria-hidden size={26} weight="duotone" />
        </span>
        <div>
          <h1 className="text-xl font-bold">{t('corrupt')}</h1>
          <p className="mt-1.5 text-sm leading-relaxed text-muted">{t('preserved')}</p>
        </div>
        <p
          role="alert"
          className="max-h-40 overflow-auto rounded-2xl border border-separator bg-surface-secondary p-3 font-mono text-xs text-foreground wrap-anywhere"
        >
          {error ? t(error, { defaultValue: error }) : t('SAVE_INVALID')}
        </p>
        <div className="pt-1">
          <ResetSlotButton />
        </div>
      </section>
    </main>
  );
}
