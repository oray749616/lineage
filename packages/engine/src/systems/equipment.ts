import { EquipmentSlotSchema, GRADE_MIN_LEVEL, isSlotCompatible, type EquipmentSlot, type GameDataRegistry, type Item } from '@lineage/game-data';
import type { ActionPlan, EngineState, GameCommand } from '../contracts';
import { levelForXp } from '../core/xp';
import type { ModifierPipeline } from '../modifiers/pipeline';
import { addItem, canAddItems, getItemQty, removeItem } from './bank';
import { activeClass } from './classes';
import { syncCollectQuests } from './quests';

/** 返回装备实际占用的全部槽位（普通装备仅占主槽，双手武器/连体甲占 occupiesSlots）。 */
export function occupiedSlots(item: Item, anchor: EquipmentSlot): readonly EquipmentSlot[] {
  return item.occupiesSlots ?? [anchor];
}

export function prepareEquip(
  state: EngineState, registry: GameDataRegistry, modifiers: ModifierPipeline, command: Extract<GameCommand, { type: 'EQUIP_ITEM' }>,
): ActionPlan {
  const item = registry.items.get(command.itemId);
  if (!item?.equipSlot || !isSlotCompatible(item.equipSlot, command.slot)) return { reason: 'INVALID_EQUIPMENT' };
  const slots = occupiedSlots(item, command.slot);
  if (!slots.includes(command.slot)) return { reason: 'INVALID_EQUIPMENT' };
  if (item.grade && levelForXp(activeClass(state).xp) < GRADE_MIN_LEVEL[item.grade]) {
    return { reason: 'LEVEL_REQUIRED', requiredLevel: GRADE_MIN_LEVEL[item.grade] };
  }
  if (getItemQty(state, item.id) < 1) return { reason: 'ITEM_NOT_OWNED' };
  // 找出所有与新装备占槽冲突的已穿戴物品（如装备双手剑时同时顶下主手武器与副手盾牌），先整体校验背包容量再原子替换。
  const displaced = EquipmentSlotSchema.options.flatMap((slot) => {
    const itemId = state.equipment[slot];
    const equipped = itemId === undefined ? undefined : registry.items.get(itemId);
    return equipped && occupiedSlots(equipped, slot).some((reserved) => slots.includes(reserved))
      ? [{ slot, itemId: equipped.id, qty: 1 }] : [];
  });
  if (!canAddItems(state, displaced, 1, [{ itemId: item.id, qty: 1 }])) return { reason: 'CAPACITY_LIMIT' };
  return (emit) => {
    removeItem(state, item.id, 1, emit);
    for (const { slot, itemId } of displaced) {
      addItem(state, itemId, 1, emit);
      delete state.equipment[slot];
    }
    state.equipment[command.slot] = item.id;
    syncCollectQuests(state, registry, emit);
    modifiers.markDirty();
  };
}

export function prepareUnequip(
  state: EngineState, registry: GameDataRegistry, modifiers: ModifierPipeline, command: Extract<GameCommand, { type: 'UNEQUIP_SLOT' }>,
): ActionPlan {
  const item = state.equipment[command.slot];
  if (!item) return { reason: 'SLOT_EMPTY' };
  if (!canAddItems(state, [{ itemId: item, qty: 1 }])) return { reason: 'CAPACITY_LIMIT' };
  return (emit) => {
    addItem(state, item, 1, emit);
    delete state.equipment[command.slot];
    syncCollectQuests(state, registry, emit, item);
    modifiers.markDirty();
  };
}
