import type { GameCommand } from '@lineage/engine';
import { gameStoreActions } from '../store/game-store';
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
