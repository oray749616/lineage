import { EquipmentSlotSchema, NamespacedIdSchema } from '@lineage/game-data';
import { z } from 'zod';
import { MAX_SUBCLASS_SLOTS, MONSTER_RESPAWN_MS, TICK_MS } from '../contracts';
import type { EngineState } from '../contracts';

/**
 * 引擎动态状态 Zod 校验 Schema：
 * GameEngine.fromState、serializeSave 与 deserializeSave 共用同一份严格校验，
 * 同时保留 V1EngineStateSchema 专供 v1 → v2 旧档迁移校验。
 */
export const CounterSchema = z.number().int().safe().nonnegative();
const XpSchema = z.number().finite().nonnegative();
const U32Schema = z.number().int().min(0).max(0xffffffff);
const ids = z.array(NamespacedIdSchema);
const nullableId = NamespacedIdSchema.nullable();
const pct = z.number().min(0).max(1);
const cooldowns = z.record(NamespacedIdSchema, CounterSchema.min(1));
const respawnCooldowns = z.record(NamespacedIdSchema, CounterSchema.min(1).max(MONSTER_RESPAWN_MS).multipleOf(TICK_MS));
const respawnRemainingMs = CounterSchema.max(MONSTER_RESPAWN_MS).multipleOf(TICK_MS);
const shared = {
  rngState: z.tuple([U32Schema, U32Schema, U32Schema, U32Schema]).refine((state) => state.some((value) => value !== 0)),
  tick: CounterSchema,
  elapsedMs: CounterSchema,
  tickAccumulatorMs: z.number().finite().nonnegative().lt(TICK_MS),
  gold: CounterSchema,
  bank: z.record(NamespacedIdSchema, CounterSchema.min(1)),
  bankVersion: CounterSchema,
  activeActivity: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('gathering'), actionId: NamespacedIdSchema, progressMs: CounterSchema }).strict(),
    z.object({ kind: z.literal('crafting'), recipeId: NamespacedIdSchema, progressMs: CounterSchema }).strict(),
    z.object({ kind: z.literal('combat'), monsterId: NamespacedIdSchema }).strict(),
  ]).nullable(),
  monstersDefeated: z.record(NamespacedIdSchema, CounterSchema.min(1)),
};
/** 时间守恒不变量：累计 tick 数乘以固定步长必须严格等于 elapsedMs。 */
const validTime = (state: { tick: number; elapsedMs: number }) => state.tick * TICK_MS === state.elapsedMs;
/** 怪物生死状态不变量：monsterHp === 0 当且仅当处于刷新倒计时中。 */
const validRespawn = (encounter: { monsterHp: number; respawnRemainingMs: number }) =>
  (encounter.monsterHp === 0) === (encounter.respawnRemainingMs > 0);
const timeIssue = { message: 'Tick and elapsed time disagree' };
const respawnIssue = { message: 'Monster HP and respawn state disagree' };

/** M1 v1 旧档载荷 Schema（仅用于 migrateV1ToV2 校验旧档合法性）。 */
export const V1EngineStateSchema = z.object({
  ...shared,
  skills: z.object({ 'core:skill:woodcutting': XpSchema, 'core:skill:smithing': XpSchema, 'core:skill:combat': XpSchema }).strict(),
  jobs: z.record(NamespacedIdSchema, XpSchema),
  activeJobId: NamespacedIdSchema,
  equipment: z.record(z.enum(['weapon', 'helmet', 'chest', 'shield']), NamespacedIdSchema),
  combat: z.object({
    playerHp: CounterSchema.min(1), autoEatFoodId: nullableId, autoEatThresholdPct: pct,
    playerCooldowns: cooldowns, respawnCooldowns,
    encounter: z.object({
      monsterHp: CounterSchema, respawnRemainingMs, playerAttackMs: CounterSchema, monsterAttackMs: CounterSchema,
      monsterCooldowns: cooldowns,
    }).strict().refine(validRespawn, respawnIssue).nullable(),
  }).strict(),
}).strict().refine(validTime, timeIssue);

const ClassSlotStateSchema = z.object({
  jobId: NamespacedIdSchema, jobHistory: ids.nonempty(), xp: XpSchema, sp: CounterSchema,
  learnedSkills: z.record(NamespacedIdSchema, CounterSchema.min(1).max(99)),
  skillBar: ids, disabledSkills: ids, activeToggles: ids,
  claimedCertifications: z.record(z.enum(['65', '70', '75']), NamespacedIdSchema),
}).strict().refine((slot) => slot.jobHistory.at(-1) === slot.jobId, { message: 'Current job must end the job history' });
const statuses = z.array(z.object({
  statusId: NamespacedIdSchema, remainingMs: CounterSchema.min(1), stacks: CounterSchema.min(1).max(20),
  tickAccumulatorMs: CounterSchema, sourceSkillId: NamespacedIdSchema,
}).strict());
/** v2 引擎权威动态状态 Schema（含主副职业槽位、12 装备槽、HP/MP/状态与任务进度）。 */
export const EngineStateSchema = z.object({
  ...shared,
  raceId: NamespacedIdSchema,
  skills: z.object({ 'core:skill:mining': XpSchema, 'core:skill:smithing': XpSchema, 'core:skill:herbalism': XpSchema, 'core:skill:alchemy': XpSchema }).strict(),
  classSlots: z.array(ClassSlotStateSchema).min(1).max(1 + MAX_SUBCLASS_SLOTS),
  activeClassSlotIndex: CounterSchema,
  equipment: z.record(EquipmentSlotSchema, NamespacedIdSchema),
  combat: z.object({
    playerHp: CounterSchema.min(1), playerMp: CounterSchema,
    hpRegenAccumulatorMs: CounterSchema, mpRegenAccumulatorMs: CounterSchema,
    autoHpPotionId: nullableId, autoHpThresholdPct: pct, autoMpPotionId: nullableId, autoMpThresholdPct: pct,
    autoCleansePotionId: nullableId, autoSoulshotId: nullableId, autoSpiritshotId: nullableId,
    playerCooldowns: cooldowns, playerStatuses: statuses, respawnCooldowns,
    encounter: z.object({
      monsterHp: CounterSchema, monsterMp: CounterSchema, respawnRemainingMs,
      playerActionMs: CounterSchema, monsterActionMs: CounterSchema, monsterCooldowns: cooldowns, monsterStatuses: statuses,
    }).strict().refine(validRespawn, respawnIssue).nullable(),
  }).strict(),
  quests: z.object({
    active: z.record(NamespacedIdSchema, z.object({ questId: NamespacedIdSchema, progress: z.array(CounterSchema) }).strict()),
    completed: z.record(NamespacedIdSchema, CounterSchema.min(1)),
  }).strict(),
}).strict().refine(validTime, timeIssue).refine((state) => state.activeClassSlotIndex < state.classSlots.length, {
  path: ['activeClassSlotIndex'], message: 'Active class slot does not exist',
});

/** 解析并校验未知输入为合法 EngineState，失败时抛出 ZodError。 */
export function parseEngineState(input: unknown): EngineState {
  return EngineStateSchema.parse(input);
}
