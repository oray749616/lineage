import { CRAFTING_INTERVAL_STAT, type CraftingRecipe, type GameDataRegistry } from '@lineage/game-data';
import { TICK_MS, type ActiveActivity, type EmitEvent, type EngineState } from '../contracts';
import { awardSkillXp } from '../core/xp';
import type { ModifierPipeline } from '../modifiers/pipeline';
import { addItem, canAddItems, hasAllInputs, removeItem } from './bank';
import { recordQuestCraft, syncCollectQuests } from './quests';

/** 按锻造/炼金类型读取对应间隔修饰符，计算当前单次制造耗时（下限 400ms）。 */
export function craftingInterval(recipe: CraftingRecipe, modifiers: ModifierPipeline): number {
  return Math.round(modifiers.computeStat(CRAFTING_INTERVAL_STAT[recipe.skillId], recipe.baseIntervalMs, { min: 400, max: Number.MAX_SAFE_INTEGER }));
}

export function craftingBlocker(state: EngineState, recipe: CraftingRecipe) {
  if (!hasAllInputs(state, recipe.inputs)) return 'OUT_OF_MATERIALS';
  if (state.gold < recipe.goldCost) return 'INSUFFICIENT_GOLD';
  if (!Number.isSafeInteger(state.skills[recipe.skillId] + recipe.xpReward)
    || !canAddItems(state, [{ itemId: recipe.outputItemId, qty: recipe.outputQty }], recipe.inputs.length, recipe.inputs)) {
    return 'CAPACITY_LIMIT';
  }
  return null;
}

/** 每轮先联合校验原料、金币、产出容量，再提交本次制造与任务进度。 */
export function tickCrafting(
  state: EngineState,
  activity: Extract<ActiveActivity, { kind: 'crafting' }>,
  recipe: CraftingRecipe,
  registry: GameDataRegistry,
  modifiers: ModifierPipeline,
  emit: EmitEvent,
): void {
  const ready = () => {
    const reason = craftingBlocker(state, recipe);
    if (!reason) return true;
    state.activeActivity = null;
    emit({ type: 'ACTION_STOPPED', reason: reason === 'INSUFFICIENT_GOLD' ? 'OUT_OF_MATERIALS' : reason });
    return false;
  };
  if (!ready()) return;
  const interval = craftingInterval(recipe, modifiers);
  activity.progressMs += TICK_MS;
  while (activity.progressMs >= interval) {
    activity.progressMs -= interval;
    for (const { itemId, qty } of recipe.inputs) removeItem(state, itemId, qty, emit);
    if (recipe.goldCost) {
      state.gold -= recipe.goldCost;
      emit({ type: 'GOLD_CHANGED', amount: -recipe.goldCost });
    }
    addItem(state, recipe.outputItemId, recipe.outputQty, emit);
    awardSkillXp(state, recipe.skillId, recipe.xpReward, emit);
    recordQuestCraft(state, recipe.outputItemId, recipe.outputQty, registry, emit);
    syncCollectQuests(state, registry, emit);
    if (!ready()) return;
  }
}
