import type { GameDataRegistry, Item } from '@lineage/game-data';
import type { DerivedCombatStats, EmitEvent, EngineState } from '../../contracts';
import type { ModifierPipeline } from '../../modifiers/pipeline';
import { getItemQty, removeItem } from '../bank';
import { syncCollectQuests } from '../quests';
import { applyStatus, canApplyStatus, cleanseDebuffs, hasCleanseableDebuff } from '../status';
import type { CombatStats } from './stats';

export function hasConsumableEffect(item: Item | undefined, effect: 'healHp' | 'restoreMp' | 'cleanseDebuffs'): boolean {
  return item?.category === 'consumable' && Boolean(item.consumableEffect?.[effect]);
}

export function healingAmount(raw: number, missingHp: number, modifiers?: ModifierPipeline): number {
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

export function runAutoSupply(state: EngineState, registry: GameDataRegistry, modifiers: ModifierPipeline, playerStats: () => CombatStats, emit: EmitEvent): void {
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

export function getMatchingShot(
  state: EngineState, category: 'soulshot' | 'spiritshot', registry: GameDataRegistry,
  id = category === 'soulshot' ? state.combat.autoSoulshotId : state.combat.autoSpiritshotId,
): Item | undefined {
  if (!id || !state.equipment.weapon) return undefined;
  const weapon = registry.items.get(state.equipment.weapon);
  const shot = registry.items.get(id);
  if (weapon && shot?.category === category && shot.grade === weapon.grade && shot.shotPower
    && getItemQty(state, id) >= shot.shotPower.consumePerAttack && Number.isSafeInteger(state.bankVersion + 1)) return shot;
}
