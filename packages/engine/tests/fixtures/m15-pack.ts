import { createGameDataRegistry, SkillIdSchema } from '@lineage/game-data';
import { GameEngine, type EngineState } from '@lineage/engine';

function ids<const K extends string>(kind: string, names: readonly K[]) {
  return Object.fromEntries(names.map((name) => [name, `m15:${kind}:${name}`])) as Record<K, string>;
}

export const item = ids('item', ['sword', 'greatsword', 'bow', 'light', 'robe', 'legs', 'chest', 'helm', 'shield', 'ore', 'bar', 'red', 'blue', 'clean', 'tonic', 'soul', 'spirit', 'wrong']);
export const skill = ids('cskill', ['strike', 'magic', 'might', 'toggle', 'mastery', 'restore', 'cleanse', 'venom', 'enemy', 'fatal', 'pierce', 'physical_cast', 'bonus', 'song', 'dance', 'shield_strike', 'antidote', 'rally']);
export const status = ids('status', ['might', 'focus', 'focus2', 'hot', 'burn', 'sleep', 'stun', 'silence', 'root', 'weak', 'strong', 'permanent', 'poison', 'bleed', 'rally', 'vampiric']);
export const job = ids('job', ['main', 'alt', 'third', 'fourth', 'fifth', 'forbidden', 'promoted']);
export const race = ids('race', ['main', 'alt']);
export const cert = ids('cert', ['first', 'second', 'third']);
export const monster = ids('monster', ['tank', 'mob', 'fatal', 'pierce']);
export const quest = ids('quest', ['work', 'bounty', 'locked', 'capacity', 'race', 'job']);
export const activity = { gather: 'm15:action:mine', craft: 'm15:recipe:smelt', shop: 'm15:shop:tools' };
const zone = 'm15:zone:field';
const drop = 'm15:drop:ore';
const setId = 'm15:set:heavy';
const primary = { str: 30, dex: 30, con: 30, int: 30, wit: 20, men: 30 };
const growth = { maxHp: 2, maxMp: 1, pAtk: 1, mAtk: 1, pDef: 0, mDef: 0 };
const flat = (stat: string, value: number) => ({ stat, op: 'flat', value });
const damage = (damageType: 'magic' | 'physical', power = 0, ignoreShield = false) => ({ type: 'DEAL_DAMAGE', damageType, scalingStat: damageType === 'magic' ? 'mAtk' : 'pAtk', power, canCrit: true, ignoreShield });
const apply = (statusId: string, durationMs: number, target = 'self', chance = 1) => ({ type: 'APPLY_STATUS', statusId, durationMs, target, chance });
const cast = (id: string, effects: unknown[], options = {}, kind = 'active', requiredWeaponTypes?: string[]) => ({ id, kind, requiredWeaponTypes, levels: [{ level: 1, effects, ...options }] });
const learn = (skillId: string, skillLevel = 1, requiredLevel = 1, spCost = 0, goldCost = 0, autoLearn = true) => ({ skillId, skillLevel, requiredLevel, spCost, goldCost, autoLearn });
const equipment = (id: string, equipSlot: string, armorType: string) => ({ id, category: 'armor', grade: 'NG', sellPrice: 1, equipSlot, armorType });
const potion = (id: string, consumableEffect: object) => ({ id, category: 'consumable', sellPrice: 1, consumableEffect });
const shot = (id: string, category: string, grade: string, damageMult: number, castSpdAddPct = 0) => ({ id, category, grade, sellPrice: 1, shotPower: { damageMult, castSpdAddPct, consumePerAttack: 2 } });
const effect = (id: string, category: string, fields = {}) => ({ id, stackGroup: id, stackOrder: 1, category, ...fields });
const starter = (id: string, raceId: string, fields = {}) => ({ id, raceId, tier: 0, parentJobId: null, archetype: 'fighter', basePrimaryStats: primary, baseStatGrowthPerLevel: growth, unlockConditions: [], passiveModifiers: [], learnableSkills: [], ...fields });
const foe = (id: string, skillId: string, maxHp: number, pAtk: number) => ({ id, zoneId: zone, combatLevel: 1, primaryStats: primary,
  stats: { maxHp, maxMp: 20, pAtk, mAtk: 5, pDef: 0, mDef: 0, atkSpd: 300, castSpd: 333, pCritRate: 0 },
  skills: [{ skillId, weight: 1 }], dropTableId: drop, xpReward: 4, spReward: 1, goldRange: [1, 1] });

export function m15Pack() {
  const items = [
    { id: item.sword, category: 'weapon', grade: 'NG', weaponType: 'sword', equipSlot: 'weapon', sellPrice: 1 },
    { id: item.greatsword, category: 'weapon', grade: 'NG', weaponType: 'two_hand_sword', equipSlot: 'weapon', occupiesSlots: ['weapon', 'shield'], sellPrice: 1 },
    { id: item.bow, category: 'weapon', grade: 'NG', weaponType: 'bow', equipSlot: 'weapon', occupiesSlots: ['weapon', 'shield'], sellPrice: 1 },
    equipment(item.light, 'chest', 'light'), equipment(item.robe, 'chest', 'robe'), equipment(item.legs, 'legs', 'light'),
    { ...equipment(item.chest, 'chest', 'heavy'), armorSetId: setId }, equipment(item.helm, 'helmet', 'heavy'),
    { ...equipment(item.shield, 'shield', 'shield'), modifiers: [flat('pDef', 8)] },
    { id: item.ore, category: 'material', sellPrice: 1 }, { id: item.bar, category: 'material', sellPrice: 1 },
    potion(item.red, { healHp: 20, cooldownMs: 500 }), potion(item.blue, { restoreMp: 20, cooldownMs: 500 }),
    potion(item.clean, { cleanseDebuffs: 2, cooldownMs: 500 }), potion(item.tonic, { healHp: 5, restoreMp: 10, cleanseDebuffs: 1, applyStatusId: status.hot, statusDurationMs: 1000, cooldownMs: 900 }),
    shot(item.soul, 'soulshot', 'NG', 2), shot(item.spirit, 'spiritshot', 'NG', 2, 0.5), shot(item.wrong, 'soulshot', 'D', 2),
  ];
  const combatSkills = [
    cast(skill.strike, [damage('physical')]), cast(skill.magic, [damage('magic', 16)], { castTimeMs: 900, mpCost: 10, hpCost: 2, cooldownMs: 1500 }, 'active', ['sword']),
    cast(skill.physical_cast, [damage('physical', 4)], { castTimeMs: 900, hpCost: 1 }),
    cast(skill.might, [apply(status.might, 10_000)], { castTimeMs: 600, mpCost: 3 }, 'buff'),
    cast(skill.song, [apply(status.permanent, 8000)], { castTimeMs: 600 }, 'song'), cast(skill.dance, [apply(status.permanent, 8000)], { castTimeMs: 600 }, 'dance'),
    { id: skill.toggle, kind: 'toggle', levels: [status.focus, status.focus2].map((toggleStatusId, i) => ({ level: i + 1, toggleStatusId })) },
    { id: skill.mastery, kind: 'passive', levels: [4, 9].map((value, i) => ({ level: i + 1, passiveModifiers: [flat('pAtk', value)] })) },
    { id: skill.bonus, kind: 'passive', levels: [{ level: 1, passiveModifiers: [flat('maxHp', 20)] }] },
    cast(skill.restore, [{ type: 'RESTORE_MP', flat: 11 }]), cast(skill.cleanse, [{ type: 'CLEANSE', maxCount: 1 }]),
    cast(skill.venom, [apply(status.burn, 600, 'enemy')], { castTimeMs: 100, cooldownMs: 1000 }),
    cast(skill.enemy, [damage('physical'), apply(status.burn, 300, 'enemy', 0.5)]),
    cast(skill.fatal, [damage('magic', 100_000)]), cast(skill.pierce, [damage('physical', 20, true)]),
    { ...cast(skill.shield_strike, [damage('physical', 10)]), requiresShield: true },
    cast(skill.antidote, [{ type: 'CLEANSE', maxCount: 2, stackGroups: ['poison'] }], { castTimeMs: 100 }),
    cast(skill.rally, [apply(status.rally, 10_000), { type: 'HEAL_SELF', maxHpPct: 0.25 }], { castTimeMs: 100 }, 'buff'),
  ];
  const statuses = [
    effect(status.might, 'buff', { modifiers: [flat('pAtk', 6)] }),
    effect(status.focus, 'toggle', { stackGroup: 'focus', tickIntervalMs: 1000, mpDrainPerTick: 3, modifiers: [flat('mAtk', 4)] }),
    effect(status.focus2, 'toggle', { stackGroup: 'focus', stackOrder: 2, tickIntervalMs: 1000, mpDrainPerTick: 4, modifiers: [flat('mAtk', 8)] }),
    effect(status.hot, 'buff', { tickIntervalMs: 200, hotHpPerTick: 2, hotMpPerTick: 3 }),
    effect(status.burn, 'debuff', { resistStat: 'men', tickIntervalMs: 100, dotDamagePerTick: 6, dotDamageType: 'magic' }),
    effect(status.sleep, 'debuff', { control: 'sleep', breakOnDamage: true, resistStat: 'men' }),
    effect(status.stun, 'debuff', { control: 'stun', resistStat: 'con' }),
    effect(status.silence, 'debuff', { control: 'silence' }), effect(status.root, 'debuff', { control: 'root' }),
    effect(status.weak, 'buff', { stackGroup: 'overlap', maxStacks: 2, modifiers: [flat('con', 3)] }),
    effect(status.strong, 'buff', { stackGroup: 'overlap', stackOrder: 2, modifiers: [flat('con', 9)] }),
    effect(status.permanent, 'buff', { persistOnDeath: true, modifiers: [flat('maxHp', 10)] }),
    effect(status.poison, 'debuff', { stackGroup: 'poison' }),
    effect(status.bleed, 'debuff', { stackGroup: 'bleed' }),
    effect(status.rally, 'buff', { modifiers: [flat('maxHp', 40), { stat: 'healReceivedPct', op: 'addPct', value: 0.5 }] }),
    effect(status.vampiric, 'buff', { modifiers: [flat('lifeStealPct', 0.5), { stat: 'healReceivedPct', op: 'addPct', value: 0.5 }] }),
  ];
  const mainSkills = [skill.strike, skill.magic, skill.might, skill.toggle, skill.restore, skill.cleanse, skill.venom, skill.physical_cast, skill.song, skill.dance].map((id) => learn(id));
  const contractSkills = [skill.shield_strike, skill.antidote, skill.rally].map((id) => learn(id, 1, 1, 0, 0, false));
  const jobs = [
    starter(job.main, race.main, { learnableSkills: [...mainSkills, ...contractSkills, learn(skill.mastery, 1, 1, 4, 3, false), learn(skill.mastery, 2, 2, 7, 5, false), learn(skill.toggle, 2, 1, 1, 0, false), learn(skill.bonus, 1, 2)] }),
    starter(job.alt, race.alt, { basePrimaryStats: { ...primary, con: 10, men: 10 }, baseStatGrowthPerLevel: { ...growth, maxHp: 0, maxMp: 0 }, learnableSkills: [learn(skill.strike), learn(skill.toggle)] }),
    starter(job.third, race.alt), starter(job.fourth, race.alt), starter(job.fifth, race.alt), starter(job.forbidden, race.alt, { canBeSubclass: false }),
    { ...starter(job.promoted, race.main), tier: 1, parentJobId: job.main, basePrimaryStats: undefined },
  ];
  const races = [
    { id: race.main, starterJobIds: [job.main], racialModifiers: [flat('str', 5), flat('dex', 4), flat('con', 4), flat('int', 2), flat('wit', 4), flat('men', 4),
      { ...flat('str', 10), condition: { type: 'WEAPON_TYPE', weaponTypes: ['sword'] } },
      ...[['heavy', 4], ['light', 8], ['robe', 12]].map(([armorType, value]) => ({ ...flat('maxMp', Number(value)), condition: { type: 'ARMOR_TYPE', armorType } })),
      { ...flat('rootResist', 0.2), condition: { type: 'SHIELD_EQUIPPED' } }] },
    { id: race.alt, starterJobIds: [job.alt, job.third, job.fourth, job.fifth, job.forbidden], racialModifiers: [] },
  ];
  const armorSets = [{ id: setId, grade: 'NG', requiredItemIds: [item.chest, item.helm], optionalShieldId: item.shield, setModifiers: [flat('con', 6)], shieldModifiers: [flat('pDef', 5)] }];
  const subclassCertifications = [
    { id: cert.first, allowedSubclassLevels: [65], maxLevel: 1, modifiersPerLevel: [flat('maxHp', 5)] },
    { id: cert.second, allowedSubclassLevels: [65, 70], maxLevel: 2, modifiersPerLevel: [flat('maxHp', 10)] },
    { id: cert.third, allowedSubclassLevels: [75], maxLevel: 2, modifiersPerLevel: [flat('maxHp', 15)] },
  ];
  const monsters = [foe(monster.tank, skill.enemy, 10_000, 4), foe(monster.mob, skill.enemy, 20, 3), foe(monster.fatal, skill.fatal, 10_000, 27), foe(monster.pierce, skill.pierce, 10_000, 4)];
  const gatheringActions = [{ id: activity.gather, skillId: 'core:skill:mining', requiredLevel: 1, baseIntervalMs: 400, xpReward: 20, outputItemId: item.ore, outputQty: 2 }];
  const craftingRecipes = [{ id: activity.craft, skillId: 'core:skill:smithing', requiredLevel: 1, baseIntervalMs: 400, xpReward: 20, goldCost: 3,
    inputs: [{ itemId: item.ore, qty: 1 }], outputItemId: item.bar, outputQty: 2 }];
  const collect = (itemId: string, qty: number, consumeOnTurnIn = true) => ({ id: itemId.replace(':item:', ':objective:collect_'), type: 'COLLECT_ITEM', itemId, qty, consumeOnTurnIn });
  const kill = (qty: number) => ({ id: 'm15:objective:kill', type: 'KILL_MONSTER', monsterId: monster.mob, qty });
  const quests = [
    { id: quest.work, category: 'milestone', objectives: [{ id: 'm15:objective:gather', type: 'GATHER_ACTION', actionId: activity.gather, qty: 1 }, { id: 'm15:objective:craft', type: 'CRAFT_ITEM', itemId: item.bar, qty: 2 }, collect(item.bar, 2), collect(item.sword, 1, false)], rewards: { xp: 332, gold: 4, sp: 9, items: [{ itemId: item.ore, qty: 2 }] } },
    { id: quest.bounty, category: 'bounty', repeatable: true, objectives: [kill(1), collect(item.ore, 1, false)], rewards: { gold: 1 } },
    { id: quest.locked, category: 'milestone', minLevel: 2, prerequisiteQuestIds: [quest.work], objectives: [kill(1)], rewards: {} },
    { id: quest.capacity, category: 'milestone', objectives: [collect(item.bar, 1)], rewards: { xp: 1, gold: 1, sp: 1, items: [{ itemId: item.ore, qty: 2 }] } },
    { id: quest.race, category: 'milestone', allowedRaceIds: [race.alt], objectives: [kill(1)], rewards: {} },
    { id: quest.job, category: 'milestone', allowedJobIds: [job.promoted], objectives: [kill(1)], rewards: {} },
  ];
  const shops = [{ id: activity.shop, category: 'general', zoneId: zone, listings: [
    { itemId: item.ore, buyPrice: 3, bundleQty: 2 }, { itemId: item.bar, buyPrice: 2, unlockConditions: [{ type: 'QUEST_COMPLETED', questId: quest.work }] },
  ] }];
  const zones = [{ id: zone, recommendedLevel: 1 }];
  const text = { name: '测试', desc: '测试 Step 2。' };
  return { manifest: { namespace: 'm15', version: '0.2.0' }, items, zones, gatheringActions, craftingRecipes, combatSkills, monsters,
    dropTables: [{ id: drop, rolls: 1, entries: [{ itemId: item.ore, weight: 1, minQty: 1, maxQty: 1 }] }], jobs, races, armorSets, statuses, subclassCertifications, quests, shops,
    locales: { entities: Object.fromEntries([...items, ...zones, ...gatheringActions, ...craftingRecipes, ...combatSkills, ...monsters, ...jobs, ...races, ...armorSets, ...statuses, ...subclassCertifications, ...quests, ...shops].map(({ id }) => [id, text])),
      skills: Object.fromEntries(SkillIdSchema.options.map((id) => [id, text])) } };
}

export const m15 = createGameDataRegistry(m15Pack()).registry;
export function scenario(setup: (state: EngineState) => void = () => {}, seed = 1) {
  const state = new GameEngine(m15, { seed }).exportState();
  setup(state);
  return GameEngine.fromState(state, m15);
}

export function instance(statusId: string, sourceSkillId = skill.enemy, remainingMs = 10_000) {
  return { statusId, sourceSkillId, remainingMs, stacks: 1, tickAccumulatorMs: 0 };
}

export const metadata = { revision: 3, updatedAt: 100, characterName: '测试', gameVersion: '0.2.0' };
