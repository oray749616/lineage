import { Alert, CloseButton } from '@heroui/react';
import { SlotSelector } from './components/SlotSelector';
import { SaveButton } from './components/SaveButton';
import { AppShell } from './components/AppShell';
import { CharacterCreation } from './components/CharacterCreation';
import { CorruptedSaveScreen } from './components/CorruptedSaveScreen';
import { OfflineProgressOverlay } from './components/OfflineProgressOverlay';
import { OfflineSummaryModal } from './components/OfflineSummaryModal';
import { useGameLocale } from './i18n';
import { gameStoreActions, useGameStore } from './store/game-store';

function SessionNotice() {
  const { t } = useGameLocale();
  const error = useGameStore((s) => s.loadError);
  const saveFailed = useGameStore((s) => s.saveFailed);
  const message = saveFailed ? t('saveRetry') : error && t(error, { defaultValue: error });
  if (!message) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 top-20 z-40 flex justify-center px-4">
      <Alert role="alert" status="warning" className="pointer-events-auto max-w-lg">
        <Alert.Indicator />
        <Alert.Content>
          <Alert.Description>{message}</Alert.Description>
        </Alert.Content>
        {saveFailed ? <SaveButton /> : (
          <CloseButton aria-label={t('close')} onPress={() => gameStoreActions.patch({ loadError: null })} />
        )}
      </Alert>
    </div>
  );
}

export function App() {
  const phase = useGameStore((s) => s.switching ? 'booting' : s.phase);
  const { t } = useGameLocale();

  return (
    <>
      {(phase === 'playing' || phase === 'character_creation') && <SessionNotice />}
      {phase === 'slot_select' ? (
        <SlotSelector />
      ) : phase === 'playing' ? (
        <AppShell />
      ) : phase === 'character_creation' ? (
        <CharacterCreation />
      ) : phase !== 'fast_forwarding' && phase !== 'booting' ? (
        <CorruptedSaveScreen />
      ) : phase === 'fast_forwarding' ? (
        <OfflineProgressOverlay />
      ) : (
        <main role="status" className="grid min-h-dvh place-content-center text-sm text-muted">
          {t('boot')}
        </main>
      )}
      {phase === 'playing' && <OfflineSummaryModal />}
    </>
  );
}
