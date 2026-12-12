import { z } from 'zod';
import { NamespacedIdSchema } from './common.schema';

/** 任务系统静态 Schema：统一支持转职、副职解锁、主线里程碑与可重复悬赏四类任务。 */
const qty = z.number().int().safe().positive();
const counter = z.number().int().safe().nonnegative();

// ID 在同一任务内唯一。已发布目标保留旧下标，仅供迁移 v2/v3 数组进度。
const identity = {
  id: NamespacedIdSchema,
  legacyIndex: counter.optional(),
};

/** 单条任务目标（击杀怪物 / 收集物品 / 制造物品 / 采集动作）。 */
export const QuestObjectiveSchema = z.discriminatedUnion('type', [
  z.object({ ...identity, type: z.literal('KILL_MONSTER'), monsterId: NamespacedIdSchema, qty }).strict(),
  z.object({ ...identity, type: z.literal('COLLECT_ITEM'), itemId: NamespacedIdSchema, qty, consumeOnTurnIn: z.boolean().default(true) }).strict(),
  z.object({ ...identity, type: z.literal('CRAFT_ITEM'), itemId: NamespacedIdSchema, qty }).strict(),
  z.object({ ...identity, type: z.literal('GATHER_ACTION'), actionId: NamespacedIdSchema, qty }).strict(),
]);
/** 任务交付奖励（经验、SP 技能点、金币与物品）。 */
export const QuestRewardSchema = z.object({
  xp: counter.default(0),
  sp: counter.default(0),
  gold: counter.default(0),
  items: z.array(z.object({ itemId: NamespacedIdSchema, qty }).strict()).default([]),
}).strict();

/** 任务定义：仅 bounty（悬赏）类型允许 repeatable 为 true。 */
export const QuestSchema = z.object({
  id: NamespacedIdSchema,
  category: z.enum(['class_transfer', 'subclass_unlock', 'milestone', 'bounty']),
  repeatable: z.boolean().default(false),
  minLevel: z.number().int().min(1).max(99).default(1),
  allowedRaceIds: z.array(NamespacedIdSchema).nonempty().optional(),
  allowedJobIds: z.array(NamespacedIdSchema).nonempty().optional(),
  prerequisiteQuestIds: z.array(NamespacedIdSchema).default([]),
  objectives: z.array(QuestObjectiveSchema).nonempty(),
  rewards: QuestRewardSchema,
}).strict().superRefine((quest, ctx) => {
  const ids = new Set<string>();
  const legacyIndices = new Set<number>();
  const prefix = quest.id.split(':')[0] + ':objective:';
  quest.objectives.forEach(({ id, legacyIndex }, index) => {
    if (!id.startsWith(prefix) || ids.has(id)) {
      ctx.addIssue({ code: 'custom', path: ['objectives', index, 'id'], message: 'Invalid or duplicate objective ID' });
    }
    ids.add(id);
    if (legacyIndex === undefined) return;
    if (legacyIndex >= quest.objectives.length || legacyIndices.has(legacyIndex)) {
      ctx.addIssue({ code: 'custom', path: ['objectives', index, 'legacyIndex'], message: 'Invalid legacy objective index' });
    }
    legacyIndices.add(legacyIndex);
  });
  if (legacyIndices.size && legacyIndices.size !== quest.objectives.length) {
    ctx.addIssue({ code: 'custom', path: ['objectives'], message: 'Incomplete legacy objective indices' });
  }
  if (quest.repeatable && quest.category !== 'bounty') {
    ctx.addIssue({ code: 'custom', path: ['repeatable'], message: 'Only bounty quests can repeat.' });
  }
});

export type QuestObjective = z.infer<typeof QuestObjectiveSchema>;
export type QuestReward = z.infer<typeof QuestRewardSchema>;
export type Quest = z.infer<typeof QuestSchema>;
