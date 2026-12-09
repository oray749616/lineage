import { z } from 'zod';
import { ModifierEntrySchema, NamespacedIdSchema, UnlockConditionSchema } from './common.schema';

export const JobSchema = z.object({
  id: NamespacedIdSchema,
  tier: z.number().int().safe().positive(),
  unlockConditions: z.array(UnlockConditionSchema),
  baseStatGrowthPerLevel: z.object({
    maxHp: z.number().finite().nonnegative(),
    attackPower: z.number().finite().nonnegative(),
    defense: z.number().finite().nonnegative(),
  }).strict(),
  passiveModifiers: z.array(ModifierEntrySchema),
  unlockedSkillIds: z.array(NamespacedIdSchema).nonempty(),
}).strict();

export type Job = z.infer<typeof JobSchema>;
