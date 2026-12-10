import { GATHERING_INTERVAL_STAT, type GatheringAction } from '@lineage/game-data';
import { TICK_MS, type ActiveActivity, type EmitEvent, type EngineState } from '../contracts';
import type { DeterministicRng } from '../core/prng';
import { awardSkillXp } from '../core/xp';
import type { ModifierPipeline } from '../modifiers/pipeline';
import { addItem, canAddItems } from './bank';

/** 按采矿/采药类型读取对应间隔修饰符，计算当前单次采集耗时（下限 400ms）。 */
export function gatheringInterval(action: GatheringAction, modifiers: ModifierPipeline): number {
  return Math.round(modifiers.computeStat(GATHERING_INTERVAL_STAT[action.skillId], action.baseIntervalMs, { min: 400, max: Number.MAX_SAFE_INTEGER }));
}

/** 推进单 Tick 采集进度：完成时按 doubleDropChance 判定双倍产出，先验容量再入包发经验。 */
export function tickGathering(
  state: EngineState,
  activity: Extract<ActiveActivity, { kind: 'gathering' }>,
  action: GatheringAction,
  modifiers: ModifierPipeline,
  rng: DeterministicRng,
  emit: EmitEvent,
): void {
  const interval = gatheringInterval(action, modifiers);
  activity.progressMs += TICK_MS;
  while (activity.progressMs >= interval) {
    const chance = modifiers.computeStat('doubleDropChance', 0, { min: 0, max: 1 });
    const quantity = rng.rollChance(chance) ? action.outputQty * 2 : action.outputQty;
    if (!canAddItems(state, [{ itemId: action.outputItemId, qty: quantity }])) {
      state.activeActivity = null;
      emit({ type: 'ACTION_STOPPED', reason: 'CAPACITY_LIMIT' });
      return;
    }
    activity.progressMs -= interval;
    addItem(state, action.outputItemId, quantity, emit);
    awardSkillXp(state, action.skillId, action.xpReward, emit);
  }
}
