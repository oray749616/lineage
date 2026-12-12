import type { UnlockCondition } from '@lineage/game-data';
import type { EngineState } from '../contracts';
import { levelForXp } from '../core/xp';
import { getOwnedItemQty } from './bank';

export function meets(state: EngineState, condition: UnlockCondition): boolean {
  switch (condition.type) {
    case 'SKILL_LEVEL': return levelForXp(state.skills[condition.skillId]) >= condition.minLevel;
    case 'JOB_LEVEL': return state.classSlots.some((slot) => slot.jobHistory.includes(condition.jobId) && levelForXp(slot.xp) >= condition.minLevel);
    case 'CHARACTER_LEVEL': return levelForXp(state.classSlots[state.activeClassSlotIndex]!.xp) >= condition.minLevel;
    case 'ITEM_OWNED': return getOwnedItemQty(state, condition.itemId) >= condition.qty;
    case 'QUEST_COMPLETED': return (state.quests.completed[condition.questId] ?? 0) > 0;
  }
}
