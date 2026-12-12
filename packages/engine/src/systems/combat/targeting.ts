import type { CombatSkill, CombatSkillLevel, GameDataRegistry, Item } from '@lineage/game-data';
import { BASE_CAST_SPD, TICK_MS, type ActiveStatusInstance, type DerivedCombatStats, type EngineState } from '../../contracts';
import type { ModifierPipeline } from '../../modifiers/pipeline';
import { canApplyStatus, hasCleanseableDebuff, isSilenced } from '../status';
import { getMatchingShot } from './supplies';

export type SkillChoice = { skill: CombatSkill; level: CombatSkillLevel };

/** 沉默与魔灵弹共用法术判定，不以耗蓝或附带异常状态误判物理战技。 */
export function isSpellCast({ skill, level }: SkillChoice): boolean {
  if (skill.kind !== 'active') return true;
  const effects = level.effects ?? [];
  const hasPhysicalStrike = effects.some((effect) => effect.type === 'DEAL_DAMAGE' && effect.damageType === 'physical');
  return effects.some((effect) =>
    (effect.type === 'DEAL_DAMAGE' && effect.damageType === 'magic')
    || effect.type === 'RESTORE_MP'
    || effect.type === 'CLEANSE'
    || (effect.type === 'HEAL_SELF' && effect.ratioOfDamage === undefined)
    || (effect.type === 'APPLY_STATUS' && !hasPhysicalStrike),
  );
}

export function effectiveMpCost(level: CombatSkillLevel, modifiers?: ModifierPipeline): number {
  return level.mpCost ? Math.max(1, Math.round(modifiers?.computeStat('mpCostPct', level.mpCost, { min: 0 }) ?? level.mpCost)) : 0;
}

export function needsSkill(choice: SkillChoice, hp: number, mp: number, stats: DerivedCombatStats, statuses: ActiveStatusInstance[], registry: GameDataRegistry): boolean {
  const effects = choice.level.effects ?? [];
  if (choice.skill.kind !== 'active') {
    const renewals = effects.filter((effect) => effect.type === 'APPLY_STATUS' && effect.target === 'self');
    if (renewals.length && !renewals.some((effect) => effect.type === 'APPLY_STATUS'
      && canApplyStatus(statuses, effect.statusId, registry)
      && !statuses.some((instance) => instance.statusId === effect.statusId && instance.remainingMs > Math.min(3000, Math.floor(effect.durationMs * 0.25))))) return false;
  }
  return effects.some((effect) => {
    switch (effect.type) {
      case 'HEAL_SELF': return effect.ratioOfDamage !== undefined || hp < stats.maxHp;
      case 'RESTORE_MP': return mp < stats.maxMp;
      case 'CLEANSE': return hasCleanseableDebuff(statuses, registry, effect.stackGroups);
      default: return true;
    }
  });
}

/** 技能栏优先；未配置技能栏时沿用自动挑选，最后由内置普攻兜底。 */
export function selectPlayerSkill(state: EngineState, registry: GameDataRegistry, stats: DerivedCombatStats, modifiers: ModifierPipeline): SkillChoice | undefined {
  const slot = state.classSlots[state.activeClassSlotIndex]!;
  const { combat } = state;
  const silenced = isSilenced(combat.playerStatuses, registry);
  const weaponType = registry.items.get(state.equipment.weapon ?? '')?.weaponType;
  const shieldEquipped = registry.items.get(state.equipment.shield ?? '')?.equipSlot === 'shield';
  const ready = (id: string): SkillChoice | undefined => {
    if (slot.disabledSkills.includes(id) || combat.playerCooldowns[id]) return;
    const skill = registry.combatSkills.get(id);
    const level = skill?.levels[(slot.learnedSkills[id] ?? 0) - 1];
    if (!skill || !level || skill.kind === 'passive' || skill.kind === 'toggle') return;
    if (skill.requiredWeaponTypes && (!weaponType || !skill.requiredWeaponTypes.includes(weaponType))) return;
    if (skill.requiresShield && !shieldEquipped) return;
    if (effectiveMpCost(level, modifiers) > combat.playerMp || level.hpCost >= combat.playerHp) return;
    const choice = { skill, level };
    if ((!silenced || !isSpellCast(choice)) && needsSkill(choice, combat.playerHp, combat.playerMp, stats, combat.playerStatuses, registry)) return choice;
  };
  for (const id of slot.skillBar) {
    const choice = ready(id);
    if (choice) return choice;
  }
  let fallback: SkillChoice | undefined;
  let cooldownSkill: SkillChoice | undefined;
  for (const id of Object.keys(slot.learnedSkills).sort()) {
    if (slot.skillBar.includes(id)) continue;
    const choice = ready(id);
    if (!choice) continue;
    if (slot.skillBar.length > 0) {
      const { effects, cooldownMs, mpCost, hpCost, castTimeMs } = choice.level;
      const attack = effects?.[0];
      if (choice.skill.kind === 'active' && !cooldownMs && !mpCost && !hpCost && !castTimeMs && effects?.length === 1
        && attack?.type === 'DEAL_DAMAGE' && attack.damageType === 'physical') return choice;
      continue;
    } else {
      if (choice.skill.kind !== 'active') return choice;
      if (choice.level.cooldownMs) cooldownSkill ??= choice;
    }
    fallback ??= choice;
  }
  return cooldownSkill ?? fallback;
}

export function skillInterval(stats: DerivedCombatStats, level?: CombatSkillLevel, shot?: Item): number {
  if (!level?.castTimeMs) return stats.attackIntervalMs;
  return Math.max(TICK_MS, Math.min(Number.MAX_SAFE_INTEGER,
    Math.round(level.castTimeMs * (BASE_CAST_SPD / (stats.castSpd * (1 + (shot?.shotPower?.castSpdAddPct ?? 0)))))));
}

/** 只有法术类读条使用魔灵弹加速，纯物理读条只使用灵魂弹。 */
export function usesSpiritshot(choice: SkillChoice | undefined): boolean {
  return Boolean(choice?.level.castTimeMs && isSpellCast(choice));
}

export function getPlayerActionIntervalMs(state: EngineState, registry: GameDataRegistry, stats: DerivedCombatStats, modifiers: ModifierPipeline): number {
  const choice = selectPlayerSkill(state, registry, stats, modifiers);
  return skillInterval(stats, choice?.level, usesSpiritshot(choice) ? getMatchingShot(state, 'spiritshot', registry) : undefined);
}
