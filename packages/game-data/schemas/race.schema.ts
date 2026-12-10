import { z } from 'zod';
import { ModifierEntrySchema, NamespacedIdSchema } from './common.schema';

/** 种族静态定义：声明可选初始 0 转职业与常驻种族被动修饰符。 */
export const RaceSchema = z.object({
  id: NamespacedIdSchema,
  /** 建角时可选的 0 转职业 ID 列表（均须归属该种族且 tier === 0）。 */
  starterJobIds: z.array(NamespacedIdSchema).nonempty(),
  racialModifiers: z.array(ModifierEntrySchema),
}).strict();

export type Race = z.infer<typeof RaceSchema>;
