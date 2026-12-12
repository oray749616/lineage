import type { GameDataRegistry, QuestObjective } from '@lineage/game-data';
import type { ActionPlan, EmitEvent, EngineState } from '../contracts';
import { autoLearnForSlot, awardClassXp, levelForXp } from '../core/xp';
import type { ModifierPipeline } from '../modifiers/pipeline';
import { addItem, canAddItems, getItemQty, getOwnedItemQty, hasAllInputs, removeItem } from './bank';
import { reconcileActiveToggles } from './status';

function collected(state: EngineState, objective: Extract<QuestObjective, { type: 'COLLECT_ITEM' }>): number {
  const owned = objective.consumeOnTurnIn ? getItemQty(state, objective.itemId) : getOwnedItemQty(state, objective.itemId);
  return Math.min(objective.qty, owned);
}

/** 读档时按当前配置修正进度，不发事件。 */
export function normalizeQuestProgress(state: EngineState, registry: GameDataRegistry): void {
  for (const quest of Object.values(state.quests.active)) {
    for (const objective of registry.quests.get(quest.questId)!.objectives) {
      quest.progress[objective.id] = objective.type === 'COLLECT_ITEM'
        ? collected(state, objective) : Math.min(quest.progress[objective.id]!, objective.qty);
    }
  }
}

/** 按任务 ID 固定遍历顺序，避免存档键序影响进度事件。 */
function updateProgress(
  state: EngineState, registry: GameDataRegistry, emit: EmitEvent,
  next: (objective: QuestObjective, progress: number) => number,
): void {
  for (const questId of Object.keys(state.quests.active).sort()) {
    const active = state.quests.active[questId]!;
    registry.quests.get(questId)!.objectives.forEach((objective, objectiveIndex) => {
      const previous = active.progress[objective.id]!;
      const progress = next(objective, previous);
      if (progress === previous) return;
      active.progress[objective.id] = progress;
      emit({ type: 'QUEST_PROGRESSED', questId, objectiveIndex, progress, target: objective.qty });
    });
  }
}

/** 收集目标反映当前持有量，出售或消耗物品也会更新进度。 */
export function syncCollectQuests(state: EngineState, registry: GameDataRegistry, emit: EmitEvent, itemId?: string): void {
  updateProgress(state, registry, emit, (objective, progress) =>
    objective.type === 'COLLECT_ITEM' && (itemId === undefined || itemId === objective.itemId) ? collected(state, objective) : progress);
}

export function recordQuestKill(state: EngineState, monsterId: string, registry: GameDataRegistry, emit: EmitEvent): void {
  updateProgress(state, registry, emit, (objective, progress) =>
    objective.type === 'KILL_MONSTER' && objective.monsterId === monsterId && progress < objective.qty ? progress + 1 : progress);
}

export function recordQuestGather(state: EngineState, actionId: string, registry: GameDataRegistry, emit: EmitEvent): void {
  updateProgress(state, registry, emit, (objective, progress) =>
    objective.type === 'GATHER_ACTION' && objective.actionId === actionId && progress < objective.qty ? progress + 1 : progress);
}

export function recordQuestCraft(state: EngineState, itemId: string, qty: number, registry: GameDataRegistry, emit: EmitEvent): void {
  updateProgress(state, registry, emit, (objective, progress) =>
    objective.type === 'CRAFT_ITEM' && objective.itemId === itemId ? progress + Math.min(qty, objective.qty - progress) : progress);
}

export function prepareAcceptQuest(state: EngineState, questId: string, registry: GameDataRegistry): ActionPlan {
  const quest = registry.quests.get(questId);
  if (!quest) return { reason: 'UNKNOWN_QUEST' };
  if (state.quests.active[questId]) return { reason: 'QUEST_ALREADY_ACTIVE' };
  if (!quest.repeatable && state.quests.completed[questId]) return { reason: 'QUEST_ALREADY_COMPLETED' };
  const slot = state.classSlots[state.activeClassSlotIndex]!;
  if (levelForXp(slot.xp) < quest.minLevel) return { reason: 'LEVEL_REQUIRED', requiredLevel: quest.minLevel };
  if ((quest.allowedRaceIds && !quest.allowedRaceIds.includes(state.raceId))
    || (quest.allowedJobIds && !quest.allowedJobIds.includes(slot.jobId))
    || quest.prerequisiteQuestIds.some((id) => !state.quests.completed[id])) return { reason: 'QUEST_LOCKED' };
  return (emit) => {
    state.quests.active[questId] = {
      questId,
      progress: Object.fromEntries(quest.objectives.map((objective) => [
        objective.id, objective.type === 'COLLECT_ITEM' ? collected(state, objective) : 0,
      ])),
    };
    emit({ type: 'QUEST_ACCEPTED', questId });
  };
}

export function abandonQuest(state: EngineState, questId: string, emit: EmitEvent): string | null {
  if (!Object.hasOwn(state.quests.active, questId)) return 'QUEST_NOT_ACTIVE';
  delete state.quests.active[questId];
  emit({ type: 'QUEST_ABANDONED', questId });
  return null;
}

/** 先用实际库存验证所有目标与联合扣减；失败不改变任务或发放任何奖励。 */
export function prepareTurnInQuest(
  state: EngineState, questId: string, registry: GameDataRegistry, modifiers: ModifierPipeline,
): ActionPlan {
  const quest = registry.quests.get(questId);
  if (!quest) return { reason: 'UNKNOWN_QUEST' };
  const active = state.quests.active[questId];
  if (!active) return { reason: 'QUEST_NOT_ACTIVE' };
  if (quest.objectives.some((obj) => (obj.type === 'COLLECT_ITEM' ? collected(state, obj) : active.progress[obj.id]!) < obj.qty)) {
    return { reason: 'QUEST_INCOMPLETE' };
  }
  const consumptions = quest.objectives.flatMap((obj) => obj.type === 'COLLECT_ITEM' && obj.consumeOnTurnIn ? [obj] : []);
  if (!hasAllInputs(state, consumptions)) return { reason: 'QUEST_INCOMPLETE' };
  const { rewards } = quest;
  const slotIndex = state.activeClassSlotIndex;
  const slot = state.classSlots[slotIndex]!;
  const completed = (state.quests.completed[questId] ?? 0) + 1;
  if (!Number.isSafeInteger(completed) || !Number.isSafeInteger(state.gold + rewards.gold)
    || !Number.isSafeInteger(slot.sp + rewards.sp) || !Number.isSafeInteger(slot.xp + rewards.xp)
    || !canAddItems(state, rewards.items, consumptions.length, consumptions)) return { reason: 'CAPACITY_LIMIT' };

  return (emit) => {
    for (const { itemId, qty } of consumptions) removeItem(state, itemId, qty, emit);
    delete state.quests.active[questId];
    state.quests.completed[questId] = completed;
    for (const { itemId, qty } of rewards.items) addItem(state, itemId, qty, emit);
    if (consumptions.length || rewards.items.length) syncCollectQuests(state, registry, emit);
    if (rewards.gold) {
      state.gold += rewards.gold;
      emit({ type: 'GOLD_CHANGED', amount: rewards.gold });
    }
    if (rewards.sp) {
      slot.sp += rewards.sp;
      emit({ type: 'SP_CHANGED', slotIndex, amount: rewards.sp });
    }
    if (rewards.xp && awardClassXp(slot, slotIndex, rewards.xp, emit)) {
      autoLearnForSlot(slot, slotIndex, registry, emit);
      reconcileActiveToggles(state, registry, modifiers, emit);
      modifiers.markDirty();
    }
    emit({ type: 'QUEST_COMPLETED', questId });
  };
}
