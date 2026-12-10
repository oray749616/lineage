import { PrimaryStatSchema } from '@lineage/game-data';
import type { CombatSkill, CombatSkillLevel, GameDataRegistry, Item, Monster, PrimaryStats } from '@lineage/game-data';
import { BASE_ATTACK_INTERVAL_MS, BASE_ATK_SPD, MONSTER_RESPAWN_MS, TICK_MS } from '../contracts';
import type { CombatSide, DerivedCombatStats, EmitEvent, EncounterState, EngineState } from '../contracts';
import type { DeterministicRng } from '../core/prng';
import { autoLearnForSlot, awardClassXp, levelForXp } from '../core/xp';
import type { ModifierPipeline } from '../modifiers/pipeline';
import { addItem, canAddItems, getItemQty, removeItem } from './bank';

/**
 * 计算当前激活职业槽位的六维与战斗衍生属性。
 * 注：Step 1 暂使用基于等级成长的线性基线，Step 2 将切换为完整《天堂2》六维两阶段推导公式。
 */
export function combatStats(state: EngineState, registry: GameDataRegistry, modifiers: ModifierPipeline): DerivedCombatStats & { primaryStats: PrimaryStats } {
  const slot = state.classSlots[state.activeClassSlotIndex]!;
  const growth = registry.jobs.get(slot.jobId)!.baseStatGrowthPerLevel;
  const root = registry.jobs.get(slot.jobHistory[0]!)!.basePrimaryStats!;
  const primaryStats = { ...root };
  for (const stat of PrimaryStatSchema.options) {
    primaryStats[stat] = Math.round(modifiers.computeStat(stat, root[stat], { min: 1, max: 99 }));
  }
  const levelsGained = levelForXp(slot.xp) - 1;
  const atkSpd = modifiers.computeStat('atkSpd', BASE_ATK_SPD, { min: 50 });
  return {
    primaryStats,
    maxHp: Math.round(modifiers.computeStat('maxHp', 100 + growth.maxHp * levelsGained, { min: 1, max: Number.MAX_SAFE_INTEGER })),
    maxMp: Math.round(modifiers.computeStat('maxMp', 50 + growth.maxMp * levelsGained, { min: 0, max: Number.MAX_SAFE_INTEGER })),
    pAtk: modifiers.computeStat('pAtk', 10 + growth.pAtk * levelsGained, { min: 1 }),
    mAtk: modifiers.computeStat('mAtk', 10 + growth.mAtk * levelsGained, { min: 0 }),
    pDef: modifiers.computeStat('pDef', 2 + growth.pDef * levelsGained, { min: 0 }),
    mDef: modifiers.computeStat('mDef', 2 + growth.mDef * levelsGained, { min: 0 }),
    atkSpd, castSpd: modifiers.computeStat('castSpd', 333, { min: 50 }),
    pCritRate: modifiers.computeStat('pCritRate', 0.04, { min: 0, max: 1 }),
    mCritRate: modifiers.computeStat('mCritRate', 0.04, { min: 0, max: 1 }),
    accuracy: modifiers.computeStat('accuracy', 0, { min: 0 }),
    evasion: modifiers.computeStat('evasion', 0, { min: 0 }),
    attackIntervalMs: attackInterval(atkSpd),
  };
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

/** 使用单个 HP 药水消耗品（Step 1 仅放行纯 healHp 药水，满血或无库存时返回 false 不扣物品）。 */
export function useConsumable(state: EngineState, item: Item, maxHp: number, modifiers: ModifierPipeline, emit: EmitEvent): boolean {
  const effect = item.consumableEffect;
  if (item.category !== 'consumable' || !effect?.healHp) return false;
  if (effect.restoreMp !== undefined || effect.cleanseDebuffs !== undefined || effect.applyStatusId !== undefined || effect.cooldownMs !== 0) return false;
  const heal = Math.min(maxHp - state.combat.playerHp, Math.round(modifiers.computeStat('healReceivedPct', effect.healHp, { min: 0 })));
  if (heal <= 0 || !Number.isSafeInteger(state.bankVersion + 1) || !removeItem(state, item.id, 1, emit)) return false;
  state.combat.playerHp += heal;
  emit({ type: 'COMBAT_HEAL', target: 'player', source: 'consumable', itemId: item.id, amount: heal });
  return true;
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

/** 执行单次战斗技能效果（物/魔伤害与直接/吸血治疗）；未实现的 Step 2 效果走 fail-closed 抛错。 */
function applySkill(
  skill: CombatSkill, level: CombatSkillLevel, side: CombatSide, state: EngineState, encounter: EncounterState,
  player: DerivedCombatStats, monster: Monster, modifiers: ModifierPipeline, rng: DeterministicRng, emit: EmitEvent,
): void {
  if (skill.customHandler !== undefined) throw new Error(`Unsupported combat handler: ${skill.customHandler}`);
  const effects = level.effects ?? [];
  const unsupported = effects.find(({ type }) => type === 'APPLY_STATUS' || type === 'CLEANSE' || type === 'RESTORE_MP');
  if (unsupported) throw new Error(`Unsupported skill effect: ${unsupported.type}`);
  const isPlayer = side === 'player';
  const attacker = isPlayer ? player : monster.stats;
  const defender = isPlayer ? monster.stats : player;
  let lastDamage = 0;
  for (const effect of effects) {
    switch (effect.type) {
      case 'DEAL_DAMAGE': {
        const hp = isPlayer ? encounter.monsterHp : state.combat.playerHp;
        if (hp <= 0) break;
        const defense = effect.damageType === 'physical' ? defender.pDef : defender.mDef;
        const rawDamage = (attacker[effect.scalingStat] * effect.ratio + effect.power) * (0.9 + rng.nextFloat() * 0.2);
        const adjusted = isPlayer ? rawDamage : modifiers.computeStat('damageTakenPct', rawDamage, { min: 0 });
        lastDamage = Math.min(hp, Math.max(1, Math.round(adjusted - defense * 0.5)));
        if (isPlayer) encounter.monsterHp -= lastDamage;
        else state.combat.playerHp -= lastDamage;
        emit({ type: 'COMBAT_ATTACK', attacker: side, skillId: skill.id, damageType: effect.damageType, damage: lastDamage, isCrit: false, isMiss: false, shotUsed: null });
        break;
      }
      case 'HEAL_SELF': {
        const hp = isPlayer ? state.combat.playerHp : encounter.monsterHp;
        const maxHp = isPlayer ? player.maxHp : monster.stats.maxHp;
        const base = effect.ratioOfDamage === undefined
          ? (effect.flat ?? 0) + attacker.mAtk * (effect.mAtkRatio ?? 0)
          : lastDamage * effect.ratioOfDamage;
        const heal = Math.min(maxHp - hp, Math.round(isPlayer ? modifiers.computeStat('healReceivedPct', base, { min: 0 }) : base));
        if (heal <= 0) break;
        if (isPlayer) state.combat.playerHp += heal;
        else encounter.monsterHp += heal;
        emit({ type: 'COMBAT_HEAL', target: side, source: 'skill', skillId: skill.id, amount: heal });
        break;
      }
      case 'APPLY_STATUS':
      case 'CLEANSE':
      case 'RESTORE_MP': throw new Error(`Unsupported skill effect: ${effect.type}`);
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
  if (awardClassXp(slot, slotIndex, monster.xpReward, emit) && autoLearnForSlot(slot, slotIndex, registry, emit)) {
    modifiers.markDirty();
  }
  state.monstersDefeated[monster.id] = nextKills;
  emit({ type: 'MONSTER_DEFEATED', monsterId: monster.id });
  return true;
}

/**
 * 推进单 Tick 战斗模拟：
 * 1. 先处理怪物冷却与刷新倒计时；
 * 2. 同 Tick 双方同时就绪时玩家先手，击杀怪物后怪物不会反击；
 * 3. 玩家受击归零则停战回满，存活且低于阈值时循环触发自动喝红药。
 */
export function tickCombat(
  state: EngineState, monster: Monster, registry: GameDataRegistry, modifiers: ModifierPipeline,
  rng: DeterministicRng, emit: EmitEvent,
): void {
  const encounter = state.combat.encounter!;
  tickCooldowns(encounter.monsterCooldowns);
  if (encounter.respawnRemainingMs > 0) {
    encounter.respawnRemainingMs -= TICK_MS;
    if (encounter.respawnRemainingMs === 0) state.combat.encounter = newEncounter(monster.stats.maxHp, monster.stats.maxMp);
    return;
  }

  const player = combatStats(state, registry, modifiers);
  encounter.playerActionMs += TICK_MS;
  encounter.monsterActionMs += TICK_MS;
  // 双方同 Tick 到达出手点时玩家先手；怪物阵亡后本 Tick 不再反击。
  if (encounter.playerActionMs >= player.attackIntervalMs) {
    encounter.playerActionMs -= player.attackIntervalMs;
    const { learnedSkills } = state.classSlots[state.activeClassSlotIndex]!;
    const cooldowns = state.combat.playerCooldowns;
    // 存档 JSON 键序不可依赖，始终按 skillId 字典序稳定筛选就绪主动技能（优先有冷却的技能）。
    const readySkills = Object.keys(learnedSkills).sort().flatMap((id) => {
      const skill = registry.combatSkills.get(id);
      const level = skill?.levels[(learnedSkills[id] ?? 0) - 1];
      return skill?.kind === 'active' && level && !cooldowns[id] ? [{ skill, level }] : [];
    });
    const selected = readySkills.find(({ level }) => level.cooldownMs > 0) ?? readySkills[0];
    if (selected) {
      const { skill, level } = selected;
      if (level.cooldownMs > 0) cooldowns[skill.id] = level.cooldownMs;
      applySkill(skill, level, 'player', state, encounter, player, monster, modifiers, rng, emit);
      if (encounter.monsterHp === 0) {
        if (!rewardKill(state, monster, registry, modifiers, rng, emit)) {
          state.combat.respawnCooldowns[monster.id] = MONSTER_RESPAWN_MS;
          state.combat.encounter = null;
          state.activeActivity = null;
          emit({ type: 'ACTION_STOPPED', reason: 'CAPACITY_LIMIT' });
          return;
        }
        state.combat.encounter = { ...newEncounter(0, 0), respawnRemainingMs: MONSTER_RESPAWN_MS };
        return;
      }
    }
  }

  const monsterInterval = attackInterval(monster.stats.atkSpd);
  if (encounter.monsterActionMs < monsterInterval) return;
  encounter.monsterActionMs -= monsterInterval;
  const ready = monster.skills.filter(({ skillId }) => !encounter.monsterCooldowns[skillId]);
  const selected = weightedPick(ready, rng);
  if (!selected) return;
  const skill = registry.combatSkills.get(selected.skillId)!;
  const level = skill.levels[selected.skillLevel - 1]!;
  if (level.cooldownMs > 0) encounter.monsterCooldowns[skill.id] = level.cooldownMs;
  applySkill(skill, level, 'monster', state, encounter, player, monster, modifiers, rng, emit);
  if (state.combat.playerHp === 0) {
    emit({ type: 'PLAYER_DEFEATED', monsterId: monster.id });
    state.combat.playerHp = player.maxHp;
    state.combat.playerMp = player.maxMp;
    state.combat.encounter = null;
    state.activeActivity = null;
    emit({ type: 'ACTION_STOPPED', reason: 'PLAYER_DEFEATED' });
    return;
  }
  const potionId = state.combat.autoHpPotionId;
  if (!potionId || getItemQty(state, potionId) === 0) return;
  const potion = registry.items.get(potionId)!;
  const threshold = Math.floor(player.maxHp * state.combat.autoHpThresholdPct);
  while (state.combat.playerHp <= threshold && useConsumable(state, potion, player.maxHp, modifiers, emit)) {
    // 每次喝药后重新校验库存与当前血量，避免溢出或负库存。
  }
}
