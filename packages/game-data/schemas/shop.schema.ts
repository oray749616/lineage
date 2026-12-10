import { z } from 'zod';
import { NamespacedIdSchema, UnlockConditionSchema } from './common.schema';

/** NPC 商店单条商品配置：支持按捆售卖（bundleQty）与条件解锁。 */
export const ShopListingSchema = z.object({
  itemId: NamespacedIdSchema,
  buyPrice: z.number().int().safe().positive(),
  bundleQty: z.number().int().safe().positive().default(1),
  unlockConditions: z.array(UnlockConditionSchema).default([]),
}).strict();

/** 分类 NPC 商店定义（杂货/装备/工匠材料），同一商店内禁止重复上架相同 itemId。 */
export const ShopSchema = z.object({
  id: NamespacedIdSchema,
  category: z.enum(['general', 'equipment', 'crafting']),
  zoneId: NamespacedIdSchema.optional(),
  listings: z.array(ShopListingSchema).nonempty(),
}).strict().superRefine(({ listings }, ctx) => {
  const seen = new Set<string>();
  listings.forEach(({ itemId }, index) => {
    if (seen.has(itemId)) ctx.addIssue({ code: 'custom', path: ['listings', index, 'itemId'], message: 'Duplicate shop listing.' });
    seen.add(itemId);
  });
});

export type ShopListing = z.infer<typeof ShopListingSchema>;
export type Shop = z.infer<typeof ShopSchema>;
