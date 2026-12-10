import { z } from 'zod';

/**
 * 静态数据包通用基础 Schema：
 * 统一约束三段式命名空间 ID、辅助生活技能、六维属性、12 装备槽位、修饰符与解锁条件。
 */

/** 可读三段式实体 ID（namespace:type:slug），禁用自增数字 ID。 */
export const NamespacedIdSchema = z.string().regex(/^[a-z0-9_]+:[a-z0-9_]+:[a-z0-9_]+$/);

/** 采集类生活技能（采矿 / 采药）。 */
export const GatheringSkillIdSchema = z.enum(['core:skill:mining', 'core:skill:herbalism']);

/** 制造类生活技能（锻造 / 炼金）。 */
export const CraftingSkillIdSchema = z.enum(['core:skill:smithing', 'core:skill:alchemy']);

/** 全部辅助生活技能 ID（战斗成长由职业等级与 SP 独立承载）。 */
export const SkillIdSchema = z.enum(['core:skill:mining', 'core:skill:smithing', 'core:skill:herbalism', 'core:skill:alchemy']);

/** 采集技能到耗时修饰符的穷尽映射，避免引擎源码硬编码具体技能 ID。 */
export const GATHERING_INTERVAL_STAT: Readonly<Record<GatheringSkillId, ModifierStat>> = Object.freeze({
  'core:skill:mining': 'miningIntervalMs',
  'core:skill:herbalism': 'herbalismIntervalMs',
});

/** 制造技能到耗时修饰符的穷尽映射，新增制造技能时由 TypeScript 强制补齐。 */
export const CRAFTING_INTERVAL_STAT: Readonly<Record<CraftingSkillId, ModifierStat>> = Object.freeze({
  'core:skill:smithing': 'smithingIntervalMs',
  'core:skill:alchemy': 'alchemyIntervalMs',
});

/** 《天堂2》角色与怪物的六维基础属性。 */
export const PrimaryStatSchema = z.enum(['str', 'dex', 'con', 'int', 'wit', 'men']);
const statInt = z.number().int().min(1).max(99);
export const PrimaryStatsSchema = z.object({ str: statInt, dex: statInt, con: statInt, int: statInt, wit: statInt, men: statInt }).strict();

/** 装备与灵魂弹/魔灵弹品级（对应 1/20/40/52/61/76 级门槛）。 */
export const EquipmentGradeSchema = z.enum(['NG', 'D', 'C', 'B', 'A', 'S']);
export const GRADE_MIN_LEVEL: Readonly<Record<EquipmentGrade, number>> = Object.freeze({ NG: 1, D: 20, C: 40, B: 52, A: 61, S: 76 });

/**
 * 角色纸娃娃 12 个实际装备槽位。
 * 注意：此枚举顺序同时也是 ModifierPipeline 汇总装备修饰符的固定遍历顺序，
 * 用于防止 JSON 键序差异导致浮点乘区漂移。
 */
export const EquipmentSlotSchema = z.enum(['weapon', 'shield', 'helmet', 'chest', 'legs', 'gloves', 'boots', 'necklace', 'earring1', 'earring2', 'ring1', 'ring2']);

/** 物品配置声明的可穿戴槽位类型（耳环与戒指不区分左右槽）。 */
export const ItemEquipSlotSchema = z.enum(['weapon', 'shield', 'helmet', 'chest', 'legs', 'gloves', 'boots', 'necklace', 'earring', 'ring']);

/** 判断物品声明的 equipSlot 是否允许穿戴到目标实际槽位（支持耳环/戒指双槽）。 */
export function isSlotCompatible(itemSlot: ItemEquipSlot, targetSlot: EquipmentSlot): boolean {
  if (itemSlot === 'earring') return targetSlot === 'earring1' || targetSlot === 'earring2';
  if (itemSlot === 'ring') return targetSlot === 'ring1' || targetSlot === 'ring2';
  return itemSlot === targetSlot;
}

/** 武器细分类型，用于驱动武器精通被动与技能武器前置校验。 */
export const WeaponTypeSchema = z.enum(['sword', 'two_hand_sword', 'blunt', 'two_hand_blunt', 'dagger', 'bow', 'polearm', 'fist', 'dual', 'staff']);

/** 防具/饰品材质分类（重甲/轻甲/法袍/盾牌/饰品），用于驱动护甲精通。 */
export const ArmorTypeSchema = z.enum(['heavy', 'light', 'robe', 'shield', 'jewelry']);
export const DamageTypeSchema = z.enum(['physical', 'magic']);
export const StatusCategorySchema = z.enum(['buff', 'debuff', 'song', 'dance', 'toggle']);
export const StatusControlSchema = z.enum(['stun', 'sleep', 'silence', 'root']);
export const StatusResistStatSchema = z.enum(['con', 'men', 'none']);

/** 统一修饰符管线可汇总的全部属性维度（六维 / 生活技能 / 战斗衍生属性 / 状态抗性）。 */
export const ModifierStatSchema = z.enum([
  ...PrimaryStatSchema.options, 'miningIntervalMs', 'herbalismIntervalMs', 'smithingIntervalMs', 'alchemyIntervalMs',
  'doubleDropChance', 'maxHp', 'maxMp', 'hpRegen', 'mpRegen', 'pAtk', 'mAtk', 'pDef', 'mDef', 'atkSpd', 'castSpd',
  'pCritRate', 'mCritRate', 'critDamage', 'accuracy', 'evasion', 'damageTakenPct', 'healReceivedPct', 'mpCostPct', 'lifeStealPct',
  'stunResist', 'sleepResist', 'silenceResist', 'rootResist', 'dotResist',
]);

/** 修饰符运算类型：flat（加算）→ addPct（百分比累加）→ mult（独立乘区）。 */
export const ModifierOpSchema = z.enum(['flat', 'addPct', 'mult']);

/** 条件修饰符触发门槛（如重甲精通/单手剑精通；Step 1 暂由校验门禁拦截，Step 2 放开）。 */
export const ModifierConditionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('WEAPON_TYPE'), weaponTypes: z.array(WeaponTypeSchema).nonempty() }).strict(),
  z.object({ type: z.literal('ARMOR_TYPE'), armorType: z.enum(['heavy', 'light', 'robe']) }).strict(),
  z.object({ type: z.literal('SHIELD_EQUIPPED') }).strict(),
]);

/** 单条声明式属性修饰符；scope 预留但当前引擎未实现，校验期无条件拒绝。 */
export const ModifierEntrySchema = z.object({
  stat: ModifierStatSchema,
  op: ModifierOpSchema,
  value: z.number().finite(),
  condition: ModifierConditionSchema.optional(),
  scope: z.string().min(1).optional(),
}).strict();

const LevelSchema = z.number().int().min(1).max(99);

/** 职业转职与商店商品通用的声明式解锁条件。 */
export const UnlockConditionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('SKILL_LEVEL'), skillId: SkillIdSchema, minLevel: LevelSchema }).strict(),
  z.object({ type: z.literal('JOB_LEVEL'), jobId: NamespacedIdSchema, minLevel: LevelSchema }).strict(),
  z.object({ type: z.literal('CHARACTER_LEVEL'), minLevel: LevelSchema }).strict(),
  z.object({ type: z.literal('ITEM_OWNED'), itemId: NamespacedIdSchema, qty: z.number().int().safe().positive() }).strict(),
  z.object({ type: z.literal('QUEST_COMPLETED'), questId: NamespacedIdSchema }).strict(),
]);

export type NamespacedId = z.infer<typeof NamespacedIdSchema>;
export type GatheringSkillId = z.infer<typeof GatheringSkillIdSchema>;
export type CraftingSkillId = z.infer<typeof CraftingSkillIdSchema>;
export type SkillId = z.infer<typeof SkillIdSchema>;
export type PrimaryStat = z.infer<typeof PrimaryStatSchema>;
export type PrimaryStats = z.infer<typeof PrimaryStatsSchema>;
export type EquipmentGrade = z.infer<typeof EquipmentGradeSchema>;
export type EquipmentSlot = z.infer<typeof EquipmentSlotSchema>;
export type ItemEquipSlot = z.infer<typeof ItemEquipSlotSchema>;
export type WeaponType = z.infer<typeof WeaponTypeSchema>;
export type ArmorType = z.infer<typeof ArmorTypeSchema>;
export type DamageType = z.infer<typeof DamageTypeSchema>;
export type StatusCategory = z.infer<typeof StatusCategorySchema>;
export type StatusControl = z.infer<typeof StatusControlSchema>;
export type StatusResistStat = z.infer<typeof StatusResistStatSchema>;
export type ModifierStat = z.infer<typeof ModifierStatSchema>;
export type ModifierOp = z.infer<typeof ModifierOpSchema>;
export type ModifierCondition = z.infer<typeof ModifierConditionSchema>;
export type ModifierEntry = z.infer<typeof ModifierEntrySchema>;
export type UnlockCondition = z.infer<typeof UnlockConditionSchema>;
