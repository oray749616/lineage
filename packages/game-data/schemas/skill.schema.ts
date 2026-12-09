import { z } from 'zod';
import { NamespacedIdSchema, SkillIdSchema } from './common.schema';

const ActionFields = z.object({
  id: NamespacedIdSchema,
  skillId: SkillIdSchema,
  requiredLevel: z.number().int().min(1).max(99),
  baseIntervalMs: z.number().int().safe().min(400),
  xpReward: z.number().finite().positive(),
  outputItemId: NamespacedIdSchema,
  outputQty: z.number().int().safe().positive(),
});

export const GatheringActionSchema = ActionFields.extend({ skillId: z.literal('core:skill:woodcutting') }).strict();
export const CraftingRecipeSchema = ActionFields.extend({
  skillId: z.literal('core:skill:smithing'),
  inputs: z.array(z.object({ itemId: NamespacedIdSchema, qty: z.number().int().safe().positive() }).strict()).nonempty(),
}).strict();

export const CombatSkillEffectSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('DEAL_DAMAGE'), damageType: z.string().min(1), scalingStat: z.literal('attackPower'), ratio: z.number().finite().positive() }).strict(),
  z.object({ type: z.literal('HEAL_SELF'), ratioOfDamage: z.number().finite().nonnegative().optional(), flat: z.number().finite().nonnegative().optional() }).strict(),
  z.object({ type: z.literal('APPLY_STATUS'), statusId: NamespacedIdSchema, chance: z.number().min(0).max(1), durationMs: z.number().int().safe().min(100) }).strict(),
]);

export const CombatSkillSchema = z.object({
  id: NamespacedIdSchema,
  cooldownMs: z.number().int().safe().nonnegative(),
  effects: z.array(CombatSkillEffectSchema).nonempty(),
  customHandler: NamespacedIdSchema.optional(),
}).strict().superRefine(({ effects }, ctx) => {
  effects.forEach((effect, index) => {
    if (effect.type === 'HEAL_SELF' && (effect.flat === undefined) === (effect.ratioOfDamage === undefined)) {
      ctx.addIssue({ code: 'custom', path: ['effects', index], message: 'Specify exactly one of flat and ratioOfDamage.' });
    }
  });
});

export type GatheringAction = z.infer<typeof GatheringActionSchema>;
export type CraftingRecipe = z.infer<typeof CraftingRecipeSchema>;
export type CombatSkill = z.infer<typeof CombatSkillSchema>;
