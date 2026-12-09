export { GameEngine } from './core/engine';
export type { FastForwardOptions, GameEngineOptions } from './core/engine';
export { DeterministicRng } from './core/prng';
export { xpForLevel, levelForXp, MAX_LEVEL } from './core/xp';
export { computeChecksum, serializeSave, deserializeSave } from './persistence/serializer';
export { TICK_MS, MAX_OFFLINE_MS, MONSTER_RESPAWN_MS, CURRENT_SCHEMA_VERSION } from './contracts';
export type {
  ActiveActivity, CombatSide, CommandResult, EngineState, GameCommand, GameEvent,
  InventorySnapshot, OfflineSummary, RngState, SaveEnvelope, SaveMetadata, SaveSummary, StopReason, UiSnapshot,
} from './contracts';
