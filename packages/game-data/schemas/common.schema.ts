import { z } from 'zod';

export const NamespacedIdSchema = z.string().regex(/^[a-z0-9_]+:[a-z0-9_]+:[a-z0-9_]+$/);
export const SkillIdSchema = z.enum(['core:skill:woodcutting', 'core:skill:smithing', 'core:skill:combat']);
export const EquipmentSlotSchema = z.enum(['weapon', 'helmet', 'chest', 'shield']);
export const ModifierStatSchema = z.enum([
  'woodcuttingIntervalMs', 'smithingIntervalMs', 'doubleDropChance', 'maxHp', 'attackPower',
  'defense', 'attackIntervalMs', 'damageTakenPct', 'healReceivedPct',
]);
export const ModifierOpSchema = z.enum(['flat', 'addPct', 'mult']);
export const ModifierEntrySchema = z.object({
  stat: ModifierStatSchema,
  op: ModifierOpSchema,
  value: z.number().finite(),
  scope: z.string().min(1).optional(),
}).strict();

export const UnlockConditionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('SKILL_LEVEL'), skillId: SkillIdSchema, minLevel: z.number().int().min(1).max(99) }).strict(),
  z.object({ type: z.literal('JOB_LEVEL'), jobId: NamespacedIdSchema, minLevel: z.number().int().min(1).max(99) }).strict(),
  z.object({ type: z.literal('ITEM_OWNED'), itemId: NamespacedIdSchema, qty: z.number().int().safe().positive() }).strict(),
]);

export type SkillId = z.infer<typeof SkillIdSchema>;
export type EquipmentSlot = z.infer<typeof EquipmentSlotSchema>;
export type ModifierStat = z.infer<typeof ModifierStatSchema>;
export type ModifierEntry = z.infer<typeof ModifierEntrySchema>;
export type UnlockCondition = z.infer<typeof UnlockConditionSchema>;
