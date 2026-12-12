import type { GameDataRegistry, Monster } from '@lineage/game-data';
import type { EmitEvent, EngineState } from '../../contracts';
import { weightedPick, type DeterministicRng } from '../../core/prng';
import { autoLearnForSlot, awardClassXp } from '../../core/xp';
import type { ModifierPipeline } from '../../modifiers/pipeline';
import { addItem, canAddItems } from '../bank';
import { recordQuestKill, syncCollectQuests } from '../quests';
import { reconcileActiveToggles } from '../status';

/**
 * 原子结算击杀奖励（掉落、金币、SP、职业经验与击杀计数）：
 * 若任意数值或背包堆叠将溢出安全整数上限，直接返回 false，不发放任何部分奖励。
 */
export function rewardKill(
  state: EngineState, monster: Monster, registry: GameDataRegistry, modifiers: ModifierPipeline,
  rng: DeterministicRng, emit: EmitEvent,
): boolean {
  const table = registry.dropTables.get(monster.dropTableId)!;
  const drops: Array<{ itemId: string; qty: number }> = [];
  for (let i = 0; i < table.rolls; i++) {
    const drop = weightedPick(table.entries, rng);
    if (drop?.itemId) drops.push({ itemId: drop.itemId, qty: rng.nextInt(drop.minQty, drop.maxQty) });
  }
  const gold = rng.nextInt(...monster.goldRange);
  const nextKills = (state.monstersDefeated[monster.id] ?? 0) + 1;
  const slotIndex = state.activeClassSlotIndex;
  const slot = state.classSlots[slotIndex]!;
  if (
    !Number.isSafeInteger(state.gold + gold)
    || !Number.isSafeInteger(slot.sp + monster.spReward)
    || !Number.isSafeInteger(slot.xp + monster.xpReward)
    || !Number.isSafeInteger(nextKills)
    || !canAddItems(state, drops)
  ) {
    return false;
  }
  for (const { itemId, qty } of drops) addItem(state, itemId, qty, emit);
  if (gold > 0) {
    state.gold += gold;
    emit({ type: 'GOLD_CHANGED', amount: gold });
  }
  if (monster.spReward > 0) {
    slot.sp += monster.spReward;
    emit({ type: 'SP_CHANGED', slotIndex, amount: monster.spReward });
  }
  if (awardClassXp(slot, slotIndex, monster.xpReward, emit)) {
    autoLearnForSlot(slot, slotIndex, registry, emit);
    reconcileActiveToggles(state, registry, modifiers, emit);
    modifiers.markDirty();
  }
  state.monstersDefeated[monster.id] = nextKills;
  emit({ type: 'MONSTER_DEFEATED', monsterId: monster.id });
  recordQuestKill(state, monster.id, registry, emit);
  if (drops.length) syncCollectQuests(state, registry, emit);
  return true;
}
