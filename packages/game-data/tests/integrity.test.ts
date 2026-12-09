import { describe, expect, it } from 'bun:test';
import { createGameDataRegistry, loadCoreGameData, validateGameDataIntegrity } from '../src';

function createSampleFixture() {
  return createGameDataRegistry({
    manifest: { namespace: 'test', version: '0.1.0' },
    items: [
      { id: 'test:item:log', category: 'material', sellPrice: 1 },
      { id: 'test:item:ore', category: 'material', sellPrice: 2 },
      { id: 'test:item:bar', category: 'material', sellPrice: 7 },
      {
        id: 'test:item:axe',
        category: 'weapon',
        sellPrice: 15,
        equipSlot: 'weapon',
        modifiers: [{ stat: 'woodcuttingIntervalMs', op: 'addPct', value: -0.1 }],
      },
    ],
    zones: [{ id: 'test:zone:forest', recommendedLevel: 1 }],
    gatheringActions: [
      {
        id: 'test:action:chop',
        skillId: 'core:skill:woodcutting',
        requiredLevel: 1,
        baseIntervalMs: 3000,
        xpReward: 10,
        outputItemId: 'test:item:log',
        outputQty: 1,
      },
    ],
    craftingRecipes: [
      {
        id: 'test:recipe:smelt',
        skillId: 'core:skill:smithing',
        requiredLevel: 1,
        baseIntervalMs: 2000,
        xpReward: 15,
        inputs: [
          { itemId: 'test:item:log', qty: 1 },
          { itemId: 'test:item:ore', qty: 1 },
        ],
        outputItemId: 'test:item:bar',
        outputQty: 1,
      },
    ],
    combatSkills: [
      {
        id: 'test:cskill:basic',
        cooldownMs: 0,
        effects: [{ type: 'DEAL_DAMAGE', damageType: 'physical', scalingStat: 'attackPower', ratio: 1 }],
      },
      {
        id: 'test:cskill:strike',
        cooldownMs: 6000,
        effects: [{ type: 'DEAL_DAMAGE', damageType: 'physical', scalingStat: 'attackPower', ratio: 1.5 }],
      },
    ],
    monsters: [
      {
        id: 'test:monster:slime',
        zoneId: 'test:zone:forest',
        combatLevel: 1,
        stats: { maxHp: 50, attackIntervalMs: 2400, attackPower: 5, defense: 1 },
        skills: [{ skillId: 'test:cskill:basic', weight: 1 }],
        dropTableId: 'test:drop:slime',
        xpReward: 20,
        goldRange: [1, 3],
      },
    ],
    dropTables: [
      {
        id: 'test:drop:slime',
        rolls: 1,
        entries: [
          { itemId: 'test:item:ore', weight: 80, minQty: 1, maxQty: 1 },
          { itemId: null, weight: 20, minQty: 1, maxQty: 1 },
        ],
      },
    ],
    jobs: [
      {
        id: 'test:job:novice',
        tier: 1,
        unlockConditions: [],
        baseStatGrowthPerLevel: { maxHp: 2, attackPower: 0.5, defense: 0.25 },
        passiveModifiers: [],
        unlockedSkillIds: ['test:cskill:basic'],
      },
      {
        id: 'test:job:warrior',
        tier: 2,
        unlockConditions: [{ type: 'JOB_LEVEL', jobId: 'test:job:novice', minLevel: 5 }],
        baseStatGrowthPerLevel: { maxHp: 4, attackPower: 1, defense: 0.5 },
        passiveModifiers: [{ stat: 'maxHp', op: 'addPct', value: 0.1 }],
        unlockedSkillIds: ['test:cskill:basic', 'test:cskill:strike'],
      },
    ],
    locales: {
      entities: {
        'test:item:log': { name: '测试原木', desc: '测试材料。' },
        'test:item:ore': { name: '测试矿石', desc: '测试材料。' },
        'test:item:bar': { name: '测试金属锭', desc: '测试成品。' },
        'test:item:axe': { name: '测试斧', desc: '测试武器。' },
        'test:zone:forest': { name: '测试林地', desc: '测试区域。' },
        'test:action:chop': { name: '测试采集', desc: '测试动作。' },
        'test:recipe:smelt': { name: '测试熔炼', desc: '测试配方。' },
        'test:cskill:basic': { name: '普攻', desc: '基础攻击。' },
        'test:cskill:strike': { name: '重击', desc: '强化攻击。' },
        'test:monster:slime': { name: '测试怪', desc: '测试怪物。' },
        'test:job:novice': { name: '见习', desc: '初始职业。' },
        'test:job:warrior': { name: '战士', desc: '进阶职业。' },
      },
      skills: {
        'core:skill:woodcutting': { name: '伐木', desc: '采集木材。' },
        'core:skill:smithing': { name: '锻造', desc: '锻造物品。' },
        'core:skill:combat': { name: '战斗', desc: '战斗技能。' },
      },
    },
  });
}

describe('core pack and integrity validation', () => {
  it('loads the clean empty core pack with zero mock entities', () => {
    const core = loadCoreGameData();
    expect(core.registry.items.size).toBe(0);
    expect(core.registry.monsters.size).toBe(0);
    expect(core.registry.jobs.size).toBe(0);
    expect(validateGameDataIntegrity(core.registry, core.locales)).toEqual({ valid: true, errors: [] });
  });

  it('reports a missing recipe ingredient', () => {
    const { registry, locales } = createSampleFixture();
    const items = new Map(registry.items);
    items.delete('test:item:ore');
    const result = validateGameDataIntegrity({ ...registry, items }, locales);
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('test:recipe:smelt: missing input itemId test:item:ore');
  });

  it('reports a missing monster zone', () => {
    const { registry, locales } = createSampleFixture();
    const result = validateGameDataIntegrity({ ...registry, zones: new Map() }, locales);
    expect(result.errors).toContain('test:monster:slime: missing zoneId test:zone:forest');
  });

  it('detects cyclic job prerequisites', () => {
    const { registry, locales } = createSampleFixture();
    const jobs = new Map(registry.jobs);
    const novice = jobs.get('test:job:novice')!;
    jobs.set(novice.id, { ...novice, unlockConditions: [{ type: 'JOB_LEVEL', jobId: 'test:job:warrior', minLevel: 5 }] });
    expect(validateGameDataIntegrity({ ...registry, jobs }, locales).errors).toEqual(['Job unlock cycle includes test:job:novice']);
  });

  it('rejects missing localized descriptions', () => {
    const { registry, locales } = createSampleFixture();
    const entities = { ...locales.entities };
    delete entities['test:monster:slime'];
    expect(validateGameDataIntegrity(registry, { ...locales, entities }).errors).toContain('test:monster:slime: missing entity locale');
  });

  it('unconditionally rejects effects, handlers, and scopes that have no engine implementation', () => {
    const { registry, locales } = createSampleFixture();
    const skills = new Map(registry.combatSkills);
    const skill = skills.get('test:cskill:strike')!;
    const statusId = 'test:status:burn';
    const customHandler = 'test:handler:burn';
    skills.set(skill.id, {
      ...skill,
      customHandler,
      effects: [...skill.effects, { type: 'APPLY_STATUS', statusId, chance: 0.3, durationMs: 4000 }],
    });
    const items = new Map(registry.items);
    const axe = items.get('test:item:axe')!;
    const scope = 'test:action:chop';
    items.set(axe.id, { ...axe, modifiers: [{ stat: 'woodcuttingIntervalMs', op: 'addPct', value: -0.1, scope }] });
    const modified = { ...registry, combatSkills: skills, items };
    const result = validateGameDataIntegrity(modified, locales);
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(expect.arrayContaining([
      `${skill.id}: unsupported APPLY_STATUS ${statusId}`,
      `${skill.id}: unsupported customHandler ${customHandler}`,
      `${axe.id}: unsupported modifier.scope ${scope}`,
    ]));
  });

  it('rejects food items without a positive healAmount when loading a pack', () => {
    expect(() => createGameDataRegistry({
      manifest: { namespace: 'test', version: '0.1.0' },
      items: [{ id: 'test:item:stale_bread', category: 'food', sellPrice: 1 }],
      zones: [],
      gatheringActions: [],
      craftingRecipes: [],
      combatSkills: [],
      monsters: [],
      dropTables: [],
      jobs: [],
      locales: {
        entities: { 'test:item:stale_bread': { name: '干面包', desc: '缺少治疗量的食物。' } },
        skills: {
          'core:skill:woodcutting': { name: '伐木', desc: '采集木材。' },
          'core:skill:smithing': { name: '锻造', desc: '锻造物品。' },
          'core:skill:combat': { name: '战斗', desc: '战斗技能。' },
        },
      },
    })).toThrow('Food items must specify a positive healAmount.');
  });
});
