import { PrimaryStatSchema, type GameDataRegistry, type Monster, type PrimaryStats } from '@lineage/game-data';
import { BASE_ATTACK_INTERVAL_MS, BASE_ATK_SPD, BASE_CAST_SPD, type DerivedCombatStats, type EncounterState, type EngineState } from '../../contracts';
import { levelForXp } from '../../core/xp';
import { ModifierPipeline } from '../../modifiers/pipeline';
import { collectStatusModifiers } from '../status';

export type CombatStats = DerivedCombatStats & { primaryStats: PrimaryStats };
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
function resolveMonsterStats(monster: Monster, encounter: EncounterState, registry: GameDataRegistry) {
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

type MonsterStats = ReturnType<typeof resolveMonsterStats>;
const baseStats = new WeakMap<Monster, MonsterStats>();
const statusStats = new WeakMap<EncounterState, {
  stats: MonsterStats;
  sources: { statusId: string; stacks: number }[];
}>();

/** 单场遭遇的怪物和注册表固定，只有状态 ID 与层数影响属性。 */
export function effectiveMonsterStats(monster: Monster, encounter: EncounterState, registry: GameDataRegistry): MonsterStats {
  const statuses = encounter.monsterStatuses;
  if (statuses.length === 0) {
    const cached = baseStats.get(monster);
    if (cached) return cached;
    const stats = resolveMonsterStats(monster, encounter, registry);
    baseStats.set(monster, stats);
    return stats;
  }
  const cached = statusStats.get(encounter);
  if (cached && cached.sources.length === statuses.length && cached.sources.every((source, index) =>
    source.statusId === statuses[index]!.statusId && source.stacks === statuses[index]!.stacks)) {
    return cached.stats;
  }
  const stats = resolveMonsterStats(monster, encounter, registry);
  statusStats.set(encounter, { stats, sources: statuses.map(({ statusId, stacks }) => ({ statusId, stacks })) });
  return stats;
}
