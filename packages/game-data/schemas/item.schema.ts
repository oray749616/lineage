import { z } from 'zod';
import { EquipmentSlotSchema, ModifierEntrySchema, NamespacedIdSchema } from './common.schema';

export const ItemSchema = z.object({
  id: NamespacedIdSchema,
  category: z.enum(['material', 'weapon', 'armor', 'food', 'misc']),
  sellPrice: z.number().int().safe().nonnegative(),
  equipSlot: EquipmentSlotSchema.optional(),
  healAmount: z.number().int().safe().positive().optional(),
  modifiers: z.array(ModifierEntrySchema).optional(),
}).strict().superRefine((item, ctx) => {
  if (item.category === 'food' && item.healAmount === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['healAmount'],
      message: 'Food items must specify a positive healAmount.',
    });
  }
});

export type Item = z.infer<typeof ItemSchema>;
