import type { GameDataRegistry, ModifierEntry, PrimaryStats, StatusControl, StatusEffect } from '@lineage/game-data';
import { TICK_MS, type ActiveStatusInstance, type CombatSide, type EmitEvent, type EngineState } from '../contracts';
import type { DeterministicRng } from '../core/prng';
import type { ModifierPipeline } from '../modifiers/pipeline';

export interface StatusResists {
  stunResist: number;
  sleepResist: number;
  silenceResist: number;
  rootResist: number;
  dotResist: number;
}

const controlResists = { stun: 'stunResist', sleep: 'sleepResist', silence: 'silenceResist', root: 'rootResist' } as const;

/** 敌方异常的非零命中率受六维与专项抗性影响，保留 10%～90% 的判定区间。 */
export function computeStatusLandChance(chance: number, status: StatusEffect, primary: PrimaryStats, resists: StatusResists): number {
  if (chance <= 0) return 0;
  const shift = status.resistStat === 'none' ? 0 : (30 - primary[status.resistStat]) * 0.01;
  const resist = status.control ? resists[controlResists[status.control]] : status.dotDamagePerTick !== undefined ? resists.dotResist : 0;
  return Math.min(0.9, Math.max(0.1, chance * (1 + shift) * (1 - resist)));
}

export function rollStatusLand(
  chance: number, target: 'self' | 'enemy', status: StatusEffect, primary: PrimaryStats, resists: StatusResists, rng: DeterministicRng,
): boolean {
  return rng.rollChance(target === 'enemy' && status.category === 'debuff'
    ? computeStatusLandChance(chance, status, primary, resists) : chance);
}

function statusInGroup(list: readonly ActiveStatusInstance[], def: StatusEffect, registry: GameDataRegistry): number {
  return list.findIndex(({ statusId }) => registry.statuses.get(statusId)!.stackGroup === def.stackGroup);
}

export function canApplyStatus(list: readonly ActiveStatusInstance[], statusId: string, registry: GameDataRegistry): boolean {
  const def = registry.statuses.get(statusId)!;
  const existing = list[statusInGroup(list, def, registry)];
  return !existing || existing.statusId === statusId || registry.statuses.get(existing.statusId)!.stackOrder <= def.stackOrder;
}

/** 同组只保留一条实例；续期不重置周期余数，避免频繁续杯吞掉周期效果。 */
export function applyStatus(
  list: ActiveStatusInstance[], target: CombatSide, statusId: string, durationMs: number, sourceSkillId: string,
  registry: GameDataRegistry, emit: EmitEvent,
): boolean {
  const def = registry.statuses.get(statusId)!;
  const index = statusInGroup(list, def, registry);
  const existing = list[index];
  const remainingMs = def.category === 'toggle' ? TICK_MS : durationMs;
  let stacks = 1;
  if (existing?.statusId === statusId) {
    stacks = Math.min(def.maxStacks, existing.stacks + 1);
    Object.assign(existing, { remainingMs, stacks, sourceSkillId });
  } else {
    if (existing) {
      if (registry.statuses.get(existing.statusId)!.stackOrder > def.stackOrder) return false;
      removeAt(list, index, target, 'STATUS_EXPIRED', emit);
    }
    list.push({ statusId, remainingMs, stacks, tickAccumulatorMs: 0, sourceSkillId });
  }
  emit({ type: 'STATUS_APPLIED', target, statusId, durationMs: def.category === 'toggle' ? 0 : durationMs, stacks });
  return true;
}

function removeAt(list: ActiveStatusInstance[], index: number, target: CombatSide, type: 'STATUS_EXPIRED' | 'STATUS_CLEANSED', emit: EmitEvent): void {
  const [removed] = list.splice(index, 1);
  emit({ type, target, statusId: removed!.statusId });
}

export function removeStatusById(list: ActiveStatusInstance[], target: CombatSide, statusId: string, emit: EmitEvent): boolean {
  const index = list.findIndex((status) => status.statusId === statusId);
  if (index < 0) return false;
  removeAt(list, index, target, 'STATUS_EXPIRED', emit);
  return true;
}

function isCleanseable(def: StatusEffect, stackGroups?: readonly string[]): boolean {
  return def.category === 'debuff' && def.cleanseable && (stackGroups === undefined || stackGroups.includes(def.stackGroup));
}

export function cleanseDebuffs(
  list: ActiveStatusInstance[], target: CombatSide, maxCount: number, registry: GameDataRegistry, emit: EmitEvent, stackGroups?: readonly string[],
) {
  let cleansed = 0;
  let modifiersChanged = false;
  for (let i = 0; i < list.length && cleansed < maxCount;) {
    const def = registry.statuses.get(list[i]!.statusId)!;
    if (!isCleanseable(def, stackGroups)) { i++; continue; }
    removeAt(list, i, target, 'STATUS_CLEANSED', emit);
    cleansed++;
    modifiersChanged ||= def.modifiers.length > 0;
  }
  return { cleansed, modifiersChanged };
}

export function breakStatusesOnDamage(list: ActiveStatusInstance[], target: CombatSide, registry: GameDataRegistry, emit: EmitEvent): boolean {
  let changed = false;
  for (let i = 0; i < list.length;) {
    const def = registry.statuses.get(list[i]!.statusId)!;
    if (def.control !== 'sleep' && !def.breakOnDamage) { i++; continue; }
    removeAt(list, i, target, 'STATUS_EXPIRED', emit);
    changed = true;
  }
  return changed;
}

export function hasControl(list: readonly ActiveStatusInstance[], control: StatusControl, registry: GameDataRegistry): boolean {
  return list.some(({ statusId }) => registry.statuses.get(statusId)!.control === control);
}

export function isIncapacitated(list: readonly ActiveStatusInstance[], registry: GameDataRegistry): boolean {
  return hasControl(list, 'stun', registry) || hasControl(list, 'sleep', registry);
}

export function isSilenced(list: readonly ActiveStatusInstance[], registry: GameDataRegistry): boolean {
  return hasControl(list, 'silence', registry);
}

export function hasCleanseableDebuff(list: readonly ActiveStatusInstance[], registry: GameDataRegistry, stackGroups?: readonly string[]): boolean {
  return list.some(({ statusId }) => isCleanseable(registry.statuses.get(statusId)!, stackGroups));
}

export function collectStatusModifiers(list: readonly ActiveStatusInstance[], registry: GameDataRegistry): ModifierEntry[] {
  const entries: ModifierEntry[] = [];
  for (const { statusId, stacks } of list.toSorted((a, b) => a.statusId < b.statusId ? -1 : Number(a.statusId !== b.statusId))) {
    const modifiers = registry.statuses.get(statusId)!.modifiers;
    for (let i = 0; i < stacks; i++) entries.push(...modifiers);
  }
  return entries;
}

function deactivateToggle(state: EngineState, sourceSkillId: string): void {
  const slot = state.classSlots[state.activeClassSlotIndex]!;
  slot.activeToggles = slot.activeToggles.filter((id) => id !== sourceSkillId);
}

export function clearNonPersistentStatuses(state: EngineState, registry: GameDataRegistry, emit: EmitEvent): boolean {
  const list = state.combat.playerStatuses;
  const before = list.length;
  for (let i = 0; i < list.length;) {
    const inst = list[i]!;
    const def = registry.statuses.get(inst.statusId)!;
    if (def.persistOnDeath) { i++; continue; }
    if (def.category === 'toggle') deactivateToggle(state, inst.sourceSkillId);
    removeAt(list, i, 'player', 'STATUS_EXPIRED', emit);
  }
  return list.length !== before;
}

/** 技能手动或自动升级后，将已开启开关的运行状态同步替换为新等级对应的 toggleStatusId。 */
export function reconcileActiveToggles(
  state: EngineState, registry: GameDataRegistry, modifiers: ModifierPipeline, emit: EmitEvent,
): void {
  const slot = state.classSlots[state.activeClassSlotIndex]!;
  const { playerStatuses, playerMp } = state.combat;
  for (const skillId of [...slot.activeToggles]) {
    const skill = registry.combatSkills.get(skillId);
    const rank = slot.learnedSkills[skillId] ?? 0;
    const expectedId = skill?.kind === 'toggle' ? skill.levels[rank - 1]?.toggleStatusId : undefined;
    const running = playerStatuses.find((inst) => inst.sourceSkillId === skillId && registry.statuses.get(inst.statusId)?.category === 'toggle');
    if (!running || !expectedId || running.statusId === expectedId) continue;
    removeStatusById(playerStatuses, 'player', running.statusId, emit);
    const expectedDef = registry.statuses.get(expectedId)!;
    if (canApplyStatus(playerStatuses, expectedId, registry) && (playerMp > 0 || expectedDef.mpDrainPerTick === undefined)) {
      applyStatus(playerStatuses, 'player', expectedId, TICK_MS, skillId, registry, emit);
    } else {
      slot.activeToggles = slot.activeToggles.filter((id) => id !== skillId);
    }
    modifiers.markDirty();
  }
}

/** 玩家与怪物共用周期处理；先支付持续耗蓝，再结算当期治疗、按伤害类型减免的持续伤害与到期。 */
export function tickTargetStatuses(
  state: EngineState, side: CombatSide, stats: { maxHp: number; maxMp: number; pDef: number; mDef: number }, registry: GameDataRegistry,
  modifiers: ModifierPipeline | undefined, emit: EmitEvent,
) {
  const { combat, activeActivity } = state;
  const encounter = combat.encounter;
  const player = side === 'player';
  const list = player ? combat.playerStatuses : encounter!.monsterStatuses;
  let modifiersChanged = false;
  for (let i = 0; i < list.length;) {
    const inst = list[i]!;
    const def = registry.statuses.get(inst.statusId)!;
    const interval = def.tickIntervalMs;
    if (interval !== undefined) {
      inst.tickAccumulatorMs += TICK_MS;
      if (inst.tickAccumulatorMs >= interval) {
        inst.tickAccumulatorMs -= interval;
        const hp = player ? combat.playerHp : encounter!.monsterHp;
        const mp = player ? combat.playerMp : encounter!.monsterMp;
        const cost = Math.round((def.mpDrainPerTick ?? 0) * inst.stacks);
        if (mp < cost) {
          if (player && def.category === 'toggle') deactivateToggle(state, inst.sourceSkillId);
          removeAt(list, i, side, 'STATUS_EXPIRED', emit);
          modifiersChanged = true;
          continue;
        }
        const healBase = (def.hotHpPerTick ?? 0) * inst.stacks;
        const damageBase = (def.dotDamagePerTick ?? 0) * inst.stacks;
        const healHp = Math.min(Math.max(0, stats.maxHp - hp), Math.round(healBase && (modifiers?.computeStat('healReceivedPct', healBase, { min: 0 }) ?? healBase)));
        const restoreMp = Math.min(Math.max(0, stats.maxMp - (mp - cost)), Math.round((def.hotMpPerTick ?? 0) * inst.stacks));
        const rawDot = damageBase ? (modifiers?.computeStat('damageTakenPct', damageBase, { min: 0 }) ?? damageBase) : 0;
        const dotDef = def.dotDamageType === 'physical' ? stats.pDef : stats.mDef;
        const mitigatedDot = rawDot > 0 ? Math.max(1, Math.round(rawDot * (100 / (100 + dotDef)))) : 0;
        const damage = Math.min(hp + healHp - Number(player && activeActivity?.kind !== 'combat'), mitigatedDot);
        const nextHp = hp + healHp - damage;
        if (player) { combat.playerHp = nextHp; combat.playerMp = mp - cost + restoreMp; }
        else { encounter!.monsterHp = nextHp; encounter!.monsterMp = mp - cost + restoreMp; }
        if (damage || healHp || restoreMp) {
          emit({ type: 'STATUS_TICK', target: side, statusId: inst.statusId,
            ...(damage ? { damage } : {}), ...(healHp ? { healHp } : {}), ...(restoreMp ? { restoreMp } : {}) });
          const source = { target: side, source: 'status', statusId: inst.statusId } as const;
          if (healHp) emit({ type: 'COMBAT_HEAL', ...source, amount: healHp });
          if (restoreMp) emit({ type: 'COMBAT_MP_RESTORED', ...source, amount: restoreMp });
        }
        if (nextHp === 0) {
          // 致命一跳若恰为状态最后 1 Tick，仍须先结算过期，避免 persistOnDeath 状态残留超时多跳一次。
          if (def.category !== 'toggle') {
            inst.remainingMs -= TICK_MS;
            if (inst.remainingMs <= 0) {
              removeAt(list, i, side, 'STATUS_EXPIRED', emit);
              modifiersChanged ||= def.modifiers.length > 0;
            }
          }
          return { died: true, modifiersChanged };
        }
      }
    }
    if (def.category !== 'toggle') {
      inst.remainingMs -= TICK_MS;
      if (inst.remainingMs <= 0) {
        removeAt(list, i, side, 'STATUS_EXPIRED', emit);
        modifiersChanged ||= def.modifiers.length > 0;
        continue;
      }
    }
    i++;
  }
  return { died: false, modifiersChanged };
}
