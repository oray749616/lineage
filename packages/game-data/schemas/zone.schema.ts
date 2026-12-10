import { z } from 'zod';
import { NamespacedIdSchema } from './common.schema';

/** 狩猎/采集区域静态定义。 */
export const ZoneSchema = z.object({
  id: NamespacedIdSchema,
  recommendedLevel: z.number().int().min(1).max(99),
}).strict();

export type Zone = z.infer<typeof ZoneSchema>;
