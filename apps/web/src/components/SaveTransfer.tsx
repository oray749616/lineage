import { useRef, useState } from 'react';
import { Button, Checkbox, Modal, TextArea } from '@heroui/react';
import { CopyIcon, DownloadSimpleIcon, UploadSimpleIcon } from '@phosphor-icons/react';
import { useGameLocale } from '../i18n';
import { gameRuntime } from '../runtime/game-runtime';
import { slotNumber, type ExportedSave, type ImportPreview, type ImportTarget, type SaveDetails } from '../storage/slot-library';
import { SaveConflictError } from '../storage/storage-adapter';

export function SaveDescription({ save }: { save: SaveDetails }) {
  const { t, entityName } = useGameLocale();
  const { summary, updatedAt, level } = save;
  return (
    <div className="min-w-0 space-y-1 text-foreground">
      <p className="font-semibold [overflow-wrap:anywhere]">{summary.characterName}</p>
      <p className="text-sm">{t('slotDetails', {
        level, activity: summary.activeActionId ? entityName(summary.activeActionId) : t('idle'),
        gold: summary.gold.toLocaleString('zh-CN'),
      })}</p>
      <p className="text-xs text-muted">{t('savedAt', { time: new Date(updatedAt).toLocaleString('zh-CN') })}</p>
    </div>
  );
}

function errorKey(error: unknown) {
  return error instanceof Error && /^(CODE_[A-Z0-9_]+|SAVE_INVALID|SAVE_CONFLICT|SAVE_SLOT_EMPTY|NOT_READY)$/.test(error.message)
    ? error.message : 'saveTransferFailed';
}

export function ExportButton({ label, load, compact }: { label: string; compact?: boolean; load: () => Promise<ExportedSave> }) {
  const { t } = useGameLocale();
  const [open, setOpen] = useState(false);
  const [save, setSave] = useState<ExportedSave>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  const select = () => { area.current?.focus(); area.current?.select(); };

  async function prepare() {
    setSave(undefined);
    setNotice('');
    setError('');
    setOpen(true);
    try { setSave(await load()); }
    catch (cause) { setError(errorKey(cause)); }
  }
  async function copy() {
    if (!save) return;
    try {
      await navigator.clipboard.writeText(save.code);
      setNotice('copied');
    } catch {
      select();
      setNotice('manualCopy');
    }
  }
  return (
    <>
      <Button aria-label={label} size="sm" variant="secondary" className="h-10 px-3" onPress={() => void prepare()}>
        <UploadSimpleIcon aria-hidden />{compact ? t('exportShort') : label}
      </Button>
      <Modal.Backdrop isOpen={open} onOpenChange={setOpen}>
        <Modal.Container placement="center" scroll="inside" size="md">
          <Modal.Dialog aria-label={label}>
            <Modal.Header><Modal.Heading>{label}</Modal.Heading></Modal.Header>
            <Modal.Body className="space-y-3">
              {save ? (
                <>
                  <p className="text-sm text-muted">{t('slotLabel', { number: slotNumber(save.slotId) })}</p>
                  <SaveDescription save={save} />
                  <TextArea ref={area} aria-label={t('saveCode')} readOnly spellCheck={false} value={save.code}
                    className="h-32 w-full resize-none break-all font-mono text-xs" />
                  {notice && <p className="text-sm" role="status">{t(notice)}</p>}
                </>
              ) : error ? <p role="alert" className="text-danger">{t(error)}</p> : <p role="status">{t('saveProcessing')}</p>}
            </Modal.Body>
            <Modal.Footer className="flex-wrap">
              <Button variant="tertiary" onPress={() => setOpen(false)}>{t('close')}</Button>
              {save && <>
                <Button variant="secondary" onPress={select}>{t('selectCode')}</Button>
                <Button onPress={() => void copy()}><CopyIcon aria-hidden />{t('copyCode')}</Button>
              </>}
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </>
  );
}

export function ImportButton({ target }: { target: ImportTarget }) {
  const { t } = useGameLocale();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [preview, setPreview] = useState<ImportPreview>();
  const [pending, setPending] = useState(false);
  const [approved, setApproved] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const destination = preview?.target ?? target;
  const replacing = destination.kind === 'saved';
  const slot = t('slotLabel', { number: slotNumber(destination.slotId) });

  function edit() {
    setPreview(undefined);
    setApproved(false);
    setError('');
  }

  async function submit() {
    if (pending || (preview && replacing && !approved)) return;
    setPending(true);
    setError('');
    try {
      if (preview) {
        await preview.commit();
        setDone(true);
      } else {
        setPreview(await gameRuntime.previewImport(target, code));
      }
    } catch (cause) {
      if (cause instanceof SaveConflictError || errorKey(cause) === 'CODE_FUTURE') edit();
      setError(errorKey(cause));
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <Button aria-label={t('importSave')} size="sm" variant="tertiary" className="h-10 px-3" onPress={() => { edit(); setDone(false); setCode(''); setOpen(true); }}>
        <DownloadSimpleIcon aria-hidden />{t('importShort')}
      </Button>
      <Modal.Backdrop isOpen={open} isKeyboardDismissDisabled={pending} onOpenChange={next => { if (!pending) setOpen(next); }}>
        <Modal.Container placement="center" scroll="inside" size="md">
          <Modal.Dialog aria-label={t('importSave')}>
            <Modal.Header><Modal.Heading>{t(preview && !done ? 'importPreview' : 'importSave')}</Modal.Heading></Modal.Header>
            <Modal.Body className="space-y-4">
              {done ? <p role="status">{t('importReady')}</p> : <>
                <div className="space-y-2 rounded-xl bg-surface-secondary p-3">
                  <p className="text-xs text-muted">{t('importTarget', { slot })}</p>
                  {replacing ? <SaveDescription save={destination} /> : <p>{t('emptySlot')}</p>}
                </div>
                {preview ? <>
                  <div aria-live="polite" className="space-y-2 rounded-xl bg-accent-soft p-3">
                    <p className="text-xs text-accent-soft-foreground">{t('importSource')}</p>
                    <SaveDescription save={preview.source} />
                  </div>
                  {replacing && (
                    <Checkbox isSelected={approved} onChange={setApproved} isDisabled={pending}>
                      <Checkbox.Content>
                        <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                        <span className="text-sm [overflow-wrap:anywhere]">{t('importAllow', { name: destination.summary.characterName })}</span>
                      </Checkbox.Content>
                    </Checkbox>
                  )}
                </> : <>
                  <p className="text-sm text-muted">{t('importHint')}</p>
                  <TextArea aria-label={t('saveCode')} autoFocus spellCheck={false} autoComplete="off" readOnly={pending}
                    value={code} onChange={event => { setCode(event.target.value); setError(''); }}
                    className="h-32 w-full resize-none break-all font-mono text-xs" />
                </>}
                {error && <p role="alert" className="text-sm text-danger">{t(error)}</p>}
              </>}
            </Modal.Body>
            <Modal.Footer className="flex-wrap">
              <Button variant="tertiary" isDisabled={pending} onPress={() => setOpen(false)}>{t(done ? 'close' : 'cancel')}</Button>
              {!done && <>
                {preview && <Button variant="secondary" isDisabled={pending} onPress={edit}>{t('importEdit')}</Button>}
                <Button key={preview ? 'commit' : 'preview'} variant={preview && replacing ? 'danger' : 'primary'}
                  isDisabled={pending || !code.trim() || (!!preview && replacing && !approved)}
                  onPress={() => void submit()}>
                  {t(pending ? 'saveProcessing' : !preview ? 'importPreview' : replacing ? 'importReplace' : 'importSubmit')}
                </Button>
              </>}
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </>
  );
}
