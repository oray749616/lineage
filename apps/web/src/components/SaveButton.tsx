import { Button } from '@heroui/react';
import { useGameLocale } from '../i18n';
import { gameRuntime } from '../runtime/game-runtime';
import { useGameStore } from '../store/game-store';

export function SaveButton() {
  const saving = useGameStore((s) => s.isSaving);
  const { t } = useGameLocale();
  return (
    <Button
      size="sm"
      isDisabled={saving}
      onPress={() => void gameRuntime.saveNow().catch(() => {
        // The runtime keeps the retry notice visible until a write commits.
      })}
    >
      {t(saving ? 'saving' : 'save')}
    </Button>
  );
}
