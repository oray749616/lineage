import { EquipmentSlotSchema, NamespacedIdSchema, type EquipmentSlot, type GameDataRegistry } from '@lineage/game-data';
import { z } from 'zod';
import { CURRENT_SCHEMA_VERSION } from '../contracts';
import type { EngineState, SaveEnvelope, SaveMetadata } from '../contracts';
import { GameEngine } from '../core/engine';
import { autoLearnForSlot } from '../core/xp';
import { CounterSchema, V1EngineStateSchema, V2ToV3EngineStateSchema, V3EngineStateSchema, parseEngineState } from './schema';

const MetadataSchema = z.object({
  schemaVersion: CounterSchema.min(1),
  contentVersion: z.string().min(1).optional(),
  gameVersion: z.string().min(1),
  revision: CounterSchema,
  updatedAt: CounterSchema,
  checksum: z.string().regex(/^fnv1a64:[0-9a-f]{16}$/),
  summary: z.object({
    characterName: z.string().trim().min(1), totalLevel: CounterSchema, gold: CounterSchema,
    activeActionId: NamespacedIdSchema.nullable(), playTimeSec: CounterSchema,
  }).strict(),
  payload: z.unknown(),
}).strict();

/** 存档版本迁移函数表：按 schemaVersion 逐级向上迁移至 CURRENT_SCHEMA_VERSION。 */
type MigrationFn = (payload: unknown, registry: GameDataRegistry) => unknown;
const migrations: Partial<Record<number, MigrationFn>> = {
  1: migrateV1ToV2,
  2: (payload) => V2ToV3EngineStateSchema.parse(payload),
  3: migrateV3ToV4,
};

/** 仅使用发布时固定的下标，避免新版目标排序改变旧档的含义。 */
function migrateV3ToV4(payload: unknown, registry: GameDataRegistry): EngineState {
  const state = V3EngineStateSchema.parse(payload);
  const active: EngineState['quests']['active'] = {};
  for (const [id, entry] of Object.entries(state.quests.active)) {
    const quest = registry.quests.get(id);
    if (!quest || entry.questId !== id || entry.progress.length !== quest.objectives.length) {
      throw new Error(`Invalid legacy quest: ${id}`);
    }
    const progress: Record<string, number> = {};
    for (const objective of quest.objectives) {
      if (objective.legacyIndex === undefined) throw new Error(`Missing legacy objective index: ${id}`);
      progress[objective.id] = entry.progress[objective.legacyIndex]!;
    }
    active[id] = { questId: id, progress };
  }
  return { ...state, quests: { ...state.quests, active } };
}

/**
 * v1 → v2 存档迁移：
 * - 通过注册表还原 activeJobId 对应的种族与 0→N 转 jobHistory（缺失或非法直接抛错）；
 * - 主职 XP 取旧当前职业 XP 与旧战斗 XP 的较高值，其余旧独立职业不作为副职继承；
 * - 旧伐木 XP 迁入采矿，旧锻造 XP 保留，兼容的旧食物迁入 autoHpPotionId。
 */
function migrateV1ToV2(payload: unknown, registry: GameDataRegistry): EngineState {
  const v1 = V1EngineStateSchema.parse(payload);
  const { activeJobId, jobs, skills, combat, bank, bankVersion, equipment, ...shared } = v1;
  if (!Object.hasOwn(jobs, activeJobId)) throw new Error(`Cannot migrate v1 save: missing jobs[${activeJobId}]`);
  const activeJob = registry.jobs.get(activeJobId);
  if (!activeJob) throw new Error(`Cannot migrate v1 save: unknown activeJobId ${activeJobId}`);
  if (!registry.races.has(activeJob.raceId)) throw new Error(`Cannot migrate v1 save: unknown raceId ${activeJob.raceId}`);
  const history = [activeJob];
  const seen = new Set([activeJobId]);
  let current = activeJob;
  while (current.tier > 0) {
    const parent = current.parentJobId === null ? undefined : registry.jobs.get(current.parentJobId);
    if (!parent || seen.has(parent.id)) throw new Error(`Cannot migrate v1 save: invalid job ancestry for ${current.id}`);
    history.unshift(parent);
    seen.add(parent.id);
    current = parent;
  }
  const xp = Math.max(jobs[activeJobId]!, skills['core:skill:combat']);
  const mainSlot = {
    jobId: activeJobId, jobHistory: history.map((job) => job.id), xp, sp: 0,
    learnedSkills: {} as Record<string, number>, skillBar: [] as string[], disabledSkills: [] as string[],
    activeToggles: [] as string[], claimedCertifications: {},
  };
  const potion = combat.autoEatFoodId === null ? undefined : registry.items.get(combat.autoEatFoodId);
  const activity = v1.activeActivity;
  const monster = activity?.kind === 'combat' ? registry.monsters.get(activity.monsterId) : undefined;
  const encounter = combat.encounter;
  // 若 v1 合法配装（如主手+盾牌）在 v2 中因武器升级为双手占槽产生重叠，按固定槽位顺序保留先占位装备，并将冲突装备安全退回背包。
  const migratedBank: Record<string, number> = { ...bank };
  let migratedBankVersion = bankVersion;
  const migratedEquipment: Partial<Record<EquipmentSlot, string>> = {};
  const occupied = new Set<EquipmentSlot>();
  for (const slot of EquipmentSlotSchema.options) {
    const itemId = equipment[slot as keyof typeof equipment];
    if (itemId === undefined) continue;
    const item = registry.items.get(itemId);
    const slots = item?.occupiesSlots ?? [slot];
    if (slots.some((reserved) => occupied.has(reserved))) {
      const nextQty = (migratedBank[itemId] ?? 0) + 1;
      if (!Number.isSafeInteger(nextQty) || !Number.isSafeInteger(migratedBankVersion + 1)) {
        throw new Error(`Cannot migrate v1 save: bank capacity overflow returning ${itemId}`);
      }
      migratedBank[itemId] = nextQty;
      migratedBankVersion += 1;
    } else {
      migratedEquipment[slot] = itemId;
      for (const reserved of slots) occupied.add(reserved);
    }
  }
  return {
    ...shared, raceId: activeJob.raceId, bank: migratedBank, bankVersion: migratedBankVersion, equipment: migratedEquipment,
    skills: { 'core:skill:mining': skills['core:skill:woodcutting'], 'core:skill:smithing': skills['core:skill:smithing'], 'core:skill:herbalism': 0, 'core:skill:alchemy': 0 },
    classSlots: [mainSlot],
    activeClassSlotIndex: 0,
    combat: {
      playerHp: combat.playerHp, playerMp: 0, hpRegenAccumulatorMs: 0, mpRegenAccumulatorMs: 0,
      autoHpPotionId: potion?.category === 'consumable' && potion.consumableEffect?.healHp ? potion.id : null,
      autoHpThresholdPct: combat.autoEatThresholdPct, autoMpPotionId: null, autoMpThresholdPct: 0.5,
      autoCleansePotionId: null, autoSoulshotId: null, autoSpiritshotId: null, playerStatuses: [],
      playerCooldowns: combat.playerCooldowns, respawnCooldowns: combat.respawnCooldowns,
      encounter: encounter && {
        monsterHp: encounter.monsterHp, monsterMp: monster?.stats.maxMp ?? 0, respawnRemainingMs: encounter.respawnRemainingMs,
        playerActionMs: encounter.playerAttackMs, monsterActionMs: encounter.monsterAttackMs,
        monsterCooldowns: encounter.monsterCooldowns, monsterStatuses: [],
      },
    },
    quests: { active: {}, completed: {} },
  };
}

/** 递归按键名排序输出规范化 JSON，确保校验和不受 Go / PostgreSQL JSONB 键序重排影响。 */
function canonicalizeJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    const fields = Object.keys(object).sort().flatMap((key) => object[key] === undefined
      ? [] : [`${JSON.stringify(key)}:${canonicalizeJson(object[key])}`]);
    return `{${fields.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** 对 UTF-16LE 编码单元计算 FNV-1a 64-bit 校验和，用于检测存档意外损坏（非防篡改签名）。 */
export function computeChecksum(serialized: string): string {
  const prime = 0x100000001b3n;
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < serialized.length; index++) {
    const code = serialized.charCodeAt(index);
    hash = BigInt.asUintN(64, (hash ^ BigInt(code & 0xff)) * prime);
    hash = BigInt.asUintN(64, (hash ^ BigInt(code >>> 8)) * prime);
  }
  return `fnv1a64:${hash.toString(16).padStart(16, '0')}`;
}

/** 将当前引擎状态序列化为带规范化校验和与摘要的 SaveEnvelope。 */
export function serializeSave(engine: GameEngine, metadata: SaveMetadata): SaveEnvelope {
  const payload = parseEngineState(engine.exportState());
  const view = engine.getUiSnapshot();
  const activity = payload.activeActivity;
  const activeActionId = activity?.kind === 'gathering' ? activity.actionId
    : activity?.kind === 'crafting' ? activity.recipeId : activity?.kind === 'combat' ? activity.monsterId : null;
  const envelope: SaveEnvelope = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    contentVersion: engine.contentVersion,
    gameVersion: metadata.gameVersion,
    revision: metadata.revision,
    updatedAt: metadata.updatedAt,
    checksum: computeChecksum(canonicalizeJson(payload)),
    summary: {
      characterName: metadata.characterName,
      totalLevel: view.characterLevel + Object.values(view.skills).reduce((total, skill) => total + skill.level, 0),
      gold: payload.gold, activeActionId, playTimeSec: Math.floor(payload.elapsedMs / 1000),
    },
    payload,
  };
  MetadataSchema.parse(envelope);
  return envelope;
}

/** 校验信封格式、版本号与规范化校验和，按需执行版本迁移链并恢复为可执行 GameEngine。 */
export function deserializeSave(input: unknown, registry: GameDataRegistry): GameEngine {
  const envelope = MetadataSchema.parse(input);
  if (envelope.schemaVersion > CURRENT_SCHEMA_VERSION) throw new Error(`Unsupported save version: ${envelope.schemaVersion}`);
  if (envelope.schemaVersion >= 4 && !envelope.contentVersion) throw new Error('Missing content version');
  if (computeChecksum(canonicalizeJson(envelope.payload)) !== envelope.checksum) throw new Error('Save checksum mismatch');
  let payload: unknown = envelope.payload;
  for (let version = envelope.schemaVersion; version < CURRENT_SCHEMA_VERSION; version++) {
    const migrate = migrations[version];
    if (!migrate) throw new Error(`No migration for save version ${version}`);
    payload = migrate(payload, registry);
  }
  const state: EngineState = parseEngineState(payload);
  // v1 没有已学技能记录，需在换算经验后按原等级补齐。
  if (envelope.schemaVersion === 1) autoLearnForSlot(state.classSlots[0]!, 0, registry);
  return GameEngine.fromState(state, registry);
}
