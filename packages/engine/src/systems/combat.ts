import type { CombatSkill, GameDataRegistry, Item, Monster } from '@lineage/game-data';
import { MONSTER_RESPAWN_MS, TICK_MS, type CombatSide, type EmitEvent, type EncounterState, type EngineState } from '../contracts';
import type { DeterministicRng } from '../core/prng';
import { awardJobXp, awardSkillXp, levelForXp } from '../core/xp';
import type { ModifierPipeline } from '../modifiers/pipeline';
import { addItem, canAddItems, getItemQty, removeItem } from './bank';

export function combatStats(state: EngineState, registry: GameDataRegistry, modifiers: ModifierPipeline) {
  const growth = registry.jobs.get(state.activeJobId)!.baseStatGrowthPerLevel;
  const levelsGained = levelForXp(state.jobs[state.activeJobId] ?? 0) - 1;
  return {
    maxHp: Math.round(modifiers.computeStat('maxHp', 100 + growth.maxHp * levelsGained, { min: 1, max: Number.MAX_SAFE_INTEGER })),
    attackPower: modifiers.computeStat('attackPower', 10 + growth.attackPower * levelsGained, { min: 1 }),
    defense: modifiers.computeStat('defense', 2 + growth.defense * levelsGained, { min: 0 }),
    attackIntervalMs: Math.round(modifiers.computeStat('attackIntervalMs', 2400, { min: 400, max: Number.MAX_SAFE_INTEGER })),
  };
}

type PlayerStats = ReturnType<typeof combatStats>;

export function newEncounter(monsterHp: number): EncounterState {
  return { monsterHp, respawnRemainingMs: 0, playerAttackMs: 0, monsterAttackMs: 0, monsterCooldowns: {} };
}

export function tickCooldowns(cooldowns: Record<string, number>): void {
  for (const id in cooldowns) {
    const remaining = (cooldowns[id] ?? 0) - TICK_MS;
    if (remaining > 0) cooldowns[id] = remaining;
    else delete cooldowns[id];
  }
}

export function eatFood(state: EngineState, item: Item, maxHp: number, modifiers: ModifierPipeline, emit: EmitEvent): boolean {
  if (item.category !== 'food' || !item.healAmount) return false;
  const heal = Math.min(maxHp - state.combat.playerHp, Math.round(modifiers.computeStat('healReceivedPct', item.healAmount, { min: 0 })));
  if (heal <= 0 || !removeItem(state, item.id, 1, emit)) return false;
  state.combat.playerHp += heal;
  emit({ type: 'COMBAT_HEAL', target: 'player', source: 'food', itemId: item.id, amount: heal });
  return true;
}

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

function applySkill(
  skill: CombatSkill, side: CombatSide, state: EngineState, encounter: EncounterState,
  player: PlayerStats, monster: Monster, modifiers: ModifierPipeline, rng: DeterministicRng, emit: EmitEvent,
): void {
  if (skill.customHandler !== undefined) throw new Error(`Unsupported combat handler: ${skill.customHandler}`);
  const unsupported = skill.effects.find((effect) => effect.type === 'APPLY_STATUS');
  if (unsupported) throw new Error(`Unsupported status effect: ${unsupported.statusId}`);
  const isPlayer = side === 'player';
  const attackPower = isPlayer ? player.attackPower : monster.stats.attackPower;
  const defense = isPlayer ? monster.stats.defense : player.defense;
  let lastDamage = 0;
  for (const effect of skill.effects) {
    switch (effect.type) {
      case 'DEAL_DAMAGE': {
        const hp = isPlayer ? encounter.monsterHp : state.combat.playerHp;
        if (hp <= 0) break;
        const rawDamage = attackPower * effect.ratio * (0.9 + rng.nextFloat() * 0.2);
        const adjusted = isPlayer ? rawDamage : modifiers.computeStat('damageTakenPct', rawDamage, { min: 0 });
        lastDamage = Math.min(hp, Math.max(1, Math.round(adjusted - defense * 0.5)));
        if (isPlayer) encounter.monsterHp -= lastDamage;
        else state.combat.playerHp -= lastDamage;
        emit({ type: 'COMBAT_ATTACK', attacker: side, skillId: skill.id, damageType: effect.damageType, damage: lastDamage });
        break;
      }
      case 'HEAL_SELF': {
        const hp = isPlayer ? state.combat.playerHp : encounter.monsterHp;
        const maxHp = isPlayer ? player.maxHp : monster.stats.maxHp;
        const base = effect.flat ?? lastDamage * (effect.ratioOfDamage ?? 0);
        const heal = Math.min(maxHp - hp, Math.round(isPlayer ? modifiers.computeStat('healReceivedPct', base, { min: 0 }) : base));
        if (heal <= 0) break;
        if (isPlayer) state.combat.playerHp += heal;
        else encounter.monsterHp += heal;
        emit({ type: 'COMBAT_HEAL', target: side, source: 'skill', skillId: skill.id, amount: heal });
        break;
      }
      case 'APPLY_STATUS': throw new Error(`Unsupported status effect: ${effect.statusId}`);
    }
  }
}

function rewardKill(state: EngineState, monster: Monster, registry: GameDataRegistry, rng: DeterministicRng, emit: EmitEvent): boolean {
  const table = registry.dropTables.get(monster.dropTableId)!;
  const drops: Array<{ itemId: string; qty: number }> = [];
  for (let i = 0; i < table.rolls; i++) {
    const drop = weightedPick(table.entries, rng);
    if (drop?.itemId) drops.push({ itemId: drop.itemId, qty: rng.nextInt(drop.minQty, drop.maxQty) });
  }
  const gold = rng.nextInt(...monster.goldRange);
  const nextKills = (state.monstersDefeated[monster.id] ?? 0) + 1;
  if (
    !Number.isSafeInteger(state.gold + gold)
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
  awardSkillXp(state, 'core:skill:combat', monster.xpReward, emit);
  awardJobXp(state, state.activeJobId, monster.xpReward, emit);
  state.monstersDefeated[monster.id] = nextKills;
  emit({ type: 'MONSTER_DEFEATED', monsterId: monster.id });
  return true;
}

export function tickCombat(
  state: EngineState, monster: Monster, registry: GameDataRegistry, modifiers: ModifierPipeline,
  rng: DeterministicRng, emit: EmitEvent,
): void {
  const encounter = state.combat.encounter!;
  tickCooldowns(encounter.monsterCooldowns);
  if (encounter.respawnRemainingMs > 0) {
    encounter.respawnRemainingMs -= TICK_MS;
    if (encounter.respawnRemainingMs === 0) state.combat.encounter = newEncounter(monster.stats.maxHp);
    return;
  }

  const player = combatStats(state, registry, modifiers);
  encounter.playerAttackMs += TICK_MS;
  encounter.monsterAttackMs += TICK_MS;
  // When both attacks are due, the player acts first. A defeated monster cannot retaliate.
  if (encounter.playerAttackMs >= player.attackIntervalMs) {
    encounter.playerAttackMs -= player.attackIntervalMs;
    const job = registry.jobs.get(state.activeJobId)!;
    const cooldowns = state.combat.playerCooldowns;
    const readySkills = job.unlockedSkillIds
      .filter((id) => !cooldowns[id])
      .map((id) => registry.combatSkills.get(id)!);
    const skill = readySkills.find((entry) => entry.cooldownMs > 0) ?? readySkills[0];
    if (skill) {
      if (skill.cooldownMs > 0) cooldowns[skill.id] = skill.cooldownMs;
      applySkill(skill, 'player', state, encounter, player, monster, modifiers, rng, emit);
      if (encounter.monsterHp === 0) {
        if (!rewardKill(state, monster, registry, rng, emit)) {
          state.combat.respawnCooldowns[monster.id] = MONSTER_RESPAWN_MS;
          state.combat.encounter = null;
          state.activeActivity = null;
          emit({ type: 'ACTION_STOPPED', reason: 'CAPACITY_LIMIT' });
          return;
        }
        state.combat.encounter = { ...newEncounter(0), respawnRemainingMs: MONSTER_RESPAWN_MS };
        return;
      }
    }
  }

  if (encounter.monsterAttackMs < monster.stats.attackIntervalMs) return;
  encounter.monsterAttackMs -= monster.stats.attackIntervalMs;
  const ready = monster.skills.filter(({ skillId }) => !encounter.monsterCooldowns[skillId]);
  const selected = weightedPick(ready, rng);
  if (!selected) return;
  const skill = registry.combatSkills.get(selected.skillId)!;
  if (skill.cooldownMs > 0) encounter.monsterCooldowns[skill.id] = skill.cooldownMs;
  applySkill(skill, 'monster', state, encounter, player, monster, modifiers, rng, emit);
  if (state.combat.playerHp === 0) {
    emit({ type: 'PLAYER_DEFEATED', monsterId: monster.id });
    state.combat.playerHp = player.maxHp;
    state.combat.encounter = null;
    state.activeActivity = null;
    emit({ type: 'ACTION_STOPPED', reason: 'PLAYER_DEFEATED' });
    return;
  }
  const foodId = state.combat.autoEatFoodId;
  if (!foodId || getItemQty(state, foodId) === 0) return;
  const food = registry.items.get(foodId)!;
  const threshold = Math.floor(player.maxHp * state.combat.autoEatThresholdPct);
  while (state.combat.playerHp <= threshold && eatFood(state, food, player.maxHp, modifiers, emit)) {
    // Recheck inventory and HP after each portion.
  }
}
