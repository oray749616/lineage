import { z } from 'zod';
import { NamespacedIdSchema } from './common.schema';

const gold = z.number().int().safe().nonnegative();

export const MonsterSchema = z.object({
  id: NamespacedIdSchema,
  zoneId: NamespacedIdSchema,
  combatLevel: z.number().int().safe().positive(),
  stats: z.object({
    maxHp: z.number().int().safe().positive(),
    attackIntervalMs: z.number().int().safe().min(400),
    attackPower: z.number().finite().min(1),
    defense: z.number().finite().nonnegative(),
  }).strict(),
  skills: z.array(z.object({ skillId: NamespacedIdSchema, weight: z.number().finite().positive() }).strict()).nonempty(),
  dropTableId: NamespacedIdSchema,
  xpReward: z.number().finite().positive(),
  goldRange: z.tuple([gold, gold]),
}).strict();

export type Monster = z.infer<typeof MonsterSchema>;
