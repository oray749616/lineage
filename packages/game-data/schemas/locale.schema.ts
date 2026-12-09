import { z } from 'zod';
import { NamespacedIdSchema, SkillIdSchema } from './common.schema';

const LocaleEntrySchema = z.object({ name: z.string().trim().min(1), desc: z.string().trim().min(1) }).strict();

export const LocalePackSchema = z.object({
  entities: z.record(NamespacedIdSchema, LocaleEntrySchema),
  skills: z.record(SkillIdSchema, LocaleEntrySchema),
}).strict();

export type LocalePack = z.infer<typeof LocalePackSchema>;
