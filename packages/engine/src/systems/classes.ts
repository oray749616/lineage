import { EquipmentSlotSchema, GRADE_MIN_LEVEL, type GameDataRegistry } from '@lineage/game-data';
import { MAX_SUBCLASS_SLOTS, SUBCLASS_START_LEVEL, SUBCLASS_UNLOCK_LEVEL } from '../contracts';
import type { ActionPlan, ClassSlotState, EmitEvent, EngineState, GameCommand } from '../contracts';
import { autoLearnForSlot, levelForXp, xpForLevel } from '../core/xp';
import type { ModifierPipeline } from '../modifiers/pipeline';
import { addItem, canAddItems } from './bank';
import { syncCollectQuests } from './quests';
import { setToggle } from './skills';
import { reconcileActiveToggles, removeStatusById } from './status';
import { meets } from './unlocks';

export function newClassSlot(jobId: string, xp: number): ClassSlotState {
  return { jobId, jobHistory: [jobId], xp, sp: 0, learnedSkills: {}, skillBar: [], disabledSkills: [], activeToggles: [], claimedCertifications: {} };
}

export function activeClass(state: EngineState): ClassSlotState {
  return state.classSlots[state.activeClassSlotIndex]!;
}

export function certificationCounts(state: EngineState): Map<string, number> {
  const counts = new Map<string, number>();
  for (let i = 1; i < state.classSlots.length; i++) {
    for (const id of Object.values(state.classSlots[i]!.claimedCertifications)) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return counts;
}

export function preparePromotion(
  state: EngineState, registry: GameDataRegistry, modifiers: ModifierPipeline, command: Extract<GameCommand, { type: 'PROMOTE_JOB' }>,
): ActionPlan {
  const job = registry.jobs.get(command.targetJobId);
  if (!job) return { reason: 'UNKNOWN_JOB' };
  const slot = activeClass(state);
  const currentJob = registry.jobs.get(slot.jobId)!;
  // 副职业允许跨种族，因此按当前职业槽位所属种族（而非角色主种族 state.raceId）校验晋升。
  if (job.parentJobId !== slot.jobId || job.raceId !== currentJob.raceId || (state.activeClassSlotIndex > 0 && !job.canBeSubclass)) {
    return { reason: 'JOB_LOCKED' };
  }
  const missingConditions = job.unlockConditions.filter(condition => !meets(state, condition));
  if (missingConditions.length) return { reason: 'JOB_LOCKED', missingConditions };
  return (emit) => {
    const fromJobId = slot.jobId;
    slot.jobId = job.id;
    slot.jobHistory.push(job.id);
    emit({ type: 'JOB_PROMOTED', slotIndex: state.activeClassSlotIndex, fromJobId, toJobId: job.id });
    autoLearnForSlot(slot, state.activeClassSlotIndex, registry, emit);
    reconcileActiveToggles(state, registry, modifiers, emit);
    modifiers.markDirty();
  };
}

export function addSubclass(
  state: EngineState, registry: GameDataRegistry, command: Extract<GameCommand, { type: 'ADD_SUBCLASS' }>, emit: EmitEvent,
): string | null {
  const job = registry.jobs.get(command.starterJobId);
  if (!job) return 'UNKNOWN_JOB';
  if (levelForXp(state.classSlots[0]!.xp) < SUBCLASS_UNLOCK_LEVEL) return 'LEVEL_REQUIRED';
  if (state.classSlots.length >= 1 + MAX_SUBCLASS_SLOTS) return 'SUBCLASS_SLOT_LIMIT';
  if (job.tier !== 0 || !job.canBeSubclass || !registry.races.get(job.raceId)?.starterJobIds.includes(job.id)
    || !job.unlockConditions.every((condition) => meets(state, condition))) return 'SUBCLASS_LOCKED';
  if (state.classSlots.some((slot) => slot.jobHistory[0] === job.id)) return 'DUPLICATE_CLASS_LINE';
  const slot = newClassSlot(job.id, xpForLevel(SUBCLASS_START_LEVEL));
  const slotIndex = state.classSlots.push(slot) - 1;
  emit({ type: 'SUBCLASS_ADDED', slotIndex, jobId: job.id });
  autoLearnForSlot(slot, slotIndex, registry, emit);
  return null;
}

export function switchClassSlot(
  state: EngineState, registry: GameDataRegistry, modifiers: ModifierPipeline, command: Extract<GameCommand, { type: 'SWITCH_CLASS_SLOT' }>, emit: EmitEvent,
): string | null {
  const { slotIndex } = command;
  const slot = Number.isInteger(slotIndex) ? state.classSlots[slotIndex] : undefined;
  if (!slot) return 'INVALID_CLASS_SLOT';
  if (slotIndex === state.activeClassSlotIndex) return null;
  // 切换至更低等级职业槽时，原子卸下超出目标槽位品级门槛的装备，防止跨槽借用高阶装备。
  const targetLevel = levelForXp(slot.xp);
  const overGrade = EquipmentSlotSchema.options.flatMap((eqSlot) => {
    const itemId = state.equipment[eqSlot];
    const equipped = itemId === undefined ? undefined : registry.items.get(itemId);
    return equipped?.grade && targetLevel < GRADE_MIN_LEVEL[equipped.grade]
      ? [{ eqSlot, itemId: equipped.id, qty: 1 }] : [];
  });
  if (overGrade.length > 0 && !canAddItems(state, overGrade)) return 'CAPACITY_LIMIT';
  for (const { eqSlot, itemId } of overGrade) {
    addItem(state, itemId, 1, emit);
    delete state.equipment[eqSlot];
  }
  if (overGrade.length > 0) syncCollectQuests(state, registry, emit);
  for (const { statusId } of [...state.combat.playerStatuses]) {
    if (registry.statuses.get(statusId)?.category === 'toggle') removeStatusById(state.combat.playerStatuses, 'player', statusId, emit);
  }
  state.activeClassSlotIndex = slotIndex;
  // 旧槽位保留开关偏好，新槽位在同组与持续耗蓝规则下重新激活。
  const remembered = slot.activeToggles;
  slot.activeToggles = [];
  for (const id of remembered) setToggle(state, registry, modifiers, id, true, emit);
  if (state.combat.encounter) state.combat.encounter.playerActionMs = 0;
  emit({ type: 'CLASS_SLOT_SWITCHED', slotIndex, jobId: slot.jobId });
  modifiers.markDirty();
  return null;
}

export function claimCertification(
  state: EngineState, registry: GameDataRegistry, modifiers: ModifierPipeline, command: Extract<GameCommand, { type: 'CLAIM_CERTIFICATION' }>, emit: EmitEvent,
): string | null {
  const { subclassSlotIndex, certificationId, tier } = command;
  const slot = Number.isInteger(subclassSlotIndex) && subclassSlotIndex > 0 ? state.classSlots[subclassSlotIndex] : undefined;
  if (!slot) return 'INVALID_SUBCLASS_SLOT';
  const cert = registry.subclassCertifications.get(certificationId);
  if (!cert?.allowedSubclassLevels.includes(tier)) return 'INVALID_CERTIFICATION';
  if (levelForXp(slot.xp) < tier) return 'LEVEL_REQUIRED';
  if (Object.hasOwn(slot.claimedCertifications, tier)) return 'CERTIFICATION_ALREADY_CLAIMED';
  if ((certificationCounts(state).get(cert.id) ?? 0) >= cert.maxLevel) return 'CERTIFICATION_MAX_LEVEL';
  slot.claimedCertifications[tier] = cert.id;
  emit({ type: 'CERTIFICATION_CLAIMED', subclassSlotIndex, tier, certificationId });
  modifiers.markDirty();
  return null;
}
