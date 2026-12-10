import { z } from 'zod';
import { DamageTypeSchema, ModifierEntrySchema, NamespacedIdSchema, StatusCategorySchema, StatusControlSchema, StatusResistStatSchema } from './common.schema';

/**
 * 统一异常状态与增益静态 Schema（覆盖 Buff / Debuff / 歌舞 / Toggle 开关）：
 * - 同 stackGroup 内由 stackOrder 决定高级覆盖低级、同级刷新时长；
 * - 任一周期效果（DoT / HoT / 开关持续耗蓝）都必须声明 100ms 整数倍的 tickIntervalMs。
 */
const positive = z.number().finite().positive();
export const StatusEffectSchema = z.object({
  id: NamespacedIdSchema,
  category: StatusCategorySchema,
  /** 互斥分组名，同组状态按 stackOrder 比较优先级。 */
  stackGroup: z.string().trim().min(1),
  stackOrder: z.number().int().safe().nonnegative(),
  maxStacks: z.number().int().min(1).max(20).default(1),
  /** 抵抗该状态时参照的防守方六维（con / men / none）。 */
  resistStat: StatusResistStatSchema.default('none'),
  cleanseable: z.boolean().default(true),
  persistOnDeath: z.boolean().default(false),
  control: StatusControlSchema.optional(),
  /** 受击是否立刻解除（如睡眠）。 */
  breakOnDamage: z.boolean().default(false),
  tickIntervalMs: z.number().int().safe().min(100).multipleOf(100).optional(),
  dotDamagePerTick: positive.optional(),
  dotDamageType: DamageTypeSchema.optional(),
  hotHpPerTick: positive.optional(),
  hotMpPerTick: positive.optional(),
  mpDrainPerTick: positive.optional(),
  modifiers: z.array(ModifierEntrySchema).default([]),
}).strict().superRefine((status, ctx) => {
  const periodic = [status.dotDamagePerTick, status.hotHpPerTick, status.hotMpPerTick, status.mpDrainPerTick];
  if (periodic.some((value) => value !== undefined) && status.tickIntervalMs === undefined) {
    ctx.addIssue({ code: 'custom', path: ['tickIntervalMs'], message: 'Periodic effects require tickIntervalMs.' });
  }
  if (status.dotDamagePerTick !== undefined && status.dotDamageType === undefined) {
    ctx.addIssue({ code: 'custom', path: ['dotDamageType'], message: 'Periodic damage requires dotDamageType.' });
  }
});

export type StatusEffect = z.infer<typeof StatusEffectSchema>;
