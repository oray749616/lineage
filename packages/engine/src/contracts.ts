import type { EquipmentSlot, SkillId } from '@lineage/game-data';

export const TICK_MS = 100;
export const MAX_OFFLINE_MS = 24 * 60 * 60 * 1000;
export const MONSTER_RESPAWN_MS = 1000;
export const CURRENT_SCHEMA_VERSION = 1;

export type GameCommand =
  | { type: 'START_GATHERING'; actionId: string }
  | { type: 'START_CRAFTING'; recipeId: string }
  | { type: 'START_COMBAT'; monsterId: string }
  | { type: 'STOP_ACTION' }
  | { type: 'EQUIP_ITEM'; itemId: string; slot: EquipmentSlot }
  | { type: 'UNEQUIP_SLOT'; slot: EquipmentSlot }
  | { type: 'SET_AUTO_EAT_FOOD'; itemId: string | null; thresholdPct: number }
  | { type: 'EAT_FOOD_NOW'; itemId: string }
  | { type: 'SELL_ITEM'; itemId: string; quantity: number }
  | { type: 'SWITCH_JOB'; jobId: string };

export type CommandResult = { ok: true; events: GameEvent[] } | { ok: false; code: string; events: [] };
export type StopReason = 'PLAYER_REQUEST' | 'OUT_OF_MATERIALS' | 'PLAYER_DEFEATED' | 'CAPACITY_LIMIT';
export type CombatSide = 'player' | 'monster';
export type GameEvent =
  | { type: 'SKILL_XP_GAINED'; skillId: SkillId; amount: number }
  | { type: 'SKILL_LEVEL_UP'; skillId: SkillId; level: number }
  | { type: 'JOB_XP_GAINED'; jobId: string; amount: number }
  | { type: 'JOB_LEVEL_UP'; jobId: string; level: number }
  | { type: 'ITEM_ADDED' | 'ITEM_REMOVED'; itemId: string; quantity: number }
  | { type: 'GOLD_CHANGED'; amount: number }
  | { type: 'COMBAT_ATTACK'; attacker: CombatSide; skillId: string; damageType: string; damage: number }
  | ({ type: 'COMBAT_HEAL'; target: CombatSide; amount: number } & ({ source: 'food'; itemId: string } | { source: 'skill'; skillId: string }))
  | { type: 'MONSTER_DEFEATED' | 'PLAYER_DEFEATED'; monsterId: string }
  | { type: 'ACTION_STOPPED'; reason: StopReason };

export type EmitEvent = (event: GameEvent) => void;
export type RngState = [number, number, number, number];
export type ActiveActivity =
  | { kind: 'gathering'; actionId: string; progressMs: number }
  | { kind: 'crafting'; recipeId: string; progressMs: number }
  | { kind: 'combat'; monsterId: string };

export interface EncounterState {
  monsterHp: number;
  respawnRemainingMs: number;
  playerAttackMs: number;
  monsterAttackMs: number;
  monsterCooldowns: Record<string, number>;
}

export interface EngineState {
  rngState: RngState;
  tick: number;
  elapsedMs: number;
  tickAccumulatorMs: number;
  gold: number;
  skills: Record<SkillId, number>;
  jobs: Record<string, number>;
  activeJobId: string;
  bank: Record<string, number>;
  bankVersion: number;
  equipment: Partial<Record<EquipmentSlot, string>>;
  activeActivity: ActiveActivity | null;
  combat: {
    playerHp: number;
    autoEatFoodId: string | null;
    autoEatThresholdPct: number;
    playerCooldowns: Record<string, number>;
    respawnCooldowns: Record<string, number>;
    encounter: EncounterState | null;
  };
  monstersDefeated: Record<string, number>;
}

export interface UiSnapshot {
  readonly tick: number;
  readonly gold: number;
  readonly bankVersion: number;
  readonly activeJobId: string;
  readonly jobLevel: number;
  readonly skills: Readonly<Record<SkillId, Readonly<{ level: number; xp: number }>>>;
  readonly activeActivity: Readonly<ActiveActivity> | null;
  readonly actionProgress: Readonly<{ progressMs: number; intervalMs: number }> | null;
  readonly combat: Readonly<{
    playerHp: number; playerMaxHp: number; monsterId: string | null;
    monsterHp: number; monsterMaxHp: number; respawnRemainingMs: number;
    playerAttackMs: number; playerAttackIntervalMs: number;
  }>;
}

export interface InventorySnapshot {
  readonly bankVersion: number;
  readonly bank: Readonly<Record<string, number>>;
  readonly equipment: Readonly<Partial<Record<EquipmentSlot, string>>>;
}

export interface OfflineSummary {
  requestedMs: number;
  simulatedMs: number;
  ticks: number;
  capped: boolean;
  itemsGained: Record<string, number>;
  itemsConsumed: Record<string, number>;
  skillXpGained: Partial<Record<SkillId, number>>;
  jobXpGained: Record<string, number>;
  goldGained: number;
  monstersDefeated: Record<string, number>;
  playerDefeated: boolean;
  stoppedReason: StopReason | null;
}

export interface SaveSummary {
  characterName: string;
  totalLevel: number;
  gold: number;
  activeActionId: string | null;
  playTimeSec: number;
}

export interface SaveMetadata { revision: number; updatedAt: number; characterName: string; gameVersion: string }
export interface SaveEnvelope {
  schemaVersion: number;
  gameVersion: string;
  revision: number;
  updatedAt: number;
  checksum: string;
  summary: SaveSummary;
  payload: EngineState;
}
