import type { GameDataRegistry, Monster } from '@lineage/game-data';
import { DEATH_XP_PENALTY_PCT, MONSTER_RESPAWN_MS, REGEN_INTERVAL_MS, TICK_MS } from '../../contracts';
import type { DerivedCombatStats, EmitEvent, EncounterState, EngineState } from '../../contracts';
import { weightedPick, type DeterministicRng } from '../../core/prng';
import { levelForXp, MAX_LEVEL, XP_PER_LEGACY_POINT, xpForLevel } from '../../core/xp';
import type { ModifierPipeline } from '../../modifiers/pipeline';
import { clearNonPersistentStatuses, isIncapacitated, isSilenced, tickTargetStatuses } from '../status';
import { applySkill } from './effects';
import { rewardKill } from './rewards';
import { effectiveMonsterStats, type CombatStats } from './stats';
import { getMatchingShot, runAutoSupply } from './supplies';
import { effectiveMpCost, isSpellCast, needsSkill, selectPlayerSkill, skillInterval, usesSpiritshot } from './targeting';

/** 创建一场新的怪物遭遇初始状态。 */
export function newEncounter(monsterHp: number, monsterMp: number): EncounterState {
  return { monsterHp, monsterMp, respawnRemainingMs: 0, playerActionMs: 0, monsterActionMs: 0, monsterCooldowns: {}, monsterStatuses: [] };
}

/** 将冷却表内所有条目推进 1 Tick（TICK_MS），归零后移除键保持存档整洁。 */
export function tickCooldowns(cooldowns: Record<string, number>): void {
  for (const id in cooldowns) {
    const remaining = (cooldowns[id] ?? 0) - TICK_MS;
    if (remaining > 0) cooldowns[id] = remaining;
    else delete cooldowns[id];
  }
}

/** 每三秒结算自然恢复；满值时不储存下一次恢复的进度。 */
export function tickRegen(state: EngineState, stats: DerivedCombatStats): void {
  const { combat } = state;
  const inCombat = state.activeActivity?.kind === 'combat';
  if (combat.playerHp >= stats.maxHp) combat.hpRegenAccumulatorMs = 0;
  else if ((combat.hpRegenAccumulatorMs += TICK_MS) >= REGEN_INTERVAL_MS) {
    combat.hpRegenAccumulatorMs %= REGEN_INTERVAL_MS;
    combat.playerHp += Math.min(stats.maxHp - combat.playerHp, Math.round(stats.hpRegen * (inCombat ? 0.25 : 1.5) * (REGEN_INTERVAL_MS / 1000)));
  }
  if (combat.playerMp >= stats.maxMp) combat.mpRegenAccumulatorMs = 0;
  else if ((combat.mpRegenAccumulatorMs += TICK_MS) >= REGEN_INTERVAL_MS) {
    combat.mpRegenAccumulatorMs %= REGEN_INTERVAL_MS;
    combat.playerMp += Math.min(stats.maxMp - combat.playerMp, Math.round(stats.mpRegen * (inCombat ? 0.35 : 1.5) * (REGEN_INTERVAL_MS / 1000)));
  }
}

/** 阵亡只扣本级经验；移除临时状态后按剩余修饰符回满。 */
export function handlePlayerDefeated(
  state: EngineState, monsterId: string, registry: GameDataRegistry, modifiers: ModifierPipeline, playerStats: () => CombatStats, emit: EmitEvent,
): void {
  const slotIndex = state.activeClassSlotIndex;
  const slot = state.classSlots[slotIndex]!;
  const level = levelForXp(slot.xp);
  const floor = xpForLevel(level);
  const span = level < MAX_LEVEL ? xpForLevel(level + 1) - floor : floor - xpForLevel(level - 1);
  const penalty = Math.floor((span / XP_PER_LEGACY_POINT) * DEATH_XP_PENALTY_PCT) * XP_PER_LEGACY_POINT;
  const lost = Math.min(slot.xp - floor, penalty);
  if (lost > 0) {
    slot.xp -= lost;
    emit({ type: 'CLASS_XP_LOST', slotIndex, jobId: slot.jobId, amount: lost });
  }
  clearNonPersistentStatuses(state, registry, emit);
  modifiers.markDirty();
  emit({ type: 'PLAYER_DEFEATED', monsterId });
  const { maxHp, maxMp } = playerStats();
  Object.assign(state.combat, { playerHp: maxHp, playerMp: maxMp, hpRegenAccumulatorMs: 0, mpRegenAccumulatorMs: 0, encounter: null });
  state.activeActivity = null;
  emit({ type: 'ACTION_STOPPED', reason: 'PLAYER_DEFEATED' });
}

/** 怪物周期效果先结算；双方可行动时玩家先手，击杀后本 Tick 不再反击。 */
export function tickCombat(
  state: EngineState, monster: Monster, registry: GameDataRegistry, modifiers: ModifierPipeline,
  playerStats: () => CombatStats, pDefWithoutShield: () => number, rng: DeterministicRng, emit: EmitEvent,
): void {
  const { combat } = state;
  const encounter = combat.encounter!;
  tickCooldowns(encounter.monsterCooldowns);
  if (encounter.respawnRemainingMs > 0) {
    encounter.respawnRemainingMs -= TICK_MS;
    if (encounter.respawnRemainingMs === 0) combat.encounter = newEncounter(monster.stats.maxHp, monster.stats.maxMp);
    return;
  }
  const finishKill = () => {
    if (!rewardKill(state, monster, registry, modifiers, rng, emit)) {
      combat.respawnCooldowns[monster.id] = MONSTER_RESPAWN_MS;
      combat.encounter = null;
      state.activeActivity = null;
      emit({ type: 'ACTION_STOPPED', reason: 'CAPACITY_LIMIT' });
    } else {
      combat.encounter = { ...newEncounter(0, 0), respawnRemainingMs: MONSTER_RESPAWN_MS };
      playerStats();
    }
  };

  if (encounter.monsterStatuses.length) {
    const foe = effectiveMonsterStats(monster, encounter, registry);
    const result = tickTargetStatuses(state, 'monster', foe.stats, registry, foe.modifiers, emit);
    if (result.died) { finishKill(); return; }
    if (result.modifiersChanged) {
      const { stats } = effectiveMonsterStats(monster, encounter, registry);
      encounter.monsterHp = Math.min(encounter.monsterHp, stats.maxHp);
      encounter.monsterMp = Math.min(encounter.monsterMp, stats.maxMp);
    }
  }
  runAutoSupply(state, registry, modifiers, playerStats, emit);
  if (!isIncapacitated(combat.playerStatuses, registry)) {
    const player = playerStats();
    const choice = selectPlayerSkill(state, registry, player, modifiers);
    const shot = usesSpiritshot(choice) ? getMatchingShot(state, 'spiritshot', registry) : undefined;
    const interval = skillInterval(player, choice?.level, shot);
    // 仅保存行动进度；每 Tick 重查资源、状态与优先级，不保存候选技能。
    const previous = encounter.playerActionMs;
    if (previous >= interval - TICK_MS) {
      encounter.playerActionMs = Math.max(0, previous - interval + TICK_MS);
      applySkill(choice, 'player', state, monster, registry, playerStats, pDefWithoutShield, modifiers, rng, emit, shot);
      if (!encounter.monsterHp) { finishKill(); return; }
    } else encounter.playerActionMs += TICK_MS;
  }

  const statuses = encounter.monsterStatuses;
  if (isIncapacitated(statuses, registry)) return;
  const foe = effectiveMonsterStats(monster, encounter, registry);
  const monsterInterval = foe.stats.attackIntervalMs;
  encounter.monsterActionMs = Math.min(Number.MAX_SAFE_INTEGER, encounter.monsterActionMs + TICK_MS);
  if (encounter.monsterActionMs < monsterInterval) return;
  const silenced = isSilenced(statuses, registry);
  // 统一在怪物行动节拍上对全部就绪技能做加权抽签，避免短读条技能饿死长间隔技能。
  const ready = monster.skills.flatMap(({ skillId, skillLevel, weight }) => {
    const skill = registry.combatSkills.get(skillId)!;
    const level = skill.levels[skillLevel - 1]!;
    const choice = { skill, level };
    if (encounter.monsterCooldowns[skillId] || skill.requiredWeaponTypes || skill.requiresShield || (silenced && isSpellCast(choice))
      || effectiveMpCost(level, foe.modifiers) > encounter.monsterMp || level.hpCost >= encounter.monsterHp
      || !needsSkill(choice, encounter.monsterHp, encounter.monsterMp, foe.stats, statuses, registry)) return [];
    return [{ choice, weight }];
  });
  const selected = weightedPick(ready, rng);
  if (!selected) {
    encounter.monsterActionMs = monsterInterval;
    return;
  }
  encounter.monsterActionMs -= monsterInterval;
  applySkill(selected.choice, 'monster', state, monster, registry, playerStats, pDefWithoutShield, modifiers, rng, emit);
  if (!combat.playerHp) handlePlayerDefeated(state, monster.id, registry, modifiers, playerStats, emit);
  else runAutoSupply(state, registry, modifiers, playerStats, emit);
}
