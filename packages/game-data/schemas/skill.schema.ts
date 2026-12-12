import { z } from 'zod';
import { CraftingSkillIdSchema, DamageTypeSchema, GatheringSkillIdSchema, ModifierEntrySchema, NamespacedIdSchema, WeaponTypeSchema } from './common.schema';

/** 生活技能动作（采集/制造）与分级战斗技能静态 Schema。 */
const level = z.number().int().min(1).max(99);
const counter = z.number().int().safe().nonnegative();
const nonnegative = z.number().finite().nonnegative();
const positive = z.number().finite().positive();

/** 采集与制造动作共享的基础字段。 */
const ActionFields = z.object({
  id: NamespacedIdSchema,
  requiredLevel: level,
  baseIntervalMs: counter.min(400),
  xpReward: counter.min(1),
  outputItemId: NamespacedIdSchema,
  outputQty: counter.min(1),
});

/** 采集动作定义（采矿 / 采药）。 */
export const GatheringActionSchema = ActionFields.extend({
  skillId: GatheringSkillIdSchema,
  zoneId: NamespacedIdSchema.optional(),
}).strict();

/** 制造配方定义（锻造 / 炼金），支持原料消耗与可选金币费用。 */
export const CraftingRecipeSchema = ActionFields.extend({
  skillId: CraftingSkillIdSchema,
  goldCost: counter.default(0),
  inputs: z.array(z.object({ itemId: NamespacedIdSchema, qty: counter.min(1) }).strict()).nonempty(),
}).strict();

/** 声明式战斗技能效果：覆盖物/魔伤害、直接/吸血治疗、回蓝、上状态与净化。 */
export const CombatSkillEffectSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('DEAL_DAMAGE'), damageType: DamageTypeSchema, scalingStat: z.enum(['pAtk', 'mAtk']),
    power: nonnegative.default(0), ratio: positive.default(1), canCrit: z.boolean().default(true), ignoreShield: z.boolean().default(false),
  }).strict(),
  z.object({
    type: z.literal('HEAL_SELF'), ratioOfDamage: nonnegative.optional(),
    flat: nonnegative.optional(), mAtkRatio: nonnegative.optional(), maxHpPct: z.number().finite().gt(0).max(1).optional(),
  }).strict(),
  z.object({ type: z.literal('RESTORE_MP'), flat: positive }).strict(),
  z.object({
    type: z.literal('APPLY_STATUS'), target: z.enum(['self', 'enemy']), statusId: NamespacedIdSchema,
    chance: z.number().min(0).max(1), durationMs: counter.min(100).multipleOf(100),
  }).strict(),
  z.object({
    type: z.literal('CLEANSE'), maxCount: z.number().int().min(1).max(10).default(1),
    stackGroups: z.array(z.string().trim().min(1)).nonempty()
      .refine((groups) => new Set(groups).size === groups.length, { message: 'Cleanse stack groups must be unique.' }).optional(),
  }).strict(),
]);
/** 单个技能等级的配置阶梯（同一 skillId 可按 1..N 连续扩展等级）。 */
export const CombatSkillLevelSchema = z.object({
  level,
  mpCost: counter.default(0),
  hpCost: counter.default(0),
  castTimeMs: counter.default(0),
  cooldownMs: counter.default(0),
  passiveModifiers: z.array(ModifierEntrySchema).optional(),
  toggleStatusId: NamespacedIdSchema.optional(),
  effects: z.array(CombatSkillEffectSchema).optional(),
}).strict();

/**
 * 战斗技能静态定义：
 * - levels 必须从 1 开始严格连续递增；
 * - passive 仅允许 passiveModifiers，toggle 仅允许 toggleStatusId，其余主动/增益/歌舞类仅允许 effects；
 * - HEAL_SELF 在“伤害吸血（ratioOfDamage）”与“直接治疗（flat / mAtkRatio / maxHpPct）”之间二选一。
 */
export const CombatSkillSchema = z.object({
  id: NamespacedIdSchema,
  kind: z.enum(['passive', 'active', 'buff', 'toggle', 'song', 'dance']),
  requiredWeaponTypes: z.array(WeaponTypeSchema).nonempty().optional(),
  requiresShield: z.boolean().default(false),
  levels: z.array(CombatSkillLevelSchema).nonempty(),
  customHandler: NamespacedIdSchema.optional(),
}).strict().superRefine(({ kind, levels }, ctx) => {
  levels.forEach(({ level, passiveModifiers, toggleStatusId, effects }, index) => {
    const issue = (field: string, message: string) => ctx.addIssue({ code: 'custom', path: ['levels', index, field], message });
    if (level !== index + 1) issue('level', 'Skill levels must be contiguous starting at 1.');
    if (kind === 'passive') {
      if (!passiveModifiers?.length || effects !== undefined || toggleStatusId !== undefined) issue('passiveModifiers', 'Passive levels require only passive modifiers.');
    } else if (kind === 'toggle') {
      if (!toggleStatusId || effects !== undefined || passiveModifiers !== undefined) issue('toggleStatusId', 'Toggle levels require only a toggle status.');
    } else if (!effects?.length || passiveModifiers !== undefined || toggleStatusId !== undefined) {
      issue('effects', 'Castable levels require only skill effects.');
    }
    effects?.forEach((effect, effectIndex) => {
      if (effect.type !== 'HEAL_SELF') return;
      const drain = effect.ratioOfDamage !== undefined;
      const direct = effect.flat !== undefined || effect.mAtkRatio !== undefined || effect.maxHpPct !== undefined;
      if (drain === direct) ctx.addIssue({ code: 'custom', path: ['levels', index, 'effects', effectIndex], message: 'Specify damage-based or direct healing, not both.' });
    });
  });
});

export type GatheringAction = z.infer<typeof GatheringActionSchema>;
export type CraftingRecipe = z.infer<typeof CraftingRecipeSchema>;
export type CombatSkillEffect = z.infer<typeof CombatSkillEffectSchema>;
export type CombatSkillLevel = z.infer<typeof CombatSkillLevelSchema>;
export type CombatSkill = z.infer<typeof CombatSkillSchema>;
