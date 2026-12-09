import { z } from 'zod';
import { NamespacedIdSchema } from './common.schema';

export const DropTableSchema = z.object({
  id: NamespacedIdSchema,
  rolls: z.number().int().safe().positive(),
  entries: z.array(z.object({
    itemId: NamespacedIdSchema.nullable(),
    weight: z.number().finite().positive(),
    minQty: z.number().int().safe().positive(),
    maxQty: z.number().int().safe().positive(),
  }).strict()).nonempty(),
}).strict();

export type DropTable = z.infer<typeof DropTableSchema>;
