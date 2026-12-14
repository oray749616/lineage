import { useState } from 'react';
import { Button, Switch } from '@heroui/react';
import { ResetSlotButton } from '../components/CorruptedSaveScreen';
import { ExportButton } from '../components/SaveTransfer';
import { slotNumber } from '../storage/slot-library';
import { gameRuntime } from '../runtime/game-runtime';
import { SaveButton } from '../components/SaveButton';
import { ActionRow, PageHeading } from '../components/PageLayout';
import { useGameLocale } from '../i18n';
import { useGameStoreShallow } from '../store/game-store';
import { GAME_VERSION } from '../worker/protocol';

export function SettingsPage() {
  const { t } = useGameLocale();
  const [revision, saved, slotId, name] = useGameStoreShallow((s) => [s.revision, s.lastSavedAt, s.slotId, s.characterName] as const);
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  function changeTheme(next: boolean) {
    document.documentElement.classList.toggle('dark', next);
    document.documentElement.classList.toggle('light', !next);
    setDark(next);
    try {
      localStorage.setItem('lineage:appearance', next ? 'dark' : 'light');
    } catch {
      /* Keep the theme for this session. */
    }
  }
  return (
    <section className="space-y-8">
      <PageHeading title={t('settingsFull')} description={t('saveSubtitle')} />
      <ul className="divide-y divide-separator border-y border-separator">
        <ActionRow
          title={`${t('slotLabel', { number: slotNumber(slotId) })} · ${name} · ${t('revision')} #${revision}`}
          description={`${t('saveMode')} · v${GAME_VERSION} · ${saved ? t('savedAt', { time: new Date(saved).toLocaleString('zh-CN') }) : t('neverSaved')}`}
        >
          <SaveButton />
        </ActionRow>
        <ActionRow title={t('slotSelect')} description={t('switchHint')}>
          <Button size="sm" variant="secondary" onPress={() => void gameRuntime.returnToSlots()}>{t('switchSlot')}</Button>
        </ActionRow>
        <ActionRow title={t('exportSave')} description={t('exportHint')}>
          <ExportButton label={t('exportCurrent')} load={() => gameRuntime.exportCurrent()} />
        </ActionRow>
        <ActionRow title={t('appearance')} description={t('darkMode')}>
          <Switch aria-label={t('darkMode')} isSelected={dark} onChange={changeTheme}>
            <Switch.Content>
              <Switch.Control>
                <Switch.Thumb />
              </Switch.Control>
            </Switch.Content>
          </Switch>
        </ActionRow>
        <ActionRow title={t('reset')} description={t('resetNote')}>
          <ResetSlotButton />
        </ActionRow>
      </ul>
    </section>
  );
}
