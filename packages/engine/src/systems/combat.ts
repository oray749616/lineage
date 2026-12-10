import { PrimaryStatSchema } from '@lineage/game-data';
import type { CombatSkill, CombatSkillLevel, GameDataRegistry, Item, Monster, PrimaryStats } from '@lineage/game-data';
import { BASE_ATTACK_INTERVAL_MS, BASE_ATK_SPD, BASE_CAST_SPD, DEATH_XP_PENALTY_PCT, MONSTER_RESPAWN_MS, REGEN_INTERVAL_MS, TICK_MS } from '../contracts';
import type { ActiveStatusInstance, CombatSide, DerivedCombatStats, EmitEvent, EncounterState, EngineState } from '../contracts';
import type { DeterministicRng } from '../core/prng';
import { autoLearnForSlot, awardClassXp, levelForXp, MAX_LEVEL, xpForLevel } from '../core/xp';
import { ModifierPipeline } from '../modifiers/pipeline';
import { addItem, canAddItems, getItemQty, removeItem } from './bank';
import { recordQuestKill, syncCollectQuests } from './quests';
import {
  applyStatus, breakStatusesOnDamage, canApplyStatus, cleanseDebuffs, clearNonPersistentStatuses, collectStatusModifiers,
  hasCleanseableDebuff, isIncapacitated, isSilenced, reconcileActiveToggles, rollStatusLand, tickTargetStatuses,
} from './status';

type CombatStats = DerivedCombatStats & { primaryStats: PrimaryStats };
type CombatBase = Omit<DerivedCombatStats, 'attackIntervalMs' | 'lifeStealPct' | 'stunResist' | 'sleepResist' | 'silenceResist' | 'rootResist' | 'dotResist'>;

function resolvePrimary(base: PrimaryStats, modifiers?: ModifierPipeline): PrimaryStats {
  if (!modifiers) return base;
  const primary = { ...base };
  for (const stat of PrimaryStatSchema.options) primary[stat] = Math.round(modifiers.computeStat(stat, base[stat], { min: 1, max: 99 }));
  return primary;
}

function resolveCombat(base: CombatBase, primaryStats: PrimaryStats, modifiers?: ModifierPipeline): CombatStats {
  const val = (stat: keyof CombatBase, min = 0, max = Infinity) => modifiers?.computeStat(stat, base[stat], { min, max }) ?? base[stat];
  const resist = (stat: 'stunResist' | 'sleepResist' | 'silenceResist' | 'rootResist' | 'dotResist') =>
    modifiers?.computeStat(stat, 0, { min: -0.9, max: 0.9 }) ?? 0;
  const atkSpd = val('atkSpd', 50);
  return {
    primaryStats, maxHp: Math.round(val('maxHp', 1, Number.MAX_SAFE_INTEGER)), maxMp: Math.round(val('maxMp', 0, Number.MAX_SAFE_INTEGER)),
    hpRegen: val('hpRegen'), mpRegen: val('mpRegen'), pAtk: val('pAtk', 1), mAtk: val('mAtk'), pDef: val('pDef'), mDef: val('mDef'),
    atkSpd, castSpd: val('castSpd', 50), pCritRate: val('pCritRate', 0, 1), mCritRate: val('mCritRate', 0, 1),
    critDamage: val('critDamage', 1), accuracy: val('accuracy'), evasion: val('evasion'), attackIntervalMs: attackInterval(atkSpd),
    lifeStealPct: modifiers?.computeStat('lifeStealPct', 0, { min: 0, max: 1 }) ?? 0,
    stunResist: resist('stunResist'), sleepResist: resist('sleepResist'), silenceResist: resist('silenceResist'),
    rootResist: resist('rootResist'), dotResist: resist('dotResist'),
  };
}

/** 先锁定六维，再推导基值；装备等衍生属性修饰符只在第二阶段叠加。 */
export function combatStats(state: EngineState, registry: GameDataRegistry, modifiers: ModifierPipeline): CombatStats {
  const slot = state.classSlots[state.activeClassSlotIndex]!;
  const growth = registry.jobs.get(slot.jobId)!.baseStatGrowthPerLevel;
  const primary = resolvePrimary(registry.jobs.get(slot.jobHistory[0]!)!.basePrimaryStats!, modifiers);
  const level = levelForXp(slot.xp);
  const n = level - 1;
  const str = 1 + (primary.str - 30) * 0.02;
  const con = 1 + (primary.con - 30) * 0.015;
  const dex = 1 + (primary.dex - 30) * 0.01;
  const int = 1 + (primary.int - 30) * 0.025;
  const wit = 1 + (primary.wit - 20) * 0.025;
  const men = 1 + (primary.men - 30) * 0.015;
  const precision = Math.round(Math.sqrt(primary.dex) * 6 + level);
  return resolveCombat({
    maxHp: (100 + growth.maxHp * n) * con, maxMp: (50 + growth.maxMp * n) * men,
    hpRegen: (1.5 + n * 0.1) * con, mpRegen: (0.9 + n * 0.06) * men,
    pAtk: (10 + growth.pAtk * n) * str, mAtk: (10 + growth.mAtk * n) * int,
    pDef: 2 + growth.pDef * n, mDef: (2 + growth.mDef * n) * men,
    atkSpd: BASE_ATK_SPD * dex, castSpd: BASE_CAST_SPD * wit, critDamage: 2,
    pCritRate: 0.04 + Math.max(0, primary.dex - 20) * 0.002,
    mCritRate: 0.04 + Math.max(0, primary.wit - 15) * 0.002,
    accuracy: precision, evasion: precision,
  }, primary, modifiers);
}

/** 怪物以静态战斗值为基线；没有状态时不创建属性桶。 */
export function effectiveMonsterStats(monster: Monster, encounter: EncounterState, registry: GameDataRegistry) {
  const modifiers = encounter.monsterStatuses.length ? new ModifierPipeline() : undefined;
  modifiers?.rebuild(collectStatusModifiers(encounter.monsterStatuses, registry));
  const primary = resolvePrimary(monster.primaryStats, modifiers);
  const precision = Math.round(Math.sqrt(primary.dex) * 6 + monster.combatLevel);
  const stats = resolveCombat({ ...monster.stats, hpRegen: 0, mpRegen: 0, mCritRate: 0.04, critDamage: 2,
    accuracy: monster.stats.accuracy || precision, evasion: monster.stats.evasion || precision }, primary, modifiers);
  return { stats, modifiers };
}

/** 将攻速数值（atkSpd）反比换算为攻击间隔毫秒数（最低 400ms）。 */
function attackInterval(speed: number): number {
  return Math.max(400, Math.round((BASE_ATTACK_INTERVAL_MS * BASE_ATK_SPD) / speed));
}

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

function healingAmount(raw: number, missingHp: number, modifiers?: ModifierPipeline): number {
  return Math.min(missingHp, Math.round(modifiers?.computeStat('healReceivedPct', raw, { min: 0 }) ?? raw));
}

/** 至少有一项效果能够生效才消耗库存；药水冷却按物品 ID 独立记录。 */
export function useConsumable(
  state: EngineState, item: Item | undefined, stats: DerivedCombatStats, registry: GameDataRegistry, modifiers: ModifierPipeline, emit: EmitEvent,
): string | null {
  const effect = item?.consumableEffect;
  if (item?.category !== 'consumable' || !effect) return 'INVALID_CONSUMABLE';
  const { combat } = state;
  if (combat.playerCooldowns[item.id] || !getItemQty(state, item.id)) return 'CANNOT_USE_CONSUMABLE';
  const heal = effect.healHp ? healingAmount(effect.healHp, stats.maxHp - combat.playerHp, modifiers) : 0;
  const restore = Math.min(stats.maxMp - combat.playerMp, effect.restoreMp ?? 0);
  const cleanse = effect.cleanseDebuffs && hasCleanseableDebuff(combat.playerStatuses, registry);
  const status = effect.applyStatusId && canApplyStatus(combat.playerStatuses, effect.applyStatusId, registry) ? effect.applyStatusId : undefined;
  if (heal <= 0 && restore <= 0 && !cleanse && !status) return 'CANNOT_USE_CONSUMABLE';
  if (!Number.isSafeInteger(state.bankVersion + 1)) return 'CAPACITY_LIMIT';
  removeItem(state, item.id, 1, emit);
  if (effect.cooldownMs) combat.playerCooldowns[item.id] = effect.cooldownMs;
  const source = { target: 'player', source: 'consumable', itemId: item.id } as const;
  if (heal > 0) { combat.playerHp += heal; emit({ type: 'COMBAT_HEAL', ...source, amount: heal }); }
  if (restore > 0) { combat.playerMp += restore; emit({ type: 'COMBAT_MP_RESTORED', ...source, amount: restore }); }
  if (cleanse && cleanseDebuffs(combat.playerStatuses, 'player', effect.cleanseDebuffs!, registry, emit).modifiersChanged) modifiers.markDirty();
  if (status && applyStatus(combat.playerStatuses, 'player', status, effect.statusDurationMs!, item.id, registry, emit)) modifiers.markDirty();
  syncCollectQuests(state, registry, emit, item.id);
  return null;
}

function runAutoSupply(state: EngineState, registry: GameDataRegistry, modifiers: ModifierPipeline, playerStats: () => CombatStats, emit: EmitEvent): void {
  const { combat } = state;
  const use = (id: string) => useConsumable(state, registry.items.get(id), playerStats(), registry, modifiers, emit) === null;
  const { autoCleansePotionId, autoHpPotionId, autoMpPotionId } = combat;
  if (autoCleansePotionId) {
    while (hasCleanseableDebuff(combat.playerStatuses, registry) && use(autoCleansePotionId)) { /* 逐次检查库存与冷却。 */ }
  }
  if (autoHpPotionId) {
    // 仅在存在血量缺口且本次喝药确实抬升了 HP 时继续循环，防止带 Buff 的零冷却药水在满血时被刷空。
    while (combat.playerHp < playerStats().maxHp && combat.playerHp <= Math.floor(playerStats().maxHp * combat.autoHpThresholdPct)) {
      const before = combat.playerHp;
      if (!use(autoHpPotionId) || combat.playerHp <= before) break;
    }
  }
  if (autoMpPotionId) {
    while (combat.playerMp < playerStats().maxMp && combat.playerMp <= Math.floor(playerStats().maxMp * combat.autoMpThresholdPct)) {
      const before = combat.playerMp;
      if (!use(autoMpPotionId) || combat.playerMp <= before) break;
    }
  }
  playerStats();
}

function getMatchingShot(state: EngineState, category: 'soulshot' | 'spiritshot', registry: GameDataRegistry): Item | undefined {
  const id = category === 'soulshot' ? state.combat.autoSoulshotId : state.combat.autoSpiritshotId;
  if (!id || !state.equipment.weapon) return undefined;
  const weapon = registry.items.get(state.equipment.weapon);
  const shot = registry.items.get(id);
  if (weapon && shot?.category === category && shot.grade === weapon.grade && shot.shotPower
    && getItemQty(state, id) >= shot.shotPower.consumePerAttack && Number.isSafeInteger(state.bankVersion + 1)) return shot;
}

type SkillChoice = { skill: CombatSkill; level: CombatSkillLevel };

/** 沉默仅阻止法术/增益/纯异常施法，不以是否耗蓝误判物理战技。 */
function isBlockedBySilence({ skill, level }: SkillChoice): boolean {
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

function effectiveMpCost(level: CombatSkillLevel, modifiers?: ModifierPipeline): number {
  return level.mpCost ? Math.max(1, Math.round(modifiers?.computeStat('mpCostPct', level.mpCost, { min: 0 }) ?? level.mpCost)) : 0;
}

function needsSkill(choice: SkillChoice, hp: number, mp: number, stats: DerivedCombatStats, statuses: ActiveStatusInstance[], registry: GameDataRegistry): boolean {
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
function selectPlayerSkill(state: EngineState, registry: GameDataRegistry, stats: DerivedCombatStats, modifiers: ModifierPipeline): SkillChoice | undefined {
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
    if ((!silenced || !isBlockedBySilence(choice)) && needsSkill(choice, combat.playerHp, combat.playerMp, stats, combat.playerStatuses, registry)) return choice;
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

function skillInterval(stats: DerivedCombatStats, level?: CombatSkillLevel, shot?: Item): number {
  if (!level?.castTimeMs) return stats.attackIntervalMs;
  return Math.max(TICK_MS, Math.min(Number.MAX_SAFE_INTEGER,
    Math.round(level.castTimeMs * (BASE_CAST_SPD / (stats.castSpd * (1 + (shot?.shotPower?.castSpdAddPct ?? 0)))))));
}

/** 只有法术类读条使用魔灵弹加速，纯物理读条只使用灵魂弹。 */
function usesSpiritshot(choice: SkillChoice | undefined): boolean {
  return Boolean(choice?.level.castTimeMs && (choice.skill.kind !== 'active' || choice.level.effects?.some((effect) =>
    (effect.type === 'DEAL_DAMAGE' && effect.damageType === 'magic') || effect.type === 'RESTORE_MP'
    || effect.type === 'CLEANSE' || effect.type === 'APPLY_STATUS' || (effect.type === 'HEAL_SELF' && effect.ratioOfDamage === undefined))));
}

export function getPlayerActionIntervalMs(state: EngineState, registry: GameDataRegistry, stats: DerivedCombatStats, modifiers: ModifierPipeline): number {
  const choice = selectPlayerSkill(state, registry, stats, modifiers);
  return skillInterval(stats, choice?.level, usesSpiritshot(choice) ? getMatchingShot(state, 'spiritshot', registry) : undefined);
}

/** 基于确定性 PRNG 按权重随机抽取一条候选条目（用于怪物选招与掉落表抽取）。 */
function weightedPick<T extends { weight: number }>(entries: readonly T[], rng: DeterministicRng): T | undefined {
  const total = entries.reduce((sum, entry) => sum + entry.weight, 0);
  if (total === 0) return undefined;
  if (!Number.isFinite(total)) throw new RangeError('Non-finite weight total');
  let roll = rng.nextFloat() * total;
  for (const entry of entries) {
    roll -= entry.weight;
    if (roll < 0) return entry;
  }
  return entries.at(-1);
}

const BASIC_ATTACK = [{ type: 'DEAL_DAMAGE', damageType: 'physical', scalingStat: 'pAtk', power: 0, ratio: 1, canCrit: true, ignoreShield: false }] as const;

/** 按声明顺序执行技能效果；空技能 ID 表示引擎普攻，不依赖数据包提供普攻 ID。 */
function applySkill(
  choice: SkillChoice | undefined, side: CombatSide, state: EngineState, monster: Monster, registry: GameDataRegistry,
  playerStats: () => CombatStats, pDefWithoutShield: () => number, modifiers: ModifierPipeline, rng: DeterministicRng, emit: EmitEvent, castShot?: Item,
): void {
  const skill = choice?.skill;
  if (skill?.customHandler !== undefined) throw new Error(`Unsupported combat handler: ${skill.customHandler}`);
  const skillId = skill?.id ?? '';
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

/**
 * 原子结算击杀奖励（掉落、金币、SP、职业经验与击杀计数）：
 * 若任意数值或背包堆叠将溢出安全整数上限，直接返回 false，不发放任何部分奖励。
 */
function rewardKill(
  state: EngineState, monster: Monster, registry: GameDataRegistry, modifiers: ModifierPipeline,
  rng: DeterministicRng, emit: EmitEvent,
): boolean {
  const table = registry.dropTables.get(monster.dropTableId)!;
  const drops: Array<{ itemId: string; qty: number }> = [];
  for (let i = 0; i < table.rolls; i++) {
    const drop = weightedPick(table.entries, rng);
    if (drop?.itemId) drops.push({ itemId: drop.itemId, qty: rng.nextInt(drop.minQty, drop.maxQty) });
  }
  const gold = rng.nextInt(...monster.goldRange);
  const nextKills = (state.monstersDefeated[monster.id] ?? 0) + 1;
  const slotIndex = state.activeClassSlotIndex;
  const slot = state.classSlots[slotIndex]!;
  if (
    !Number.isSafeInteger(state.gold + gold)
    || !Number.isSafeInteger(slot.sp + monster.spReward)
    || !Number.isFinite(slot.xp + monster.xpReward)
    || !Number.isSafeInteger(nextKills)
    || !canAddItems(state, drops)
  ) {
    return false;
  }
  for (const { itemId, qty } of drops) addItem(state, itemId, qty, emit);
  if (gold > 0) {
    state.gold += gold;
    emit({ type: 'GOLD_CHANGED', amount: gold });
  }
  if (monster.spReward > 0) {
    slot.sp += monster.spReward;
    emit({ type: 'SP_CHANGED', slotIndex, amount: monster.spReward });
  }
  if (awardClassXp(slot, slotIndex, monster.xpReward, emit)) {
    autoLearnForSlot(slot, slotIndex, registry, emit);
    reconcileActiveToggles(state, registry, modifiers, emit);
    modifiers.markDirty();
  }
  state.monstersDefeated[monster.id] = nextKills;
  emit({ type: 'MONSTER_DEFEATED', monsterId: monster.id });
  recordQuestKill(state, monster.id, registry, emit);
  if (drops.length) syncCollectQuests(state, registry, emit);
  return true;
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
  const lost = Math.min(slot.xp - floor, Math.floor(span * DEATH_XP_PENALTY_PCT));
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
    if (encounter.monsterCooldowns[skillId] || skill.requiredWeaponTypes || skill.requiresShield || (silenced && isBlockedBySilence(choice))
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
