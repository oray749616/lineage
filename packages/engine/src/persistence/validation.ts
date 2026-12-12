import { EquipmentSlotSchema, isSlotCompatible, type EquipmentSlot, type GameDataRegistry } from '@lineage/game-data';
import type { ActiveStatusInstance, CertificationTier, EngineState } from '../contracts';
import { certificationCounts } from '../systems/classes';
import { hasConsumableEffect } from '../systems/combat/supplies';
import { occupiedSlots } from '../systems/equipment';
import { isCastable } from '../systems/skills';

/**
 * 读档后的跨表外键与业务不变量校验：
 * 核对种族、主副职业晋升链、已学技能、12 槽装备占槽不重叠、自动补给、状态实例与任务引用。
 */
export function checkRestoredReferences(state: EngineState, registry: GameDataRegistry): void {
  const requireRef = (exists: boolean, field: string, id: string) => {
    if (!exists) throw new Error(`Invalid save reference ${field}: ${id}`);
  };
  requireRef(registry.races.has(state.raceId), 'raceId', state.raceId);
  state.classSlots.forEach((slot, index) => {
    const job = registry.jobs.get(slot.jobId);
    requireRef(Boolean(job) && (index !== 0 || job?.raceId === state.raceId), 'classSlots.jobId', slot.jobId);
    slot.jobHistory.forEach((id, position) => {
      const ancestor = registry.jobs.get(id);
      const expectedParent = position === 0 ? null : slot.jobHistory[position - 1];
      requireRef(Boolean(ancestor && ancestor.raceId === job?.raceId && ancestor.tier === position
        && ancestor.parentJobId === expectedParent && (index === 0 || ancestor.canBeSubclass === true)), 'classSlots.jobHistory', id);
    });
    const rootId = slot.jobHistory[0]!;
    requireRef(Boolean(job && registry.races.get(job.raceId)?.starterJobIds.includes(rootId)), 'classSlots.jobHistory root', rootId);
    for (const [id, level] of Object.entries(slot.learnedSkills)) {
      const skill = registry.combatSkills.get(id);
      const available = slot.jobHistory.some((jobId) => registry.jobs.get(jobId)?.learnableSkills.some((entry) => entry.skillId === id && entry.skillLevel === level));
      requireRef(Boolean(skill && level <= skill.levels.length && available), 'classSlots.learnedSkills', id);
    }
    for (const field of ['skillBar', 'disabledSkills', 'activeToggles'] as const) {
      const preferences = slot[field];
      if (new Set(preferences).size !== preferences.length) throw new Error(`Duplicate classSlots.${field} in save`);
      for (const id of preferences) {
        const allowed = field === 'activeToggles' ? registry.combatSkills.get(id)?.kind === 'toggle' : isCastable(registry, id);
        requireRef(Object.hasOwn(slot.learnedSkills, id) && allowed, `classSlots.${field}`, id);
      }
    }
    for (const [tier, id] of Object.entries(slot.claimedCertifications)) {
      requireRef(index > 0 && registry.subclassCertifications.get(id)?.allowedSubclassLevels.includes(Number(tier) as CertificationTier) === true,
        'classSlots.claimedCertifications', id);
    }
  });
  for (const [id, count] of certificationCounts(state)) {
    requireRef(count <= registry.subclassCertifications.get(id)!.maxLevel, 'certification maxLevel', id);
  }
  for (const id of Object.keys(state.bank)) requireRef(registry.items.has(id), 'bank', id);
  const occupied = new Set<EquipmentSlot>();
  for (const slot of EquipmentSlotSchema.options) {
    const id = state.equipment[slot];
    if (id === undefined) continue;
    const item = registry.items.get(id);
    if (!item?.equipSlot || !isSlotCompatible(item.equipSlot, slot)) throw new Error(`Invalid save reference equipment: ${id}`);
    const slots = occupiedSlots(item, slot);
    requireRef(slots.includes(slot), 'equipment anchor', id);
    for (const reserved of slots) {
      requireRef(!occupied.has(reserved), 'overlapping equipment', id);
      occupied.add(reserved);
    }
  }
  const { autoHpPotionId, autoMpPotionId, autoCleansePotionId, autoSoulshotId, autoSpiritshotId } = state.combat;
  if (autoHpPotionId) requireRef(hasConsumableEffect(registry.items.get(autoHpPotionId), 'healHp'), 'autoHpPotionId', autoHpPotionId);
  if (autoMpPotionId) requireRef(hasConsumableEffect(registry.items.get(autoMpPotionId), 'restoreMp'), 'autoMpPotionId', autoMpPotionId);
  if (autoCleansePotionId) requireRef(hasConsumableEffect(registry.items.get(autoCleansePotionId), 'cleanseDebuffs'), 'autoCleansePotionId', autoCleansePotionId);
  if (autoSoulshotId) requireRef(registry.items.get(autoSoulshotId)?.category === 'soulshot', 'autoSoulshotId', autoSoulshotId);
  if (autoSpiritshotId) requireRef(registry.items.get(autoSpiritshotId)?.category === 'spiritshot', 'autoSpiritshotId', autoSpiritshotId);
  const playerSource = (id: string) => registry.combatSkills.has(id) || registry.items.get(id)?.category === 'consumable';
  const statuses = (instances: readonly ActiveStatusInstance[], player: boolean) => {
    const groups = new Set<string>();
    for (const status of instances) {
      const definition = registry.statuses.get(status.statusId);
      requireRef(Boolean(definition), 'statusId', status.statusId);
      requireRef(!groups.has(definition!.stackGroup), 'duplicate status group', status.statusId);
      groups.add(definition!.stackGroup);
      requireRef(player ? playerSource(status.sourceSkillId) : registry.combatSkills.has(status.sourceSkillId), 'sourceSkillId', status.sourceSkillId);
    }
  };
  statuses(state.combat.playerStatuses, true);
  statuses(state.combat.encounter?.monsterStatuses ?? [], false);
  for (const [id, quest] of Object.entries(state.quests.active)) {
    const def = registry.quests.get(id);
    requireRef(Boolean(def && id === quest.questId && Object.keys(quest.progress).length === def.objectives.length
      && def.objectives.every((obj) => Object.hasOwn(quest.progress, obj.id))), 'quests.active', id);
  }
  for (const id of Object.keys(state.quests.completed)) requireRef(registry.quests.has(id), 'quests.completed', id);
  for (const id of Object.keys(state.combat.playerCooldowns)) requireRef(playerSource(id), 'playerCooldowns', id);
  for (const id of Object.keys(state.combat.respawnCooldowns)) requireRef(registry.monsters.has(id), 'respawnCooldowns', id);
  for (const id of Object.keys(state.monstersDefeated)) requireRef(registry.monsters.has(id), 'monstersDefeated', id);
  const action = state.activeActivity;
  if (action?.kind === 'gathering') requireRef(registry.gatheringActions.has(action.actionId), 'actionId', action.actionId);
  if (action?.kind === 'crafting') requireRef(registry.craftingRecipes.has(action.recipeId), 'recipeId', action.recipeId);
  if (action?.kind === 'combat') requireRef(registry.monsters.has(action.monsterId), 'monsterId', action.monsterId);
  if ((action?.kind === 'combat') !== (state.combat.encounter !== null)) throw new Error('Inconsistent combat encounter in save');
  for (const id of Object.keys(state.combat.encounter?.monsterCooldowns ?? {})) requireRef(registry.combatSkills.has(id), 'monsterCooldowns', id);
}
