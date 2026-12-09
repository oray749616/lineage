import type { GatheringAction } from '@lineage/game-data';
import { TICK_MS, type ActiveActivity, type EmitEvent, type EngineState } from '../contracts';
import type { DeterministicRng } from '../core/prng';
import { awardSkillXp } from '../core/xp';
import type { ModifierPipeline } from '../modifiers/pipeline';
import { addItem, canAddItems } from './bank';

export function gatheringInterval(action: GatheringAction, modifiers: ModifierPipeline): number {
  return Math.round(modifiers.computeStat('woodcuttingIntervalMs', action.baseIntervalMs, { min: 400, max: Number.MAX_SAFE_INTEGER }));
}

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
