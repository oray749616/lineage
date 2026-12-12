import { EquipmentSlotSchema, NamespacedIdSchema } from '@lineage/game-data';
import { z } from 'zod';
import { MAX_SUBCLASS_SLOTS, MONSTER_RESPAWN_MS, TICK_MS } from '../contracts';
import type { EngineState } from '../contracts';
import { XP_PER_LEGACY_POINT } from '../core/xp';

/**
 * 引擎动态状态 Zod 校验 Schema：
 * GameEngine.fromState、serializeSave 与 deserializeSave 共用同一份严格校验，
 * 旧档按版本校验并迁移。
 */
export const CounterSchema = z.number().int().safe().nonnegative();
const legacyXp = z.number().finite().nonnegative();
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
  skills: z.object({ 'core:skill:woodcutting': legacyXp, 'core:skill:smithing': legacyXp, 'core:skill:combat': legacyXp }).strict(),
  jobs: z.record(NamespacedIdSchema, legacyXp),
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

const classSlotSchema = (xp: z.ZodType<number>) => z.object({
  jobId: NamespacedIdSchema, jobHistory: ids.nonempty(), xp, sp: CounterSchema,
  learnedSkills: z.record(NamespacedIdSchema, CounterSchema.min(1).max(99)),
  skillBar: ids, disabledSkills: ids, activeToggles: ids,
  claimedCertifications: z.record(z.enum(['65', '70', '75']), NamespacedIdSchema),
}).strict().refine((slot) => slot.jobHistory.at(-1) === slot.jobId, { message: 'Current job must end the job history' });
const statuses = z.array(z.object({
  statusId: NamespacedIdSchema, remainingMs: CounterSchema.min(1), stacks: CounterSchema.min(1).max(20),
  tickAccumulatorMs: CounterSchema, sourceSkillId: NamespacedIdSchema,
}).strict());
/** v2 与 v3 状态结构相同，仅经验单位与取值范围不同。 */
const engineStateSchema = <P extends z.ZodTypeAny>(xp: z.ZodType<number>, progress: P) => z.object({
  ...shared,
  raceId: NamespacedIdSchema,
  skills: z.object({ 'core:skill:mining': xp, 'core:skill:smithing': xp, 'core:skill:herbalism': xp, 'core:skill:alchemy': xp }).strict(),
  classSlots: z.array(classSlotSchema(xp)).min(1).max(1 + MAX_SUBCLASS_SLOTS),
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
    active: z.record(NamespacedIdSchema, z.object({ questId: NamespacedIdSchema, progress }).strict()),
    completed: z.record(NamespacedIdSchema, CounterSchema.min(1)),
  }).strict(),
}).strict().refine(validTime, timeIssue).refine((state) => state.activeClassSlotIndex < state.classSlots.length, {
  path: ['activeClassSlotIndex'], message: 'Active class slot does not exist',
});

export const EngineStateSchema = engineStateSchema(CounterSchema, z.record(NamespacedIdSchema, CounterSchema));
export const V3EngineStateSchema = engineStateSchema(CounterSchema, z.array(CounterSchema));
export const V2ToV3EngineStateSchema = engineStateSchema(
  legacyXp.transform((xp) => Math.floor(xp * XP_PER_LEGACY_POINT)).pipe(CounterSchema),
  z.array(CounterSchema),
);

/** 解析并校验未知输入为合法 EngineState，失败时抛出 ZodError。 */
export function parseEngineState(input: unknown): EngineState {
  return EngineStateSchema.parse(input);
}
