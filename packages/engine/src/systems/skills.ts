import type { GameDataRegistry } from '@lineage/game-data';
import { TICK_MS, type ActionPlan, type EmitEvent, type EngineState, type GameCommand } from '../contracts';
import { autoLearnForSlot, levelForXp } from '../core/xp';
import type { ModifierPipeline } from '../modifiers/pipeline';
import { applyStatus, canApplyStatus, reconcileActiveToggles, removeStatusById } from './status';

export function isCastable(registry: GameDataRegistry, id: string): boolean {
  const kind = registry.combatSkills.get(id)?.kind;
  return kind === 'active' || kind === 'buff' || kind === 'song' || kind === 'dance';
}

export function prepareLearning(
  state: EngineState, registry: GameDataRegistry, modifiers: ModifierPipeline, command: Extract<GameCommand, { type: 'LEARN_SKILL' }>,
): ActionPlan {
  const skill = registry.combatSkills.get(command.skillId);
  if (!skill) return { reason: 'UNKNOWN_SKILL' };
  const slotIndex = state.activeClassSlotIndex;
  const slot = state.classSlots[slotIndex]!;
  const previous = slot.learnedSkills[skill.id] ?? 0;
  if (previous >= skill.levels.length) return { reason: 'SKILL_MAX_LEVEL' };
  const next = previous + 1;
  const rows = slot.jobHistory.flatMap((id) => registry.jobs.get(id)!.learnableSkills.filter(
    ({ skillId, skillLevel }) => skillId === skill.id && skillLevel === next));
  if (!rows.length) return { reason: 'SKILL_NOT_LEARNABLE' };
  const currentLevel = levelForXp(slot.xp);
  const row = rows.find((entry) => entry.requiredLevel <= currentLevel);
  if (!row) return { reason: 'LEVEL_REQUIRED', requiredLevel: Math.min(...rows.map(entry => entry.requiredLevel)) };
  if (slot.sp < row.spCost) return { reason: 'INSUFFICIENT_SP', missingSp: row.spCost - slot.sp };
  if (state.gold < row.goldCost) return { reason: 'INSUFFICIENT_GOLD' };
  return (emit) => {
    if (row.spCost) { slot.sp -= row.spCost; emit({ type: 'SP_CHANGED', slotIndex, amount: -row.spCost }); }
    if (row.goldCost) { state.gold -= row.goldCost; emit({ type: 'GOLD_CHANGED', amount: -row.goldCost }); }
    slot.learnedSkills[skill.id] = next;
    emit({ type: 'SKILL_LEARNED', slotIndex, skillId: skill.id, level: next });
    const learnedPassive = autoLearnForSlot(slot, slotIndex, registry, emit);
    if (skill.kind === 'passive' || learnedPassive) modifiers.markDirty();
    reconcileActiveToggles(state, registry, modifiers, emit);
  };
}

/** 开关状态与当前槽位同步；同组覆盖时由属性刷新清掉失效的开关。 */
export function setToggle(
  state: EngineState, registry: GameDataRegistry, modifiers: ModifierPipeline,
  skillId: string, enabled: boolean, emit: EmitEvent,
): string | null {
  const slot = state.classSlots[state.activeClassSlotIndex]!;
  const { playerStatuses, playerMp } = state.combat;
  const skill = registry.combatSkills.get(skillId)!;
  const statusId = skill.levels[slot.learnedSkills[skillId]! - 1]!.toggleStatusId!;
  const existing = playerStatuses.find((instance) => instance.sourceSkillId === skillId && instance.statusId === statusId);
  if (!enabled) {
    slot.activeToggles = slot.activeToggles.filter((id) => id !== skillId);
    // 兼容任何因等级切换残留的旧开关状态：按 sourceSkillId 彻底清除。
    for (const instance of [...playerStatuses]) {
      if (instance.sourceSkillId === skillId && registry.statuses.get(instance.statusId)?.category === 'toggle') {
        if (removeStatusById(playerStatuses, 'player', instance.statusId, emit)) modifiers.markDirty();
      }
    }
    return null;
  }
  if (existing) return null;
  if (playerMp === 0 && registry.statuses.get(statusId)!.mpDrainPerTick !== undefined) return 'INSUFFICIENT_MP';
  if (!canApplyStatus(playerStatuses, statusId, registry)) return 'STATUS_BLOCKED';
  applyStatus(playerStatuses, 'player', statusId, TICK_MS, skillId, registry, emit);
  if (!slot.activeToggles.includes(skillId)) slot.activeToggles.push(skillId);
  modifiers.markDirty();
  return null;
}
