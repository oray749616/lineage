import { z } from 'zod';
import { NamespacedIdSchema } from './common.schema';

/** 怪物掉落表定义：每次击杀按权重抽取 rolls 次，itemId 为 null 表示空掉落。 */
export const DropTableSchema = z.object({
  id: NamespacedIdSchema,
  rolls: z.number().int().safe().positive(),
  entries: z.array(z.object({
    itemId: NamespacedIdSchema.nullable(),
    weight: z.number().finite().positive(),
    minQty: z.number().int().safe().positive(),
    maxQty: z.number().int().safe().positive(),
  }).strict()
    .refine(({ minQty, maxQty }) => minQty <= maxQty, { path: ['maxQty'], message: 'minQty exceeds maxQty.' })
    .refine(({ minQty, maxQty }) => Number.isSafeInteger(maxQty - minQty + 1), {
      path: ['maxQty'], message: 'Drop quantity span must be a safe integer.',
    })).nonempty(),
}).strict();

export type DropTable = z.infer<typeof DropTableSchema>;
