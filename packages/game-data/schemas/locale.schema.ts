import { z } from 'zod';
import { NamespacedIdSchema, SkillIdSchema } from './common.schema';

/** 语言包文案 Schema：所有可见名称与描述集中于此，引擎零硬编码文案。 */
const LocaleEntrySchema = z.object({ name: z.string().trim().min(1), desc: z.string().trim().min(1) }).strict();

export const LocalePackSchema = z.object({
  entities: z.record(NamespacedIdSchema, LocaleEntrySchema),
  skills: z.record(SkillIdSchema, LocaleEntrySchema),
}).strict();

export type LocalePack = z.infer<typeof LocalePackSchema>;
