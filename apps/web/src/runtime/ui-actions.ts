import type { GameCommand } from '@lineage/engine';
import { useEffect, useState } from 'react';
import type { ActionPreviews, ActionQueries } from '../worker/protocol';
import { gameStoreActions, useGameStoreShallow } from '../store/game-store';
import { gameRuntime } from './game-runtime';

export async function runCommand(command: GameCommand) {
  try {
    const result = await gameRuntime.dispatch(command);
    gameStoreActions.patch({ loadError: result.ok ? null : result.code });
    return result.ok;
  } catch (error) {
    gameStoreActions.patch({ loadError: error instanceof Error ? error.message : 'NOT_READY' });
    return false;
  }
}

/** One batch per visible list. A late response for an old selection is discarded on cleanup. */
export function useActionPreviews(commands: ActionQueries): ActionPreviews {
  const [inventory, quests, character, gold, skills] = useGameStoreShallow(s =>
    [s.inventory, s.quests, s.character, s.ui?.gold, s.ui?.skills] as const);
  const [result, setResult] = useState<{ commands: ActionQueries; previews: ActionPreviews }>();
  useEffect(() => {
    if (Object.keys(commands).length === 0) return;
    return gameRuntime.previewActions(commands, previews => setResult({ commands, previews }));
  }, [commands, inventory, quests, character, gold, skills]);
  return result?.commands === commands ? result.previews : {};
}
