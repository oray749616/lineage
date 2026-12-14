import type { GameCommand } from '@lineage/engine';
import { useEffect, useState } from 'react';
import { shallow } from 'zustand/vanilla/shallow';
import type { ActionPreviews, ActionQueries } from '../worker/protocol';
import { gameStoreActions, useGameStoreShallow, type GameStoreState } from '../store/game-store';
import { gameRuntime } from './game-runtime';

export async function runCommand(command: GameCommand) {
  const { slotId } = gameStoreActions.read();
  const current = () => gameStoreActions.read().slotId === slotId && gameStoreActions.read().phase === 'playing';
  try {
    const result = await gameRuntime.dispatch(command);
    if (current()) gameStoreActions.patch({ loadError: result.ok ? null : result.code });
    return result.ok;
  } catch (error) {
    if (current()) gameStoreActions.patch({ loadError: error instanceof Error ? error.message : 'NOT_READY' });
    return false;
  }
}

function previewInputs(s: GameStoreState) {
  return [s.inventory, s.quests, s.character, s.ui?.gold, s.ui?.skills] as const;
}

/** One batch per visible list. A late response for an old selection is discarded on cleanup. */
export function useActionPreviews(commands: ActionQueries): ActionPreviews {
  const inputs = useGameStoreShallow(previewInputs);
  const [result, setResult] = useState<{ commands: ActionQueries; previews: ActionPreviews }>();
  useEffect(() => {
    // Activity can reconnect the previous effect before the store subscription catches up.
    if (!shallow(inputs, previewInputs(gameStoreActions.read()))) return;
    if (Object.keys(commands).length === 0) return;
    return gameRuntime.previewActions(commands, previews => setResult({ commands, previews }));
  }, [commands, inputs]);
  return result?.commands === commands ? result.previews : {};
}
