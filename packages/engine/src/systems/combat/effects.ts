import type { GameDataRegistry, Item, Monster } from '@lineage/game-data';
import type { CombatSide, EmitEvent, EngineState } from '../../contracts';
import type { DeterministicRng } from '../../core/prng';
import type { ModifierPipeline } from '../../modifiers/pipeline';
import { removeItem } from '../bank';
import { syncCollectQuests } from '../quests';
import { applyStatus, breakStatusesOnDamage, canApplyStatus, cleanseDebuffs, rollStatusLand } from '../status';
import { effectiveMonsterStats, type CombatStats } from './stats';
import { getMatchingShot, healingAmount } from './supplies';
import { effectiveMpCost, type SkillChoice } from './targeting';

const BASIC_ATTACK = [{ type: 'DEAL_DAMAGE', damageType: 'physical', scalingStat: 'pAtk', power: 0, ratio: 1, canCrit: true, ignoreShield: false }] as const;

/** 按声明顺序执行技能效果；空技能 ID 表示引擎普攻，不依赖数据包提供普攻 ID。 */
export function applySkill(
  choice: SkillChoice | undefined, side: CombatSide, state: EngineState, monster: Monster, registry: GameDataRegistry,
  playerStats: () => CombatStats, pDefWithoutShield: () => number, modifiers: ModifierPipeline, rng: DeterministicRng, emit: EmitEvent, castShot?: Item,
): void {
  const skill = choice?.skill;
  if (skill?.customHandler !== undefined) throw new Error(`Unsupported combat handler: ${skill.customHandler}`);
  const skillId = skill?.id ?? '';
  emit({ type: 'COMBAT_ACTION', actor: side, skillId });
  const level = choice?.level;
  const encounter = state.combat.encounter!;
  const isPlayer = side === 'player';
  const { combat } = state;
  const self = isPlayer ? combat.playerStatuses : encounter.monsterStatuses;
  const enemy = isPlayer ? encounter.monsterStatuses : combat.playerStatuses;
  const enemySide = isPlayer ? 'monster' : 'player';
  let player = playerStats();
  let foe = effectiveMonsterStats(monster, encounter, registry);
  const updateStatuses = (target: CombatSide) => {
    if (target === 'player') { modifiers.markDirty(); if (combat.playerHp > 0) player = playerStats(); }
    else {
      foe = effectiveMonsterStats(monster, encounter, registry);
      encounter.monsterHp = Math.min(encounter.monsterHp, foe.stats.maxHp);
      encounter.monsterMp = Math.min(encounter.monsterMp, foe.stats.maxMp);
    }
  };
  if (level) {
    const mpCost = effectiveMpCost(level, isPlayer ? modifiers : foe.modifiers);
    if (isPlayer) { combat.playerMp -= mpCost; combat.playerHp -= level.hpCost; }
    else { encounter.monsterMp -= mpCost; encounter.monsterHp -= level.hpCost; }
    if (level.cooldownMs) (isPlayer ? combat.playerCooldowns : encounter.monsterCooldowns)[skillId] = level.cooldownMs;
  }
  const spendShot = (shot: Item | undefined): Item | null => {
    if (!shot) return null;
    removeItem(state, shot.id, shot.shotPower!.consumePerAttack, emit);
    syncCollectQuests(state, registry, emit, shot.id);
    return shot;
  };
  let spiritshot: Item | null | undefined = castShot ? spendShot(castShot) : undefined;
  let soulshot: Item | null | undefined;
  let lastDamage = 0;
  for (const effect of level?.effects ?? BASIC_ATTACK) {
    const attacker = isPlayer ? player : foe.stats;
    const defender = isPlayer ? foe.stats : player;
    const selfMods = isPlayer ? modifiers : foe.modifiers;
    const enemyMods = isPlayer ? foe.modifiers : modifiers;
    const hp = isPlayer ? combat.playerHp : encounter.monsterHp;
    switch (effect.type) {
      case 'DEAL_DAMAGE': {
        lastDamage = 0;
        const enemyHp = isPlayer ? encounter.monsterHp : combat.playerHp;
        if (!enemyHp) break;
        const physical = effect.damageType === 'physical';
        let shot: Item | null = null;
        if (isPlayer) {
          // 蛋弹按每次攻击/施法消耗（含物理未命中），多段技能仍只扣一次。
          if (physical) { if (soulshot === undefined) soulshot = spendShot(getMatchingShot(state, 'soulshot', registry)); shot = soulshot; }
          else { if (spiritshot === undefined) spiritshot = spendShot(getMatchingShot(state, 'spiritshot', registry)); shot = spiritshot; }
        }
        const hitChance = Math.min(0.98, Math.max(0.2, 0.90 + (attacker.accuracy - defender.evasion) * 0.02));
        const event = { type: 'COMBAT_ATTACK', attacker: side, skillId, damageType: effect.damageType } as const;
        if (physical && !rng.rollChance(hitChance)) {
          emit({ ...event, damage: 0, isCrit: false, isMiss: true, shotUsed: shot?.id ?? null });
          break;
        }
        const isCrit = effect.canCrit && rng.rollChance(physical ? attacker.pCritRate : attacker.mCritRate);
        let defense = physical ? defender.pDef : defender.mDef;
        let shieldFactor = 1;
        const shield = !isPlayer && physical ? registry.items.get(state.equipment.shield ?? '') : undefined;
        if (shield?.equipSlot === 'shield') {
          if (effect.ignoreShield) defense = pDefWithoutShield();
          else shieldFactor = 0.85;
        }
        const raw = (attacker[effect.scalingStat] * effect.ratio + effect.power) * (0.9 + rng.nextFloat() * 0.2)
          * (shot?.shotPower?.damageMult ?? 1) * (isCrit ? attacker.critDamage : 1) * shieldFactor;
        const adjusted = enemyMods?.computeStat('damageTakenPct', raw, { min: 0 }) ?? raw;
        lastDamage = Math.min(enemyHp, Math.max(1, Math.round(adjusted - defense * 0.5)));
        if (isPlayer) encounter.monsterHp -= lastDamage;
        else combat.playerHp -= lastDamage;
        emit({ ...event, damage: lastDamage, isCrit, isMiss: false, shotUsed: shot?.id ?? null });
        if (lastDamage > 0 && !skill && physical && attacker.lifeStealPct > 0
          && (!isPlayer || registry.items.get(state.equipment.weapon ?? '')?.weaponType !== 'bow')) {
          const drain = lastDamage * attacker.lifeStealPct;
          const amount = healingAmount(drain, attacker.maxHp - hp, selfMods);
          if (amount > 0) {
            if (isPlayer) combat.playerHp += amount;
            else encounter.monsterHp += amount;
            emit({ type: 'COMBAT_HEAL', target: side, source: 'lifesteal', amount });
          }
        }
        if (breakStatusesOnDamage(enemy, enemySide, registry, emit)) updateStatuses(enemySide);
        break;
      }
      case 'HEAL_SELF': {
        const base = effect.ratioOfDamage === undefined
          ? (effect.flat ?? 0) + attacker.mAtk * (effect.mAtkRatio ?? 0) + attacker.maxHp * (effect.maxHpPct ?? 0)
          : lastDamage * effect.ratioOfDamage;
        const amount = healingAmount(base, attacker.maxHp - hp, selfMods);
        if (amount <= 0) break;
        if (isPlayer) combat.playerHp += amount;
        else encounter.monsterHp += amount;
        emit({ type: 'COMBAT_HEAL', target: side, source: 'skill', skillId, amount });
        break;
      }
      case 'RESTORE_MP': {
        const mp = isPlayer ? combat.playerMp : encounter.monsterMp;
        const amount = Math.min(attacker.maxMp - mp, Math.round(effect.flat));
        if (amount <= 0) break;
        if (isPlayer) combat.playerMp += amount;
        else encounter.monsterMp += amount;
        emit({ type: 'COMBAT_MP_RESTORED', target: side, source: 'skill', skillId, amount });
        break;
      }
      case 'CLEANSE': {
        if (cleanseDebuffs(self, side, effect.maxCount, registry, emit, effect.stackGroups).modifiersChanged) updateStatuses(side);
        break;
      }
      case 'APPLY_STATUS': {
        const targetingSelf = effect.target === 'self';
        const targetStats = targetingSelf ? attacker : defender;
        if (!targetingSelf && !(isPlayer ? encounter.monsterHp : combat.playerHp)) break;
        const list = targetingSelf ? self : enemy;
        const target = targetingSelf ? side : enemySide;
        if (canApplyStatus(list, effect.statusId, registry)
          && rollStatusLand(effect.chance, effect.target, registry.statuses.get(effect.statusId)!, targetStats.primaryStats, targetStats, rng)
          && applyStatus(list, target, effect.statusId, effect.durationMs, skillId, registry, emit)) updateStatuses(target);
        break;
      }
    }
  }
}
