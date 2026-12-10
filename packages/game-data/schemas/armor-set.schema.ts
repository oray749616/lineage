import { z } from 'zod';
import { EquipmentGradeSchema, ModifierEntrySchema, NamespacedIdSchema } from './common.schema';

/** 套装静态定义：穿齐 requiredItemIds 激活 setModifiers，额外装备 optionalShieldId 可叠加 shieldModifiers。 */
export const ArmorSetSchema = z.object({
  id: NamespacedIdSchema,
  grade: EquipmentGradeSchema,
  requiredItemIds: z.array(NamespacedIdSchema).min(2),
  optionalShieldId: NamespacedIdSchema.optional(),
  setModifiers: z.array(ModifierEntrySchema).nonempty(),
  shieldModifiers: z.array(ModifierEntrySchema).optional(),
}).strict().superRefine((set, ctx) => {
  if (new Set(set.requiredItemIds).size !== set.requiredItemIds.length) {
    ctx.addIssue({ code: 'custom', path: ['requiredItemIds'], message: 'Duplicate required set piece.' });
  }
  if (set.shieldModifiers !== undefined && set.optionalShieldId === undefined) {
    ctx.addIssue({ code: 'custom', path: ['optionalShieldId'], message: 'Shield modifiers require optionalShieldId.' });
  }
});

export type ArmorSet = z.infer<typeof ArmorSetSchema>;
