import { z } from 'zod';
import { NamespacedIdSchema, PrimaryStatsSchema } from './common.schema';

/** 怪物静态定义：包含六维基础属性、物魔战斗数值、技能权重表、掉落表与 EXP/SP/金币奖励。 */
const counter = z.number().int().safe().nonnegative();
const stat = z.number().finite().nonnegative();
export const MonsterSchema = z.object({
  id: NamespacedIdSchema,
  zoneId: NamespacedIdSchema,
  combatLevel: counter.min(1),
  isBoss: z.boolean().default(false),
  primaryStats: PrimaryStatsSchema,
  stats: z.object({
    maxHp: counter.min(1), maxMp: counter, pAtk: stat.min(1), mAtk: stat, pDef: stat, mDef: stat,
    atkSpd: stat.min(50), castSpd: stat.min(50), pCritRate: z.number().min(0).max(1).default(0.04),
    accuracy: stat.default(0), evasion: stat.default(0),
  }).strict(),
  skills: z.array(z.object({
    skillId: NamespacedIdSchema,
    skillLevel: z.number().int().min(1).max(99).default(1),
    weight: z.number().finite().positive(),
  }).strict()).nonempty(),
  dropTableId: NamespacedIdSchema,
  xpReward: z.number().finite().positive(),
  spReward: counter,
  goldRange: z.tuple([counter, counter])
    .refine(([min, max]) => min <= max, { message: 'Inverted goldRange.' })
    .refine(([min, max]) => Number.isSafeInteger(max - min + 1), { message: 'goldRange span must be a safe integer.' }),
}).strict();

export type Monster = z.infer<typeof MonsterSchema>;
