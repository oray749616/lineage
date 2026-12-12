import type { DamageType, EquipmentSlot, PrimaryStats, SkillId, UnlockCondition } from '@lineage/game-data';

/**
 * 模拟引擎公开 CQRS 契约：
 * - 写入入口唯一为 GameCommand（经 engine.dispatch）；
 * - 读取出口为节流只读 UiSnapshot、按需拉取的 InventorySnapshot / CharacterSnapshot / QuestSnapshot，以及结构化 GameEvent[]。
 */

/** 固定模拟步长（100ms / 10Hz）。 */
export const TICK_MS = 100;
/** 默认单次离线快进上限（24 小时 = 864,000 Tick）。 */
export const MAX_OFFLINE_MS = 24 * 60 * 60 * 1000;
/** 怪物被击杀后的默认刷新间隔（ms）。 */
export const MONSTER_RESPAWN_MS = 1000;
/** 当前存档 Payload Schema 版本号（v4 按目标 ID 持久化任务进度）。 */
export const CURRENT_SCHEMA_VERSION = 4;
/** 副职业最大槽位数（主职业固定占槽位 0，副职业占 1..3）。 */
export const MAX_SUBCLASS_SLOTS = 3;
/** 解锁副职业所需的主职业等级门槛。 */
export const SUBCLASS_UNLOCK_LEVEL = 75;
/** 新建副职业的起始等级。 */
export const SUBCLASS_START_LEVEL = 40;
/** 阵亡时扣除当前等级内经验的比例（最低扣至本级 0%，绝不降级）。 */
export const DEATH_XP_PENALTY_PCT = 0.04;
/** 标准攻速（BASE_ATK_SPD）对应的基础攻击间隔（ms）。 */
export const BASE_ATTACK_INTERVAL_MS = 2400;
export const BASE_ATK_SPD = 300;
/** 标准施法速度与自然恢复结算间隔。 */
export const BASE_CAST_SPD = 333;
export const REGEN_INTERVAL_MS = 3000;

/** 副职业认证被动解锁等级阶梯。 */
export type CertificationTier = 65 | 70 | 75;
export type CertificationTierKey = '65' | '70' | '75';

/** 唯一合法的状态写入指令联合类型（供 UI / Worker 调用 engine.dispatch）。 */
export type GameCommand =
  | { type: 'START_GATHERING'; actionId: string }
  | { type: 'START_CRAFTING'; recipeId: string }
  | { type: 'START_COMBAT'; monsterId: string }
  | { type: 'STOP_ACTION' }
  | { type: 'EQUIP_ITEM'; itemId: string; slot: EquipmentSlot }
  | { type: 'UNEQUIP_SLOT'; slot: EquipmentSlot }
  | { type: 'USE_CONSUMABLE'; itemId: string }
  | { type: 'SET_AUTO_HP_POTION' | 'SET_AUTO_MP_POTION'; itemId: string | null; thresholdPct: number }
  | { type: 'SET_AUTO_CLEANSE_POTION'; itemId: string | null }
  | { type: 'SET_AUTO_SHOTS'; soulshotItemId: string | null; spiritshotItemId: string | null }
  | { type: 'PROMOTE_JOB'; targetJobId: string }
  | { type: 'ADD_SUBCLASS'; starterJobId: string }
  | { type: 'SWITCH_CLASS_SLOT'; slotIndex: number }
  | { type: 'LEARN_SKILL'; skillId: string }
  | { type: 'CLAIM_CERTIFICATION'; subclassSlotIndex: number; tier: CertificationTier; certificationId: string }
  | { type: 'SET_SKILL_BAR'; skillIds: string[] }
  | { type: 'TOGGLE_SKILL'; skillId: string; enabled: boolean }
  | { type: 'SELL_ITEM'; itemId: string; quantity: number }
  | { type: 'BUY_ITEM'; shopId: string; itemId: string; quantity: number }
  | { type: 'ABANDON_QUEST'; questId: string }
  | { type: 'ACCEPT_QUEST' | 'TURN_IN_QUEST'; questId: string };

export type PreviewCommand = Extract<GameCommand, { type:
  | 'START_GATHERING' | 'START_CRAFTING' | 'EQUIP_ITEM' | 'UNEQUIP_SLOT'
  | 'LEARN_SKILL' | 'PROMOTE_JOB' | 'BUY_ITEM' | 'ACCEPT_QUEST' | 'TURN_IN_QUEST'
}>;

export interface ActionBlock {
  readonly reason: string;
  readonly requiredLevel?: number;
  readonly missingSp?: number;
  readonly missingConditions?: readonly Readonly<UnlockCondition>[];
}
export type ActionAvailability = { readonly available: true } | ({ readonly available: false } & ActionBlock);

// 预检只生成失败原因或待执行的写入。闭包限引擎内部同步使用，绝不进入投影。
export type ActionPlan = ActionBlock | ((emit: EmitEvent) => void);

export type CommandResult = { ok: true; events: GameEvent[] } | { ok: false; code: string; events: [] };
export type StopReason = 'PLAYER_REQUEST' | 'OUT_OF_MATERIALS' | 'PLAYER_DEFEATED' | 'CAPACITY_LIMIT';
export type CombatSide = 'player' | 'monster';
type RecoverySource =
  | { source: 'consumable'; itemId: string }
  | { source: 'skill'; skillId: string }
  | { source: 'status'; statusId: string }
  | { source: 'lifesteal' };
/** 引擎输出的结构化事件（零硬编码文案，供战斗视口动效、日志与离线汇总消费）。 */
export type GameEvent =
  | { type: 'SKILL_XP_GAINED'; skillId: SkillId; amount: number }
  | { type: 'SKILL_LEVEL_UP'; skillId: SkillId; level: number }
  | { type: 'CLASS_XP_GAINED' | 'CLASS_XP_LOST'; slotIndex: number; jobId: string; amount: number }
  | { type: 'CLASS_LEVEL_UP'; slotIndex: number; jobId: string; level: number }
  | { type: 'SP_CHANGED'; slotIndex: number; amount: number }
  | { type: 'JOB_PROMOTED'; slotIndex: number; fromJobId: string; toJobId: string }
  | { type: 'SUBCLASS_ADDED' | 'CLASS_SLOT_SWITCHED'; slotIndex: number; jobId: string }
  | { type: 'SKILL_LEARNED'; slotIndex: number; skillId: string; level: number }
  | { type: 'CERTIFICATION_CLAIMED'; subclassSlotIndex: number; tier: CertificationTier; certificationId: string }
  | { type: 'ITEM_ADDED' | 'ITEM_REMOVED'; itemId: string; quantity: number }
  | { type: 'GOLD_CHANGED'; amount: number }
  | { type: 'COMBAT_ACTION'; actor: CombatSide; skillId: string }
  | { type: 'COMBAT_ATTACK'; attacker: CombatSide; skillId: string; damageType: DamageType; damage: number; isCrit: boolean; isMiss: boolean; shotUsed: string | null }
  | ({ type: 'COMBAT_HEAL' | 'COMBAT_MP_RESTORED'; target: CombatSide; amount: number } & RecoverySource)
  | { type: 'STATUS_APPLIED'; target: CombatSide; statusId: string; durationMs: number; stacks: number }
  | { type: 'STATUS_EXPIRED' | 'STATUS_CLEANSED'; target: CombatSide; statusId: string }
  | { type: 'STATUS_TICK'; target: CombatSide; statusId: string; damage?: number; healHp?: number; restoreMp?: number }
  | { type: 'MONSTER_DEFEATED' | 'PLAYER_DEFEATED'; monsterId: string }
  | { type: 'ACTION_STOPPED'; reason: StopReason }
  | { type: 'QUEST_ACCEPTED' | 'QUEST_ABANDONED' | 'QUEST_COMPLETED'; questId: string }
  | { type: 'QUEST_PROGRESSED'; questId: string; objectiveIndex: number; progress: number; target: number };

export type EmitEvent = (event: GameEvent) => void;
/** 可序列化的 xoshiro128** 四元组 uint32 状态。 */
export type RngState = [number, number, number, number];

/** 角色当前唯一的挂机主线活动。 */
export type ActiveActivity =
  | { kind: 'gathering'; actionId: string; progressMs: number }
  | { kind: 'crafting'; recipeId: string; progressMs: number }
  | { kind: 'combat'; monsterId: string };

/** 单个职业槽位状态（槽位 0 为主职业，1..3 为独立练级的副职业）。 */
export interface ClassSlotState {
  jobId: string;
  /** 从 0 转到当前职业的完整晋升链，用于继承前置可学技能与校验合法性。 */
  jobHistory: string[];
  xp: number;
  sp: number;
  /** 已学技能映射：skillId -> 已习得等级。 */
  learnedSkills: Record<string, number>;
  /** 玩家配置的自动施法优先级队列。 */
  skillBar: string[];
  disabledSkills: string[];
  activeToggles: string[];
  /** 已领取的副职认证被动（仅副职业槽位使用）。 */
  claimedCertifications: Partial<Record<CertificationTierKey, string>>;
}

/** 战斗中生效的单条状态实例（Buff / Debuff / 歌舞 / Toggle）。 */
export interface ActiveStatusInstance {
  statusId: string;
  remainingMs: number;
  stacks: number;
  tickAccumulatorMs: number;
  sourceSkillId: string;
}

/** 已接取任务的运行时进度（目标 ID → 进度，与展示顺序无关）。 */
export interface ActiveQuestState { questId: string; progress: Record<string, number> }

/** 单次怪物遭遇的实时战斗状态；切离战斗时清空（未完成的刷新倒计时转存 respawnCooldowns）。 */
export interface EncounterState {
  monsterHp: number;
  monsterMp: number;
  respawnRemainingMs: number;
  playerActionMs: number;
  monsterActionMs: number;
  monsterCooldowns: Record<string, number>;
  monsterStatuses: ActiveStatusInstance[];
}

/**
 * 引擎完整权威动态状态（纯 JSON 可序列化，直接作为 SaveEnvelope.payload 持久化）。
 * 禁止将本对象直接暴露给 UI 展示；UI 应消费公开只读快照。
 */
export interface EngineState {
  rngState: RngState;
  tick: number;
  elapsedMs: number;
  tickAccumulatorMs: number;
  raceId: string;
  gold: number;
  skills: Record<SkillId, number>;
  classSlots: ClassSlotState[];
  activeClassSlotIndex: number;
  bank: Record<string, number>;
  bankVersion: number;
  equipment: Partial<Record<EquipmentSlot, string>>;
  activeActivity: ActiveActivity | null;
  combat: {
    playerHp: number;
    playerMp: number;
    hpRegenAccumulatorMs: number;
    mpRegenAccumulatorMs: number;
    autoHpPotionId: string | null;
    autoHpThresholdPct: number;
    autoMpPotionId: string | null;
    autoMpThresholdPct: number;
    autoCleansePotionId: string | null;
    autoSoulshotId: string | null;
    autoSpiritshotId: string | null;
    playerCooldowns: Record<string, number>;
    playerStatuses: ActiveStatusInstance[];
    respawnCooldowns: Record<string, number>;
    encounter: EncounterState | null;
  };
  quests: { active: Record<string, ActiveQuestState>; completed: Record<string, number> };
  monstersDefeated: Record<string, number>;
}

/** 经过修饰符管线汇总后的衍生战斗属性快照。 */
export interface DerivedCombatStats {
  readonly maxHp: number;
  readonly maxMp: number;
  readonly hpRegen: number;
  readonly mpRegen: number;
  readonly pAtk: number;
  readonly mAtk: number;
  readonly pDef: number;
  readonly mDef: number;
  readonly atkSpd: number;
  readonly castSpd: number;
  readonly pCritRate: number;
  readonly mCritRate: number;
  readonly critDamage: number;
  readonly lifeStealPct: number;
  readonly stunResist: number;
  readonly sleepResist: number;
  readonly silenceResist: number;
  readonly rootResist: number;
  readonly dotResist: number;
  readonly accuracy: number;
  readonly evasion: number;
  readonly attackIntervalMs: number;
}

/** 面向前端的高频只读状态投影（不含完整背包明细，靠 bankVersion 触发按需拉取）。 */
export interface UiSnapshot {
  readonly tick: number;
  readonly raceId: string;
  readonly gold: number;
  readonly bankVersion: number;
  readonly activeClassSlotIndex: number;
  readonly activeJobId: string;
  readonly characterLevel: number;
  readonly classXp: number;
  readonly sp: number;
  readonly primaryStats: Readonly<PrimaryStats>;
  readonly derivedStats: Readonly<DerivedCombatStats>;
  readonly skills: Readonly<Record<SkillId, Readonly<{ level: number; xp: number }>>>;
  readonly activeActivity: Readonly<ActiveActivity> | null;
  readonly actionProgress: Readonly<{ progressMs: number; intervalMs: number }> | null;
  readonly activeQuestCount: number;
  readonly combat: Readonly<{
    playerHp: number; playerMaxHp: number; playerMp: number; playerMaxMp: number;
    playerStatuses: readonly Readonly<ActiveStatusInstance>[]; monsterId: string | null;
    monsterHp: number; monsterMaxHp: number; monsterMp: number; monsterMaxMp: number;
    monsterStatuses: readonly Readonly<ActiveStatusInstance>[]; respawnRemainingMs: number;
    playerActionMs: number; playerActionIntervalMs: number;
    monsterActionMs: number; monsterActionIntervalMs: number;
  }>;
}

/** 深度浅冻结的背包与装备栏只读快照，仅在 bankVersion 变化时由 UI 主动拉取。 */
export interface InventorySnapshot {
  readonly bankVersion: number;
  readonly bank: Readonly<Record<string, number>>;
  readonly usableSoulshotIds: readonly string[];
  readonly hpPotionIds: readonly string[];
  readonly equipment: Readonly<Partial<Record<EquipmentSlot, string>>>;
}

export interface ClassSlotSnapshot {
  readonly jobId: string;
  readonly jobHistory: readonly string[];
  readonly level: number;
  readonly xp: number;
  readonly sp: number;
  readonly learnedSkills: Readonly<Record<string, number>>;
  readonly skillBar: readonly string[];
  readonly disabledSkills: readonly string[];
  readonly activeToggles: readonly string[];
  readonly claimedCertifications: Readonly<Partial<Record<CertificationTierKey, string>>>;
}

export interface CombatPreferencesSnapshot {
  readonly autoHpPotionId: string | null;
  readonly autoHpThresholdPct: number;
  readonly autoMpPotionId: string | null;
  readonly autoMpThresholdPct: number;
  readonly autoCleansePotionId: string | null;
  readonly autoSoulshotId: string | null;
  readonly autoSpiritshotId: string | null;
}

/** 深度冻结的角色配置快照，供 UI 按需读取。 */
export interface CharacterSnapshot {
  readonly raceId: string;
  readonly activeClassSlotIndex: number;
  readonly classSlots: readonly ClassSlotSnapshot[];
  readonly combatPreferences: CombatPreferencesSnapshot;
}

/** 深度冻结的任务面板只读快照（用于读档或离线快进后初始化 UI，不暴露内部可变状态）。 */
export interface QuestSnapshot {
  readonly active: Readonly<Record<string, Readonly<{ questId: string; progress: readonly number[] }>>>;
  readonly completed: Readonly<Record<string, number>>;
}

/** fastForward 离线快进期间在线聚合出的结构化收益报告（避免缓存数十万条原始事件）。 */
export interface OfflineSummary {
  requestedMs: number;
  simulatedMs: number;
  ticks: number;
  capped: boolean;
  itemsGained: Record<string, number>;
  itemsConsumed: Record<string, number>;
  skillXpGained: Partial<Record<SkillId, number>>;
  classXpGained: number;
  classXpLost: number;
  spGained: number;
  goldGained: number;
  monstersDefeated: Record<string, number>;
  playerDefeated: boolean;
  stoppedReason: StopReason | null;
}

/** 存档信封摘要（供多槽位列表展示与云存档 409 冲突对比弹窗使用）。 */
export interface SaveSummary {
  characterName: string;
  totalLevel: number;
  gold: number;
  activeActionId: string | null;
  playTimeSec: number;
}

export interface SaveMetadata { revision: number; updatedAt: number; characterName: string; gameVersion: string }
/** 统一持久化存档信封：带 schemaVersion、乐观锁 revision、规范化校验和与完整状态载荷。 */
export interface SaveEnvelope {
  schemaVersion: number;
  contentVersion: string;
  gameVersion: string;
  revision: number;
  updatedAt: number;
  checksum: string;
  summary: SaveSummary;
  payload: EngineState;
}
