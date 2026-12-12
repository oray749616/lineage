import { Button } from '@heroui/react';
import { useGameLocale } from '../i18n';
import { gameRuntime } from '../runtime/game-runtime';
import { gameStoreActions, useGameStore } from '../store/game-store';

export function SaveButton() {
  const saving = useGameStore((s) => s.isSaving);
  const { t } = useGameLocale();
  return (
    <Button
      size="sm"
      isDisabled={saving}
      onPress={() => {
        void gameRuntime.saveNow().catch((error: unknown) => {
          gameStoreActions.patch({ loadError: error instanceof Error ? error.message : 'saveFailed' });
        });
      }}
    >
      {t(saving ? 'saving' : 'save')}
    </Button>
  );
}
