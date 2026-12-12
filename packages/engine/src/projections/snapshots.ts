import { SkillIdSchema, type GameDataRegistry } from '@lineage/game-data';
import type { CharacterSnapshot, EngineState, InventorySnapshot, QuestSnapshot, UiSnapshot } from '../contracts';
import { levelForXp } from '../core/xp';
import type { ModifierPipeline } from '../modifiers/pipeline';
import { activeClass } from '../systems/classes';
import { effectiveMonsterStats, type CombatStats } from '../systems/combat/stats';
import { getMatchingShot, hasConsumableEffect } from '../systems/combat/supplies';
import { getPlayerActionIntervalMs } from '../systems/combat/targeting';
import { craftingInterval } from '../systems/crafting';
import { gatheringInterval } from '../systems/gathering';

const statViews = new WeakMap<CombatStats, Pick<UiSnapshot, 'primaryStats' | 'derivedStats'>>();

function projectStats(stats: CombatStats) {
  const previous = statViews.get(stats);
  if (previous) return previous;
  const { primaryStats, ...derivedStats } = stats;
  const view = { primaryStats: Object.freeze({ ...primaryStats }), derivedStats: Object.freeze(derivedStats) };
  statViews.set(stats, view);
  return view;
}

/** 生成供 UI 渲染的只读状态快照。 */
export function projectUi(
  state: EngineState, registry: GameDataRegistry, modifiers: ModifierPipeline, stats: CombatStats,
  previousSkills?: UiSnapshot['skills'],
): UiSnapshot {
  const { primaryStats, derivedStats } = projectStats(stats);
  const slot = activeClass(state);
  const activity = state.activeActivity;
  const encounter = state.combat.encounter;
  const monsterId = activity?.kind === 'combat' ? activity.monsterId : null;
  const monsterStats = monsterId !== null && encounter
    ? effectiveMonsterStats(registry.monsters.get(monsterId)!, encounter, registry).stats : undefined;
  const skills = previousSkills && SkillIdSchema.options.every(id => previousSkills[id].xp === state.skills[id])
    ? previousSkills
    : Object.freeze(Object.fromEntries(SkillIdSchema.options.map(id => [
      id, Object.freeze({ level: levelForXp(state.skills[id]), xp: state.skills[id] }),
    ]))) as UiSnapshot['skills'];
  let actionProgress: UiSnapshot['actionProgress'] = null;
  if (activity?.kind === 'gathering') {
    actionProgress = { progressMs: activity.progressMs, intervalMs: gatheringInterval(registry.gatheringActions.get(activity.actionId)!, modifiers) };
  } else if (activity?.kind === 'crafting') {
    actionProgress = { progressMs: activity.progressMs, intervalMs: craftingInterval(registry.craftingRecipes.get(activity.recipeId)!, modifiers) };
  }
  return {
    tick: state.tick, raceId: state.raceId, gold: state.gold, bankVersion: state.bankVersion,
    activeClassSlotIndex: state.activeClassSlotIndex, activeJobId: slot.jobId,
    characterLevel: levelForXp(slot.xp), classXp: slot.xp, sp: slot.sp, primaryStats, derivedStats,
    skills, actionProgress, activeActivity: activity ? { ...activity } : null,
    activeQuestCount: Object.keys(state.quests.active).length,
    combat: {
      playerHp: state.combat.playerHp, playerMaxHp: derivedStats.maxHp,
      playerMp: state.combat.playerMp, playerMaxMp: derivedStats.maxMp,
      playerStatuses: state.combat.playerStatuses.map((status) => ({ ...status })),
      monsterId, monsterHp: encounter?.monsterHp ?? 0, monsterMaxHp: monsterStats?.maxHp ?? 0,
      monsterMp: encounter?.monsterMp ?? 0, monsterMaxMp: monsterStats?.maxMp ?? 0,
      monsterStatuses: encounter?.monsterStatuses.map((status) => ({ ...status })) ?? [],
      respawnRemainingMs: encounter?.respawnRemainingMs ?? 0,
      playerActionMs: encounter?.playerActionMs ?? 0,
      monsterActionMs: encounter?.monsterActionMs ?? 0, monsterActionIntervalMs: monsterStats?.attackIntervalMs ?? 0,
      playerActionIntervalMs: encounter ? getPlayerActionIntervalMs(state, registry, derivedStats, modifiers) : derivedStats.attackIntervalMs,
    },
  };
}

/** 生成浅冻结的背包与装备栏只读快照（UI 按 bankVersion 变化按需拉取）。 */
export function projectInventory(state: EngineState, registry: GameDataRegistry): InventorySnapshot {
  const ids = Object.keys(state.bank);
  return Object.freeze({
    bankVersion: state.bankVersion,
    bank: Object.freeze({ ...state.bank }),
    usableSoulshotIds: Object.freeze(ids.filter(id => getMatchingShot(state, 'soulshot', registry, id))),
    hpPotionIds: Object.freeze(ids.filter(id => hasConsumableEffect(registry.items.get(id), 'healHp'))),
    equipment: Object.freeze({ ...state.equipment }),
  });
}

/** 按需读取职业槽位与战斗配置，不增加高频 UI 快照的拷贝开销。 */
export function projectCharacter(state: EngineState): CharacterSnapshot {
  const { raceId, activeClassSlotIndex, classSlots, combat } = state;
  const { autoHpPotionId, autoHpThresholdPct, autoMpPotionId, autoMpThresholdPct,
    autoCleansePotionId, autoSoulshotId, autoSpiritshotId } = combat;
  return Object.freeze({
    raceId, activeClassSlotIndex,
    classSlots: Object.freeze(classSlots.map((slot) => Object.freeze({
      jobId: slot.jobId, jobHistory: Object.freeze([...slot.jobHistory]),
      xp: slot.xp, level: levelForXp(slot.xp), sp: slot.sp,
      learnedSkills: Object.freeze({ ...slot.learnedSkills }),
      skillBar: Object.freeze([...slot.skillBar]),
      disabledSkills: Object.freeze([...slot.disabledSkills]),
      activeToggles: Object.freeze([...slot.activeToggles]),
      claimedCertifications: Object.freeze({ ...slot.claimedCertifications }),
    }))),
    combatPreferences: Object.freeze({
      autoHpPotionId, autoHpThresholdPct, autoMpPotionId, autoMpThresholdPct,
      autoCleansePotionId, autoSoulshotId, autoSpiritshotId,
    }),
  });
}

/** 生成深度冻结的任务进度只读快照，供 UI 在读档或离线快进后渲染任务板。 */
export function projectQuests(state: EngineState, registry: GameDataRegistry): QuestSnapshot {
  const active = Object.fromEntries(
    Object.entries(state.quests.active).map(([id, entry]) => [
      id,
      Object.freeze({ questId: entry.questId, progress: Object.freeze(registry.quests.get(id)!.objectives.map((obj) => entry.progress[obj.id]!)) }),
    ]),
  );
  return Object.freeze({
    active: Object.freeze(active),
    completed: Object.freeze({ ...state.quests.completed }),
  });
}
