import { z } from 'zod';
import { ArmorTypeSchema, EquipmentGradeSchema, EquipmentSlotSchema, ItemEquipSlotSchema, ModifierEntrySchema, NamespacedIdSchema, WeaponTypeSchema, isSlotCompatible } from './common.schema';

/** 物品静态 Schema：涵盖材料、固定数值装备/饰品、药水消耗品、灵魂弹/魔灵弹与任务道具。 */
const counter = z.number().int().safe().nonnegative();
/** 必须同时占用主副手槽位（weapon + shield）的双手武器类型。 */
const TWO_HAND_WEAPON_TYPES = new Set(['two_hand_sword', 'two_hand_blunt', 'bow', 'polearm', 'fist', 'dual']);

/** 消耗品效果定义：至少声明一项生效字段，且附加状态须成对提供 statusDurationMs。 */
export const ConsumableEffectSchema = z.object({
  healHp: counter.min(1).optional(),
  restoreMp: counter.min(1).optional(),
  cleanseDebuffs: z.number().int().min(1).max(10).optional(),
  applyStatusId: NamespacedIdSchema.optional(),
  statusDurationMs: counter.min(100).multipleOf(100).optional(),
  cooldownMs: counter.default(0),
}).strict().superRefine((effect, ctx) => {
  if (effect.healHp === undefined && effect.restoreMp === undefined && effect.cleanseDebuffs === undefined && effect.applyStatusId === undefined) {
    ctx.addIssue({ code: 'custom', message: 'Consumables require at least one effect.' });
  }
  if ((effect.applyStatusId === undefined) !== (effect.statusDurationMs === undefined)) {
    ctx.addIssue({ code: 'custom', path: ['statusDurationMs'], message: 'Specify both applyStatusId and statusDurationMs.' });
  }
});
/** 灵魂弹 / 魔灵弹增幅参数（按品级匹配已装备武器消耗）。 */
export const ShotPowerSchema = z.object({
  damageMult: z.number().finite().gt(1).max(3),
  castSpdAddPct: z.number().min(0).max(1).default(0),
  consumePerAttack: z.number().int().min(1).max(10).default(1),
}).strict();

/**
 * 物品静态定义：
 * - weapon / armor / jewelry / soulshot / spiritshot 均须声明 grade；
 * - 双手武器或连体甲通过 occupiesSlots 声明完整占用槽位，运行时仅存主槽并在穿戴时校验占槽冲突。
 */
export const ItemSchema = z.object({
  id: NamespacedIdSchema,
  category: z.enum(['material', 'weapon', 'armor', 'jewelry', 'consumable', 'soulshot', 'spiritshot', 'quest', 'misc']),
  sellPrice: counter,
  grade: EquipmentGradeSchema.optional(),
  equipSlot: ItemEquipSlotSchema.optional(),
  occupiesSlots: z.array(EquipmentSlotSchema).nonempty().optional(),
  weaponType: WeaponTypeSchema.optional(),
  armorType: ArmorTypeSchema.optional(),
  armorSetId: NamespacedIdSchema.optional(),
  consumableEffect: ConsumableEffectSchema.optional(),
  shotPower: ShotPowerSchema.optional(),
  modifiers: z.array(ModifierEntrySchema).optional(),
}).strict().superRefine((item, ctx) => {
  const invalid = (field: string, message: string) => ctx.addIssue({ code: 'custom', path: [field], message });
  const { category, equipSlot, grade, armorType, occupiesSlots } = item;
  const equipment = category === 'weapon' || category === 'armor' || category === 'jewelry';
  const shot = category === 'soulshot' || category === 'spiritshot';
  if (!equipment) {
    for (const field of ['equipSlot', 'occupiesSlots', 'modifiers'] as const) {
      if (item[field] !== undefined) invalid(field, `${field} is only allowed on equipment.`);
    }
  }
  if (item.weaponType !== undefined && category !== 'weapon') invalid('weaponType', 'weaponType is only allowed on weapons.');
  if (armorType !== undefined && category !== 'armor' && category !== 'jewelry') invalid('armorType', 'armorType is only allowed on armor and jewelry.');
  if (item.armorSetId !== undefined && category !== 'armor') invalid('armorSetId', 'armorSetId is only allowed on armor.');
  if (item.consumableEffect !== undefined && category !== 'consumable') invalid('consumableEffect', 'consumableEffect is only allowed on consumables.');
  if (item.shotPower !== undefined && !shot) invalid('shotPower', 'shotPower is only allowed on shots.');
  switch (category) {
    case 'weapon':
      if (equipSlot !== 'weapon') invalid('equipSlot', 'Weapons require the weapon slot.');
      if (!item.weaponType) invalid('weaponType', 'Weapons require weaponType.');
      if (item.weaponType && TWO_HAND_WEAPON_TYPES.has(item.weaponType)
        && (!occupiesSlots?.includes('weapon') || !occupiesSlots.includes('shield'))) {
        invalid('occupiesSlots', 'Two-handed weapons must occupy both weapon and shield slots.');
      }
      break;
    case 'armor':
      if (!equipSlot || !['shield', 'helmet', 'chest', 'legs', 'gloves', 'boots'].includes(equipSlot)) invalid('equipSlot', 'Armor requires an armor slot.');
      if (!armorType || armorType === 'jewelry') invalid('armorType', 'Armor requires a non-jewelry armorType.');
      break;
    case 'jewelry':
      if (equipSlot !== 'necklace' && equipSlot !== 'earring' && equipSlot !== 'ring') invalid('equipSlot', 'Jewelry requires a jewelry slot.');
      if (armorType !== 'jewelry') invalid('armorType', 'Jewelry requires the jewelry armorType.');
      break;
    case 'consumable':
      if (!item.consumableEffect) invalid('consumableEffect', 'Consumables require consumableEffect.');
      break;
    case 'soulshot':
    case 'spiritshot':
      if (!item.shotPower) invalid('shotPower', 'Shots require shotPower.');
      break;
  }
  if (equipment || shot) {
    if (!grade) invalid('grade', 'Equipment and shots require a grade.');
  } else if (grade !== undefined) {
    invalid('grade', 'grade is only allowed on equipment and shots.');
  }
  if (occupiesSlots) {
    if (new Set(occupiesSlots).size !== occupiesSlots.length) invalid('occupiesSlots', 'Duplicate occupied slot.');
    if (!equipSlot || !occupiesSlots.some((slot) => isSlotCompatible(equipSlot, slot))) invalid('occupiesSlots', 'Include a compatible primary slot.');
  }
});

export type ConsumableEffect = z.infer<typeof ConsumableEffectSchema>;
export type ShotPower = z.infer<typeof ShotPowerSchema>;
export type Item = z.infer<typeof ItemSchema>;
