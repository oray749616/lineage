import { createGameDataRegistry } from '@lineage/game-data';

export function createTestGameData() {
  const raceId = 'test:race:human';
  const primaryStats = { str: 40, dex: 30, con: 43, int: 21, wit: 20, men: 20 };
  const baseStatGrowthPerLevel = { maxHp: 2, maxMp: 1, pAtk: 0.5, mAtk: 0.5, pDef: 0.25, mDef: 0.25 };
  const growth = { ...baseStatGrowthPerLevel, maxHp: 4, pAtk: 1, pDef: 0.5 };
  const attack = { type: 'DEAL_DAMAGE', damageType: 'physical', scalingStat: 'pAtk' };
  const learn = (skillId: string) => ({ skillId, skillLevel: 1, spCost: 0, requiredLevel: 1, autoLearn: true });
  const novice = 'test:job:novice';
  const warrior = 'test:job:warrior';
  const support = { raceId, archetype: 'fighter', passiveModifiers: [], learnableSkills: [], baseStatGrowthPerLevel };
  const items = [
    { id: 'test:item:normal_log', category: 'material', sellPrice: 1 },
    { id: 'test:item:oak_log', category: 'material', sellPrice: 3 },
    { id: 'test:item:copper_ore', category: 'material', sellPrice: 2 },
    { id: 'test:item:bronze_bar', category: 'material', sellPrice: 7 },
    { id: 'test:item:herb', category: 'material', sellPrice: 1 },
    { id: 'test:item:bronze_sword', category: 'weapon', sellPrice: 20, equipSlot: 'weapon', grade: 'NG', weaponType: 'sword',
      modifiers: [{ stat: 'pAtk', op: 'flat', value: 8 }, { stat: 'atkSpd', op: 'flat', value: 27 }] },
    { id: 'test:item:bronze_axe', category: 'weapon', sellPrice: 15, equipSlot: 'weapon', grade: 'NG', weaponType: 'blunt',
      modifiers: [{ stat: 'pAtk', op: 'flat', value: 3 }, { stat: 'miningIntervalMs', op: 'addPct', value: -0.1 },
        { stat: 'herbalismIntervalMs', op: 'addPct', value: -0.2 }, { stat: 'alchemyIntervalMs', op: 'addPct', value: -0.25 }] },
    { id: 'test:item:hp_potion', category: 'consumable', sellPrice: 4, consumableEffect: { healHp: 25 } },
    { id: 'test:item:hp_helm', category: 'armor', sellPrice: 10, equipSlot: 'helmet', grade: 'NG', armorType: 'heavy',
      modifiers: [{ stat: 'maxHp', op: 'mult', value: 1.02 }] },
    { id: 'test:item:hp_chest', category: 'armor', sellPrice: 10, equipSlot: 'chest', grade: 'NG', armorType: 'heavy',
      modifiers: [{ stat: 'maxHp', op: 'mult', value: 1.25 }] },
    { id: 'test:item:hp_shield', category: 'armor', sellPrice: 10, equipSlot: 'shield', grade: 'NG', armorType: 'shield',
      modifiers: [{ stat: 'maxHp', op: 'mult', value: 1.4 }] },
    { id: 'test:item:ring', category: 'jewelry', sellPrice: 10, equipSlot: 'ring', grade: 'NG', armorType: 'jewelry',
      modifiers: [{ stat: 'mDef', op: 'flat', value: 1 }] },
    { id: 'test:item:greatsword', category: 'weapon', sellPrice: 50, equipSlot: 'weapon', grade: 'NG', weaponType: 'two_hand_sword',
      occupiesSlots: ['weapon', 'shield'], modifiers: [{ stat: 'pAtk', op: 'flat', value: 12 }] },
    { id: 'test:item:s_sword', category: 'weapon', sellPrice: 500, equipSlot: 'weapon', grade: 'S', weaponType: 'sword',
      modifiers: [{ stat: 'pAtk', op: 'flat', value: 50 }] },
  ];
  const zones = [{ id: 'test:zone:emerald_forest', recommendedLevel: 1 }];
  const gatheringActions = [
    { id: 'test:action:chop_normal_tree', skillId: 'core:skill:mining', requiredLevel: 1, baseIntervalMs: 3000, xpReward: 40, outputItemId: 'test:item:normal_log', outputQty: 1 },
    { id: 'test:action:chop_oak_tree', skillId: 'core:skill:mining', requiredLevel: 5, baseIntervalMs: 4500, xpReward: 100, outputItemId: 'test:item:oak_log', outputQty: 1 },
    { id: 'test:action:herbs', skillId: 'core:skill:herbalism', requiredLevel: 1, baseIntervalMs: 1000, xpReward: 20, outputItemId: 'test:item:herb', outputQty: 1 },
  ];
  const craftingRecipes = [
    { id: 'test:recipe:smelt_bronze_bar', skillId: 'core:skill:smithing', requiredLevel: 1, baseIntervalMs: 2000, xpReward: 60,
      inputs: [{ itemId: 'test:item:normal_log', qty: 1 }, { itemId: 'test:item:copper_ore', qty: 1 }], outputItemId: 'test:item:bronze_bar', outputQty: 1 },
    { id: 'test:recipe:forge_bronze_sword', skillId: 'core:skill:smithing', requiredLevel: 3, baseIntervalMs: 3500, xpReward: 160,
      inputs: [{ itemId: 'test:item:bronze_bar', qty: 2 }], outputItemId: 'test:item:bronze_sword', outputQty: 1 },
    { id: 'test:recipe:brew', skillId: 'core:skill:alchemy', requiredLevel: 1, baseIntervalMs: 1200, xpReward: 32,
      inputs: [{ itemId: 'test:item:herb', qty: 1 }], outputItemId: 'test:item:hp_potion', outputQty: 1 },
  ];
  const combatSkills = [
    { id: 'test:cskill:basic_attack', kind: 'active', levels: [{ level: 1, effects: [attack] }] },
    { id: 'test:cskill:power_strike', kind: 'active', levels: [{ level: 1, cooldownMs: 6000, effects: [{ ...attack, ratio: 1.5 }, { type: 'HEAL_SELF', ratioOfDamage: 0.25 }] }] },
    { id: 'test:cskill:goblin_scratch', kind: 'active', levels: [{ level: 1, effects: [attack] }] },
    { id: 'test:cskill:endurance', kind: 'passive', levels: [{ level: 1, passiveModifiers: [{ stat: 'maxHp', op: 'addPct', value: 0.1 }] }] },
    { id: 'test:cskill:lv2_vitality', kind: 'passive', levels: [{ level: 1, passiveModifiers: [{ stat: 'maxHp', op: 'flat', value: 20 }] }] },
  ];
  const monsterStats = { maxHp: 60, maxMp: 15, atkSpd: 300, castSpd: 333, pAtk: 7, pDef: 1, mAtk: 3, mDef: 1 };
  const monsters = [
    { id: 'test:monster:goblin', zoneId: zones[0]!.id, combatLevel: 2, primaryStats, stats: monsterStats,
      skills: [{ skillId: 'test:cskill:goblin_scratch', weight: 1 }], dropTableId: 'test:drop:goblin', xpReward: 120, spReward: 3, goldRange: [2, 5] },
    { id: 'test:monster:forest_wolf', zoneId: zones[0]!.id, combatLevel: 6, primaryStats,
      stats: { ...monsterStats, maxHp: 130, atkSpd: 360, pAtk: 14, pDef: 4 }, skills: [{ skillId: 'test:cskill:basic_attack', weight: 1 }],
      dropTableId: 'test:drop:forest_wolf', xpReward: 240, spReward: 6, goldRange: [5, 10] },
  ];
  const dropTables = [
    { id: 'test:drop:goblin', rolls: 1, entries: [
      { itemId: 'test:item:copper_ore', weight: 55, minQty: 1, maxQty: 2 },
      { itemId: 'test:item:hp_potion', weight: 30, minQty: 1, maxQty: 2 },
      { itemId: null, weight: 15, minQty: 1, maxQty: 1 },
    ] },
    { id: 'test:drop:forest_wolf', rolls: 1, entries: [
      { itemId: 'test:item:hp_potion', weight: 35, minQty: 1, maxQty: 2 },
      { itemId: 'test:item:oak_log', weight: 50, minQty: 1, maxQty: 1 },
      { itemId: null, weight: 15, minQty: 1, maxQty: 1 },
    ] },
  ];
  const jobs = [
    { ...support, id: novice, tier: 0, parentJobId: null, basePrimaryStats: primaryStats,
      unlockConditions: [], learnableSkills: [learn('test:cskill:basic_attack')] },
    { ...support, id: warrior, tier: 1, parentJobId: novice, baseStatGrowthPerLevel: growth,
      unlockConditions: [{ type: 'CHARACTER_LEVEL', minLevel: 5 }],
      learnableSkills: [learn('test:cskill:power_strike'), learn('test:cskill:endurance')] },
    { ...support, id: 'test:job:paladin', tier: 2, parentJobId: warrior, baseStatGrowthPerLevel: growth,
      unlockConditions: [{ type: 'JOB_LEVEL', jobId: warrior, minLevel: 5 }] },
    { ...support, id: 'test:job:blade_master', tier: 1, parentJobId: novice, baseStatGrowthPerLevel: growth,
      unlockConditions: [{ type: 'ITEM_OWNED', itemId: 'test:item:bronze_sword', qty: 1 }] },
    { ...support, id: 'test:job:elf_fighter', raceId: 'test:race:elf', tier: 0, parentJobId: null, basePrimaryStats: primaryStats,
      unlockConditions: [], learnableSkills: [learn('test:cskill:basic_attack'), { skillId: 'test:cskill:lv2_vitality', skillLevel: 1, spCost: 0, requiredLevel: 2, autoLearn: true }] },
    { ...support, id: 'test:job:elf_knight', raceId: 'test:race:elf', tier: 1, parentJobId: 'test:job:elf_fighter', baseStatGrowthPerLevel: growth,
      unlockConditions: [{ type: 'CHARACTER_LEVEL', minLevel: 2 }] },
  ];
  const races = [
    { id: raceId, starterJobIds: [novice], racialModifiers: [{ stat: 'str', op: 'flat', value: 1 }] },
    { id: 'test:race:elf', starterJobIds: ['test:job:elf_fighter'], racialModifiers: [] },
  ];
  const text = { name: '测试', desc: '测试实体。' };
  const entities = Object.fromEntries([...items, ...zones, ...races, ...gatheringActions, ...craftingRecipes, ...combatSkills, ...monsters, ...jobs].map(({ id }) => [id, text]));
  return createGameDataRegistry({
    manifest: { namespace: 'test', version: '0.2.0' }, items, zones, gatheringActions, craftingRecipes, combatSkills,
    monsters, dropTables, jobs, races, armorSets: [], statuses: [], subclassCertifications: [], quests: [], shops: [],
    locales: { entities, skills: { 'core:skill:mining': text, 'core:skill:smithing': text, 'core:skill:herbalism': text, 'core:skill:alchemy': text } },
  });
}
