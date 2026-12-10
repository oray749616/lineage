import { z } from 'zod';
import { ModifierEntrySchema, NamespacedIdSchema, PrimaryStatsSchema, UnlockConditionSchema } from './common.schema';

/** 职业与副职业认证静态 Schema（0→1→2→3 转树状结构 + 65/70/75 级副职认证被动）。 */
const level = z.number().int().min(1).max(99);
const counter = z.number().int().safe().nonnegative();
const growth = z.number().finite().nonnegative();

/** 职业可学习技能条目：支持按角色等级与 SP/金币学习，或达到等级自动习得。 */
export const JobLearnableSkillSchema = z.object({
  skillId: NamespacedIdSchema,
  skillLevel: level,
  requiredLevel: level,
  spCost: counter,
  goldCost: counter.default(0),
  autoLearn: z.boolean().default(false),
}).strict();

/**
 * 职业静态定义：
 * - tier 0（初始职业）必须无 parentJobId 且显式声明六维基底 basePrimaryStats；
 * - tier 1~3（一/二/三转）必须指向同种族低一阶的 parentJobId。
 */
export const JobSchema = z.object({
  id: NamespacedIdSchema,
  raceId: NamespacedIdSchema,
  tier: z.number().int().min(0).max(3),
  parentJobId: NamespacedIdSchema.nullable(),
  archetype: z.enum(['fighter', 'mystic']),
  canBeSubclass: z.boolean().default(true),
  unlockConditions: z.array(UnlockConditionSchema),
  basePrimaryStats: PrimaryStatsSchema.optional(),
  baseStatGrowthPerLevel: z.object({ maxHp: growth, maxMp: growth, pAtk: growth, mAtk: growth, pDef: growth, mDef: growth }).strict(),
  passiveModifiers: z.array(ModifierEntrySchema),
  learnableSkills: z.array(JobLearnableSkillSchema),
}).strict().superRefine((job, ctx) => {
  if ((job.tier === 0) !== (job.parentJobId === null)) {
    ctx.addIssue({ code: 'custom', path: ['parentJobId'], message: 'Only tier-0 jobs have no parent.' });
  }
  if (job.tier === 0 && !job.basePrimaryStats) {
    ctx.addIssue({ code: 'custom', path: ['basePrimaryStats'], message: 'Tier-0 jobs require basePrimaryStats.' });
  }
});
/** 副职业 65/70/75 级可领取的通用认证被动定义（对主副全职业永久生效）。 */
export const SubclassCertificationSchema = z.object({
  id: NamespacedIdSchema,
  allowedSubclassLevels: z.array(z.union([z.literal(65), z.literal(70), z.literal(75)])).nonempty()
    .refine((tiers) => new Set(tiers).size === tiers.length, { message: 'Subclass certification tiers must be unique.' }),
  maxLevel: z.number().int().min(1).max(6),
  modifiersPerLevel: z.array(ModifierEntrySchema).nonempty(),
}).strict();

export type Job = z.infer<typeof JobSchema>;
export type JobLearnableSkill = z.infer<typeof JobLearnableSkillSchema>;
export type SubclassCertification = z.infer<typeof SubclassCertificationSchema>;
