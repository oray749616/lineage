import { CRAFTING_INTERVAL_STAT, type CraftingRecipe } from '@lineage/game-data';
import { TICK_MS, type ActiveActivity, type EmitEvent, type EngineState } from '../contracts';
import { awardSkillXp } from '../core/xp';
import type { ModifierPipeline } from '../modifiers/pipeline';
import { addItem, canAddItems, hasAllInputs, removeItem } from './bank';

/** 按锻造/炼金类型读取对应间隔修饰符，计算当前单次制造耗时（下限 400ms）。 */
export function craftingInterval(recipe: CraftingRecipe, modifiers: ModifierPipeline): number {
  return Math.round(modifiers.computeStat(CRAFTING_INTERVAL_STAT[recipe.skillId], recipe.baseIntervalMs, { min: 400, max: Number.MAX_SAFE_INTEGER }));
}

/** 推进单 Tick 制造进度：每轮扣除原料前先校验材料与产出容量，不足或溢出时干净停止。 */
export function tickCrafting(
  state: EngineState,
  activity: Extract<ActiveActivity, { kind: 'crafting' }>,
  recipe: CraftingRecipe,
  modifiers: ModifierPipeline,
  emit: EmitEvent,
): void {
  const stop = (reason: 'OUT_OF_MATERIALS' | 'CAPACITY_LIMIT') => {
    state.activeActivity = null;
    emit({ type: 'ACTION_STOPPED', reason });
  };
  const hasCapacity = () => canAddItems(
    state,
    [{ itemId: recipe.outputItemId, qty: recipe.outputQty }],
    recipe.inputs.length,
    recipe.inputs,
  );
  if (!hasAllInputs(state, recipe.inputs)) { stop('OUT_OF_MATERIALS'); return; }
  if (!hasCapacity()) { stop('CAPACITY_LIMIT'); return; }
  const interval = craftingInterval(recipe, modifiers);
  activity.progressMs += TICK_MS;
  while (activity.progressMs >= interval) {
    if (!hasCapacity()) { stop('CAPACITY_LIMIT'); return; }
    activity.progressMs -= interval;
    for (const { itemId, qty } of recipe.inputs) removeItem(state, itemId, qty, emit);
    addItem(state, recipe.outputItemId, recipe.outputQty, emit);
    awardSkillXp(state, recipe.skillId, recipe.xpReward, emit);
    if (!hasAllInputs(state, recipe.inputs)) { stop('OUT_OF_MATERIALS'); return; }
    if (!hasCapacity()) { stop('CAPACITY_LIMIT'); return; }
  }
}
