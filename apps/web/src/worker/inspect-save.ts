import { deserializeSave, serializeSave, type SaveEnvelope } from '@lineage/engine';
import type { GameDataRegistry } from '@lineage/game-data';

export interface CheckedSave {
  envelope: SaveEnvelope;
  level: number;
}

/** No live session, wall clock or fast-forward. Rebuild the summary from validated state. */
export function inspectSave(input: SaveEnvelope | string, registry: GameDataRegistry): CheckedSave {
  let source: SaveEnvelope;
  try {
    source = typeof input === 'string' ? JSON.parse(input) : input;
  } catch {
    throw new Error('CODE_JSON');
  }
  try {
    const engine = deserializeSave(source, registry);
    const characterName = source.summary.characterName.trim();
    if (characterName.length > 24 || !Number.isFinite(new Date(source.updatedAt).getTime())) {
      throw new Error('Invalid save metadata');
    }
    const { revision, updatedAt, gameVersion } = source;
    const envelope = serializeSave(engine, { revision, updatedAt, gameVersion, characterName });
    return { envelope, level: engine.getUiSnapshot().characterLevel };
  } catch (error) {
    if (error instanceof Error) {
      if (error.message.startsWith('Unsupported save version')) throw new Error('CODE_VERSION');
      if (error.message === 'Save checksum mismatch') throw new Error('CODE_CHECKSUM');
      if (error.message.startsWith('Invalid save reference')) throw new Error('CODE_REFERENCE');
    }
    throw new Error('SAVE_INVALID');
  }
}
