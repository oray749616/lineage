import { describe, expect, it } from 'bun:test';
import {
  ArmorSetSchema, CombatSkillSchema, CraftingRecipeSchema, DropTableSchema, GatheringActionSchema, ItemSchema, JobSchema, MonsterSchema, QuestSchema,
  ShopSchema, StatusEffectSchema, SubclassCertificationSchema,
  EquipmentSlotSchema, GRADE_MIN_LEVEL, WeaponTypeSchema, isSlotCompatible,
  createGameDataRegistry, loadCoreGameData, validateGameDataIntegrity,
} from '../src';
import type { ModifierStat } from '../src';

const ore = 'test:item:ore';
const axe = 'test:item:axe';
const potion = 'test:item:potion';
const zone = 'test:zone:forest';
const action = 'test:action:mine';
const recipe = 'test:recipe:smelt';
const attack = 'test:cskill:attack';
const passive = 'test:cskill:passive';
const monster = 'test:monster:slime';
const race = 'test:race:human';
const novice = 'test:job:novice';
const warrior = 'test:job:warrior';
const primary = { str: 40, dex: 30, con: 43, int: 21, wit: 20, men: 20 };
const growth = { maxHp: 2, maxMp: 1, pAtk: 1, mAtk: 1, pDef: 0, mDef: 0 };
const modifier = { stat: 'pAtk', op: 'flat', value: 1 } as const;
const strike = { type: 'DEAL_DAMAGE', damageType: 'physical', scalingStat: 'pAtk' } as const;
const text = { name: '测试', desc: '测试说明。' };

function samplePack() {
  return {
    manifest: { namespace: 'test', version: '0.2.0' },
    items: [
      { id: ore, category: 'material', sellPrice: 2 },
      { id: axe, category: 'weapon', sellPrice: 10, equipSlot: 'weapon', grade: 'NG', weaponType: 'blunt', modifiers: [modifier] },
      { id: potion, category: 'consumable', sellPrice: 4, consumableEffect: { healHp: 20 } },
    ],
    zones: [{ id: zone, recommendedLevel: 1 }],
    gatheringActions: [{ id: action, skillId: 'core:skill:mining', requiredLevel: 1, baseIntervalMs: 3000, xpReward: 10, outputItemId: ore, outputQty: 1, zoneId: zone }],
    craftingRecipes: [{ id: recipe, skillId: 'core:skill:smithing', requiredLevel: 1, baseIntervalMs: 2000, xpReward: 15, inputs: [{ itemId: ore, qty: 1 }], outputItemId: axe, outputQty: 1 }],
    combatSkills: [
      { id: attack, kind: 'active', levels: [{ level: 1, effects: [strike] }] },
      { id: passive, kind: 'passive', levels: [{ level: 1, passiveModifiers: [modifier] }] },
    ],
    monsters: [{
      id: monster, zoneId: zone, combatLevel: 1, primaryStats: primary,
      stats: { maxHp: 50, maxMp: 5, pAtk: 5, mAtk: 3, pDef: 1, mDef: 1, atkSpd: 300, castSpd: 333 },
      skills: [{ skillId: attack, weight: 1 }], dropTableId: 'test:drop:slime', xpReward: 20, spReward: 2, goldRange: [1, 3],
    }],
    dropTables: [{ id: 'test:drop:slime', rolls: 1, entries: [{ itemId: ore, weight: 1, minQty: 1, maxQty: 1 }] }],
    races: [{ id: race, starterJobIds: [novice], racialModifiers: [] }],
    jobs: [
      { id: novice, raceId: race, tier: 0, parentJobId: null, basePrimaryStats: primary, archetype: 'fighter', baseStatGrowthPerLevel: growth, unlockConditions: [], passiveModifiers: [], learnableSkills: [{ skillId: attack, skillLevel: 1, requiredLevel: 1, spCost: 0, autoLearn: true }] },
      { id: warrior, raceId: race, tier: 1, parentJobId: novice, archetype: 'fighter', baseStatGrowthPerLevel: growth, unlockConditions: [], passiveModifiers: [], learnableSkills: [] },
    ],
    armorSets: [], statuses: [], subclassCertifications: [], quests: [], shops: [],
    locales: {
      entities: Object.fromEntries([ore, axe, potion, zone, action, recipe, attack, passive, monster, race, novice, warrior].map((id) => [id, text])),
      skills: { 'core:skill:mining': text, 'core:skill:smithing': text, 'core:skill:herbalism': text, 'core:skill:alchemy': text },
    },
  };
}

const createSampleFixture = () => createGameDataRegistry(samplePack());

const questId = 'test:quest:trial';
const rawQuest = { id: questId, category: 'class_transfer', objectives: [{ id: 'test:objective:kill', type: 'KILL_MONSTER', monsterId: monster, qty: 1 }], rewards: {} };
const setId = 'test:set:test';
const shopId = 'test:shop:test';
const certId = 'test:cert:test';
const rawCert = { id: certId, allowedSubclassLevels: [65, 70], maxLevel: 2, modifiersPerLevel: [modifier] };
const statusId = 'test:status:burn';

function withEntry<T>(map: ReadonlyMap<string, T>, id: string, value: T): Map<string, T> {
  return new Map(map).set(id, value);
}

describe('core pack and integrity validation', () => {
  const core = loadCoreGameData();
  const grades = ['NG', 'D', 'C'] as const;

  it('loads all 14 collections and preserves the published player progression', () => {
    const { registry, locales } = core;
    const { races, jobs, subclassCertifications, combatSkills, statuses } = registry;
    expect(races.size).toBe(4);
    expect(jobs.size).toBe(76);
    expect(subclassCertifications.size).toBe(10);
    const playerSkills = [...combatSkills.values()].filter((s) => !s.id.startsWith('core:cskill:monster_'));
    expect(playerSkills).toHaveLength(91);
    expect([...statuses.keys()].filter((id) => !/^core:status:(monster|potion)_/.test(id))).toHaveLength(44);
    // SHA-256 of the schema-parsed rows published in 5570872, not of the mutable generator output.
    const fingerprint = (rows: unknown[]) => new Bun.CryptoHasher('sha256').update(JSON.stringify(rows)).digest('hex');
    expect(fingerprint(playerSkills)).toBe('e87bf52647dc9b2e9a6be83e4cb8de45e088247c482636ff76d693d2330a1b8c');
    const learned = [...jobs.values()].map((job) => job.learnableSkills);
    expect(learned.flat()).toHaveLength(1437);
    expect(fingerprint(learned)).toBe('27c7560309c87c4d0d76624cbb8ba5cc3a082a0d3ed03b12d34d5b14b2c09a42');
    const { manifest, ...collections } = registry;
    expect(manifest.namespace).toBe('core');
    expect(Object.keys(collections)).toHaveLength(14);
    for (const collection of Object.values(collections)) expect(collection.size).toBeGreaterThan(0);

    const distribution = {
      human: [2, 5, 11, 11],
      elf: [2, 4, 7, 7],
      dark_elf: [2, 4, 7, 7],
      dwarf: [1, 2, 2, 2],
    };
    for (const [slug, expectedCounts] of Object.entries(distribution)) {
      const id = `core:race:${slug}`;
      const definition = races.get(id)!;
      const raceJobs = [...jobs.values()].filter((job) => job.raceId === id);
      expect([0, 1, 2, 3].map((tier) => raceJobs.filter((job) => job.tier === tier).length)).toEqual(expectedCounts);
      expect([...definition.starterJobIds].sort()).toEqual(raceJobs.filter((job) => job.tier === 0).map((job) => job.id).sort());
      expect(definition.racialModifiers).toEqual([]);
    }
    for (const job of jobs.values()) {
      expect(job.id).toMatch(/^core:job:[a-z][a-z_]+$/);
      expect(job.canBeSubclass).toBe(!['core:job:warsmith', 'core:job:maestro'].includes(job.id));
      if (job.tier >= 2) {
        expect(job.learnableSkills).toEqual([]);
      } else {
        expect(job.learnableSkills.length).toBeGreaterThan(0);
        const history = job.parentJobId ? [jobs.get(job.parentJobId!)!, job] : [job];
        const ranks = new Map<string, number[]>();
        for (const { learnableSkills } of history) {
          for (const { skillId, skillLevel } of learnableSkills) {
            const levels = ranks.get(skillId) ?? [];
            levels.push(skillLevel);
            ranks.set(skillId, levels);
          }
        }
        for (const [skillId, levels] of ranks) {
          expect({ jobId: job.id, skillId, levels: levels.sort((a, b) => a - b) }).toEqual({
            jobId: job.id, skillId, levels: levels.map((_, index) => index + 1),
          });
        }
        if (job.id !== 'core:job:dwarven_fighter') {
          const hasDamage = [...ranks].some(([skillId, levels]) => levels.some((level) =>
            combatSkills.get(skillId)?.levels[level - 1]?.effects?.some((effect) => effect.type === 'DEAL_DAMAGE')));
          expect({ jobId: job.id, hasDamage }).toEqual({ jobId: job.id, hasDamage: true });
        }
      }
      expect(job.passiveModifiers).toEqual([]);
      if (job.tier === 0) {
        expect(job.parentJobId).toBeNull();
        expect(job.basePrimaryStats).toBeDefined();
        expect(job.unlockConditions).toEqual([]);
      } else {
        expect(job.basePrimaryStats).toBeUndefined();
        expect(jobs.get(job.parentJobId!)).toMatchObject({
          raceId: job.raceId, tier: job.tier - 1, archetype: job.archetype,
        });
        const levelGate = { type: 'CHARACTER_LEVEL', minLevel: [0, 20, 40, 76][job.tier]! } as const;
        if (job.tier === 3) {
          expect(job.unlockConditions).toEqual([levelGate]);
        } else {
          const trials = [...registry.quests.values()].filter((q) => q.category === 'class_transfer' && q.allowedJobIds?.includes(job.parentJobId!));
          expect(trials, job.id).toHaveLength(1);
          expect(job.unlockConditions).toHaveLength(2);
          expect(job.unlockConditions).toEqual(expect.arrayContaining([levelGate, { type: 'QUEST_COMPLETED', questId: trials[0]!.id }]));
        }
      }
    }
    for (const [skillId, jobSlugs] of [
      ['core:cskill:knight_heavy_armor_mastery', ['knight', 'elven_knight', 'palus_knight']],
      ['core:cskill:scout_light_armor_mastery', ['rogue', 'elven_scout', 'assassin']],
    ] as const) {
      for (const slug of jobSlugs) {
        expect(jobs.get(`core:job:${slug}`)!.learnableSkills).toContainEqual(expect.objectContaining({ skillId, skillLevel: 1 }));
      }
    }

    const noviceStats: ModifierStat[] = [];
    const masterStats: ModifierStat[] = [];
    for (const cert of subclassCertifications.values()) {
      const novice = cert.allowedSubclassLevels.includes(65);
      expect(cert.allowedSubclassLevels).toEqual(novice ? [65, 70] : [75]);
      expect(cert.maxLevel).toBe(novice ? 6 : 3);
      expect(cert.modifiersPerLevel).toHaveLength(1);
      const modifier = cert.modifiersPerLevel[0]!;
      expect(modifier).toMatchObject({ op: 'flat' });
      expect(modifier.value).toBeGreaterThan(0);
      if (modifier.stat === 'pCritRate') {
        expect(modifier.value).toBeGreaterThanOrEqual(0.02);
        expect(modifier.value).toBeLessThanOrEqual(0.03);
      }
      (novice ? noviceStats : masterStats).push(modifier.stat);
    }
    expect(noviceStats.sort()).toEqual(['mAtk', 'mDef', 'pAtk', 'pDef']);
    expect(masterStats.sort()).toEqual(['castSpd', 'mAtk', 'mDef', 'pAtk', 'pCritRate', 'pDef']);

    const entityIds = Object.entries(collections).filter(([key]) => key !== 'dropTables').flatMap(([, rows]) => [...rows.keys()]);
    expect(Object.keys(locales.entities).sort()).toEqual(entityIds.sort());
    expect(Object.keys(locales.skills)).toHaveLength(4);
    for (const { name, desc } of [...Object.values(locales.entities), ...Object.values(locales.skills)]) {
      for (const value of [name, desc]) {
        expect(value).toMatch(/\p{Script=Han}/u);
        expect(value).not.toMatch(/\p{Script=Cyrillic}/u);
      }
    }
    expect(validateGameDataIntegrity(registry, locales)).toEqual({ valid: true, errors: [] });
  });

  it('rejects fractional XP rewards while allowing quests without XP', () => {
    const pack = samplePack();
    for (const xpReward of [0, 0.25, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(MonsterSchema.safeParse({ ...pack.monsters[0], xpReward }).success).toBe(false);
      expect(GatheringActionSchema.safeParse({ ...pack.gatheringActions[0], xpReward }).success).toBe(false);
      expect(CraftingRecipeSchema.safeParse({ ...pack.craftingRecipes[0], xpReward }).success).toBe(false);
      expect(QuestSchema.safeParse({ ...rawQuest, rewards: { xp: xpReward } }).success).toBe(xpReward === 0);
    }
    expect(QuestSchema.parse(rawQuest).rewards.xp).toBe(0);
  });

  it('populates the four starter areas and a continuous Lv 1–40 hunting route', () => {
    const { zones, monsters, combatSkills, statuses, items, dropTables } = core.registry;
    const mobs = [...monsters.values()];
    expect(zones.size).toBeGreaterThanOrEqual(8);
    expect(zones.size).toBeLessThanOrEqual(10);
    expect(mobs.length).toBeGreaterThanOrEqual(28);
    expect(mobs.length).toBeLessThanOrEqual(36);
    expect(mobs.filter((m) => m.isBoss).length).toBeGreaterThanOrEqual(2);
    const starters = [...zones.values()].filter((z) => z.recommendedLevel === 1);
    expect(starters).toHaveLength(4);
    for (const { id } of starters) expect(mobs.some((m) => m.zoneId === id && m.combatLevel === 1 && !m.isBoss), id).toBe(true);
    expect(new Set(mobs.map((m) => m.zoneId))).toEqual(new Set(zones.keys()));
    const levels = mobs.map((m) => m.combatLevel).sort((a, b) => a - b);
    expect([levels[0], levels.at(-1)]).toEqual([1, 40]);
    for (let i = 1; i < levels.length; i++) expect(levels[i]! - levels[i - 1]!).toBeLessThanOrEqual(5);

    const monsterSkills = [...combatSkills.values()].filter((s) => s.id.startsWith('core:cskill:monster_'));
    expect(monsterSkills.length).toBeGreaterThanOrEqual(6);
    expect(monsterSkills.length).toBeLessThanOrEqual(10);
    for (const skill of monsterSkills) {
      expect(['active', 'buff']).toContain(skill.kind);
      expect(skill.requiresShield).toBe(false);
      expect(skill.requiredWeaponTypes).toBeUndefined();
    }
    const moves = mobs.flatMap((m) => m.skills);
    expect(new Set(moves.map((move) => move.skillId))).toEqual(new Set(monsterSkills.map((s) => s.id)));
    const effects = moves.flatMap((m) => combatSkills.get(m.skillId)!.levels[m.skillLevel - 1]!.effects!);
    const hits = effects.filter((e) => e.type === 'DEAL_DAMAGE');
    for (const type of ['physical', 'magic']) expect(hits.some((hit) => hit.damageType === type)).toBe(true);
    const debuffs = effects.flatMap((e) => e.type === 'APPLY_STATUS' && e.target === 'enemy' && e.chance > 0 ? [statuses.get(e.statusId)!] : []);
    expect(debuffs.some((s) => s.control === 'stun')).toBe(true);
    for (const group of ['poison', 'bleed']) expect(debuffs.some((s) => s.stackGroup === group && s.cleanseable)).toBe(true);

    expect(new Set(mobs.map((m) => m.dropTableId))).toEqual(new Set(dropTables.keys()));
    for (const mob of mobs) {
      expect([mob.xpReward, mob.spReward, mob.goldRange[0]].every((reward) => reward > 0), mob.id).toBe(true);
      const entries = dropTables.get(mob.dropTableId)!.entries.flatMap((e) => e.itemId ? [{ item: items.get(e.itemId)!, weight: e.weight }] : []);
      const materials = entries.filter((e) => e.item.category === 'material');
      const gear = entries.filter((e) => e.item.equipSlot);
      expect(materials.length, mob.id).toBeGreaterThan(0);
      expect(gear.length, mob.id).toBeGreaterThan(0);
      expect(Math.max(...gear.map((e) => e.weight)), mob.id).toBeLessThan(Math.max(...materials.map((e) => e.weight)));
      expect(entries.some((e) => e.item.category === 'consumable'), mob.id).toBe(true);
    }
  });

  it('covers all twelve slots, ten weapons, three armor families, sets and shots at each grade', () => {
    const { items, armorSets } = core.registry;
    const all = [...items.values()];
    expect(items.size).toBeGreaterThanOrEqual(110);
    expect(items.size).toBeLessThanOrEqual(140);
    expect(armorSets.size).toBeGreaterThanOrEqual(6);
    expect(armorSets.size).toBeLessThanOrEqual(9);
    expect(new Set(all.flatMap((item) => item.grade ? [item.grade] : []))).toEqual(new Set(grades));
    for (const grade of grades) {
      const group = all.filter((item) => item.grade === grade);
      const weapons = group.filter((item) => item.category === 'weapon');
      expect(new Set(weapons.map((w) => w.weaponType)), grade).toEqual(new Set(WeaponTypeSchema.options));
      for (const weapon of weapons) {
        if (['two_hand_sword', 'two_hand_blunt', 'bow', 'polearm', 'fist', 'dual'].includes(weapon.weaponType!)) {
          expect(weapon.occupiesSlots, weapon.id).toEqual(['weapon', 'shield']);
        }
      }
      for (const slot of EquipmentSlotSchema.options) expect(group.some((i) => i.equipSlot && isSlotCompatible(i.equipSlot, slot)), `${grade} ${slot}`).toBe(true);
      for (const category of ['soulshot', 'spiritshot']) expect(group.some((i) => i.category === category && i.shotPower), `${grade} ${category}`).toBe(true);
      const sets = [...armorSets.values()].filter((s) => s.grade === grade);
      const families = sets.flatMap((s) => s.requiredItemIds.map((key) => items.get(key)!.armorType));
      expect(new Set(families), grade).toEqual(new Set(['heavy', 'light', 'robe']));
    }
    expect(all.some((i) => i.equipSlot === 'chest' && i.occupiesSlots?.includes('legs'))).toBe(true);
    const shieldSets = [...armorSets.values()].filter((s) => s.optionalShieldId);
    expect(shieldSets.length).toBeGreaterThanOrEqual(2);
    for (const s of shieldSets) {
      expect(items.get(s.optionalShieldId!)).toMatchObject({ equipSlot: 'shield', armorSetId: s.id, grade: s.grade });
      expect(s.shieldModifiers?.length, s.id).toBeGreaterThan(0);
    }
  });

  it('connects gathered materials to smithing and alchemy from the starter grade through Lv 40', () => {
    const { gatheringActions, craftingRecipes, items, zones, dropTables, statuses } = core.registry;
    const gather = [...gatheringActions.values()];
    const recipes = [...craftingRecipes.values()];
    const huntLoot = [...dropTables.values()].flatMap((table) => table.entries.flatMap((e) => e.itemId ? [e.itemId] : []));
    for (const [gatherer, crafter] of [['mining', 'smithing'], ['herbalism', 'alchemy']] as const) {
      const nodes = gather.filter((a) => a.skillId === `core:skill:${gatherer}`);
      const plans = recipes.filter((r) => r.skillId === `core:skill:${crafter}`);
      for (const rows of [nodes, plans]) {
        const levels = rows.map((r) => r.requiredLevel);
        expect([Math.min(...levels), Math.max(...levels)], crafter).toEqual([1, 40]);
        expect(new Set(levels).size, crafter).toBeGreaterThanOrEqual(4);
      }
      for (const a of nodes) {
        expect(zones.has(a.zoneId!), a.id).toBe(true);
        expect(items.get(a.outputItemId)?.category).toBe('material');
        expect(plans.some((p) => p.inputs.some((i) => i.itemId === a.outputItemId)), a.id).toBe(true);
      }
      // Starting with only gathered or hunted raw materials, not vendor stock, unlock each feasible output.
      const available = new Set([...nodes.map((a) => a.outputItemId), ...huntLoot.filter((id) => items.get(id)!.category === 'material')]);
      let oldSize: number;
      do {
        oldSize = available.size;
        for (const p of plans) if (p.inputs.every((i) => available.has(i.itemId))) available.add(p.outputItemId);
      } while (available.size !== oldSize);
      for (const p of plans) expect(p.inputs.every((i) => available.has(i.itemId)), p.id).toBe(true);
      const outputs = plans.map((p) => items.get(p.outputItemId)!);
      if (crafter === 'smithing') {
        expect(outputs.some((i) => i.category === 'material')).toBe(true);
        for (const grade of grades) for (const category of ['weapon', 'armor', 'jewelry', 'soulshot', 'spiritshot']) {
          expect(outputs.some((i) => i.category === category && i.grade === grade), `${grade} ${category}`).toBe(true);
        }
      } else {
        const potionIds = [...items.values()].filter((i) => i.category === 'consumable').map((i) => i.id);
        expect(new Set(outputs.map((i) => i.id))).toEqual(new Set(potionIds));
        const effects = potionIds.map((id) => items.get(id)!.consumableEffect!);
        for (const resource of ['healHp', 'restoreMp'] as const) {
          expect(new Set(effects.flatMap((e) => e[resource] ? [e[resource]] : [])).size).toBeGreaterThanOrEqual(3);
        }
        expect(effects.some((e) => e.cleanseDebuffs)).toBe(true);
        const buffs = effects.filter((e) => e.applyStatusId);
        expect(buffs.length).toBeGreaterThan(0);
        for (const effect of buffs) {
          expect(statuses.get(effect.applyStatusId!)?.category).toBe('buff');
          expect(effect.statusDurationMs).toBeGreaterThan(0);
        }
      }
    }
  });

  it('prices bundles and recipes without resale arbitrage and gates higher-grade merchandise', () => {
    const { items, shops, craftingRecipes, zones } = core.registry;
    expect(new Set([...shops.values()].map((s) => s.category))).toEqual(new Set(['general', 'equipment', 'crafting']));
    const allowed = { general: ['consumable', 'soulshot', 'spiritshot'], equipment: ['weapon', 'armor', 'jewelry'], crafting: ['material'] };
    for (const shop of shops.values()) {
      expect(zones.has(shop.zoneId!), shop.id).toBe(true);
      for (const row of shop.listings) {
        const item = items.get(row.itemId)!;
        expect(allowed[shop.category]).toContain(item.category);
        expect(row.buyPrice, `${shop.id}: ${row.itemId}`).toBeGreaterThan(item.sellPrice * row.bundleQty);
        if (item.grade === 'D' || item.grade === 'C') {
          expect(row.unlockConditions).toContainEqual({ type: 'CHARACTER_LEVEL', minLevel: GRADE_MIN_LEVEL[item.grade] });
        }
      }
    }
    // With strict vendor margins, this per-recipe lower bound also protects arbitrarily long crafting chains.
    for (const recipe of craftingRecipes.values()) {
      const inputs = recipe.inputs.reduce((sum, i) => sum + items.get(i.itemId)!.sellPrice * i.qty, recipe.goldCost);
      expect(items.get(recipe.outputItemId)!.sellPrice * recipe.outputQty, recipe.id).toBeLessThanOrEqual(inputs);
    }
  });

  it('provides attainable parent-only trials, a milestone chain, repeatable bounties and the subclass ritual', () => {
    const { quests, jobs, monsters, items, dropTables } = core.registry;
    const all = [...quests.values()];
    const trials = all.filter((q) => q.category === 'class_transfer');
    expect(trials).toHaveLength(22);
    const parents = [...jobs.values()].filter((j) => j.tier <= 1);
    expect(trials.map((q) => q.allowedJobIds?.[0]).sort()).toEqual(parents.map((p) => p.id).sort());
    for (const q of trials) {
      expect(q.allowedRaceIds, q.id).toBeUndefined(); // evaluated against the main race even for a subclass
      expect(q.allowedJobIds).toHaveLength(1);
      expect(q.repeatable).toBe(false);
      const parent = jobs.get(q.allowedJobIds![0])!;
      const transferLevel = parent.tier === 0 ? 20 : 40;
      expect([transferLevel - 1, transferLevel]).toContain(q.minLevel);
      const kills = q.objectives.filter((o) => o.type === 'KILL_MONSTER');
      const tokens = q.objectives.filter((o) => o.type === 'COLLECT_ITEM');
      expect(kills.length).toBeGreaterThan(0);
      expect(tokens.length).toBeGreaterThan(0);
      expect(kills.length + tokens.length).toBe(q.objectives.length);
      const drops = kills.flatMap((kill) => {
        const target = monsters.get(kill.monsterId)!;
        expect(target.combatLevel, q.id).toBeLessThanOrEqual(transferLevel);
        return dropTables.get(target.dropTableId)!.entries.map((e) => e.itemId);
      });
      for (const t of tokens) {
        expect(items.get(t.itemId)?.category).toBe('quest');
        expect(t.consumeOnTurnIn).toBe(true);
        expect(drops, q.id).toContain(t.itemId);
      }
    }
    const main = all.filter((q) => q.category === 'milestone');
    let frontier = main.filter((q) => !q.prerequisiteQuestIds.length);
    const chain: typeof main = [];
    while (frontier.length > 0) {
      expect(frontier).toHaveLength(1);
      const q = frontier[0]!;
      chain.push(q);
      frontier = main.filter((next) => next.prerequisiteQuestIds.length === 1 && next.prerequisiteQuestIds[0] === q.id);
    }
    expect(chain).toHaveLength(main.length);
    const levels = chain.map((q) => q.minLevel);
    expect(levels).toEqual([...levels].sort((a, b) => a - b));
    expect(levels).toEqual(expect.arrayContaining([1, 10, 20, 30, 40]));
    const objectives = chain.flatMap((q) => q.objectives);
    expect(objectives.map((o) => o.type)).toEqual(expect.arrayContaining(['GATHER_ACTION', 'CRAFT_ITEM']));
    expect(objectives.some((o) => o.type === 'COLLECT_ITEM' && !o.consumeOnTurnIn && items.get(o.itemId)?.equipSlot)).toBe(true);
    expect(objectives.some((o) => o.type === 'KILL_MONSTER' && monsters.get(o.monsterId)?.isBoss)).toBe(true);
    const bounties = all.filter((q) => q.category === 'bounty');
    expect(bounties.every((q) => q.repeatable)).toBe(true);
    const bountyZones = bounties.flatMap((q) => q.objectives.flatMap((o) => o.type === 'KILL_MONSTER' ? [monsters.get(o.monsterId)!.zoneId] : []));
    expect(new Set(bountyZones).size).toBeGreaterThanOrEqual(3);
    expect(all.filter((q) => q.category === 'subclass_unlock')).toEqual([expect.objectContaining({ minLevel: 75, repeatable: false })]);
  });

  it('preserves representative Step 3B effects and equipment gates', () => {
    const { registry: { combatSkills, statuses } } = core;
    const skill = (slug: string) => combatSkills.get(`core:cskill:${slug}`)!;
    const shieldStun = skill('shield_stun');
    expect(shieldStun.requiresShield).toBe(true);
    for (const { effects } of shieldStun.levels) {
      const stun = effects?.find((effect) => effect.type === 'APPLY_STATUS');
      expect(stun?.target).toBe('enemy');
      expect(statuses.get(stun!.statusId)?.control).toBe('stun');
    }
    for (const [slug, group] of [
      ['antidote', 'poison'], ['cure_poison', 'poison'], ['bandage', 'bleed'], ['cure_bleeding', 'bleed'],
    ] as const) {
      for (const { effects } of skill(slug).levels) {
        expect(effects).toEqual([{ type: 'CLEANSE', maxCount: 1, stackGroups: [group] }]);
      }
      const matching = [...statuses.values()].filter((status) => status.stackGroup === group);
      expect(matching.length).toBeGreaterThan(0);
      for (const status of matching) {
        expect(status).toMatchObject({ category: 'debuff', cleanseable: true, dotDamageType: group === 'poison' ? 'magic' : 'physical' });
        expect(status.tickIntervalMs! % 100).toBe(0);
      }
    }
    const [roarBuff, roarHeal] = skill('battle_roar').levels[0].effects!;
    expect(roarBuff).toMatchObject({ type: 'APPLY_STATUS', target: 'self' });
    expect(roarHeal).toEqual({ type: 'HEAL_SELF', maxHpPct: 0.1 });
    if (roarBuff?.type !== 'APPLY_STATUS') throw new Error('缺少战斗咆哮状态');
    expect(statuses.get(roarBuff.statusId)?.modifiers).toContainEqual({ stat: 'maxHp', op: 'addPct', value: 0.1 });
    const rage = skill('vampiric_rage').levels[0].effects![0];
    expect(rage).toMatchObject({ type: 'APPLY_STATUS', target: 'self' });
    if (rage?.type !== 'APPLY_STATUS') throw new Error('缺少吸血怒击状态');
    expect(statuses.get(rage.statusId)?.modifiers).toContainEqual({ stat: 'lifeStealPct', op: 'flat', value: 0.06 });
    for (const [slug, condition] of [
      ['bow_mastery', { type: 'WEAPON_TYPE', weaponTypes: ['bow'] }],
      ['polearm_mastery', { type: 'WEAPON_TYPE', weaponTypes: ['polearm'] }],
      ['heavy_armor_mastery', { type: 'ARMOR_TYPE', armorType: 'heavy' }],
      ['knight_heavy_armor_mastery', { type: 'ARMOR_TYPE', armorType: 'heavy' }],
      ['scout_light_armor_mastery', { type: 'ARMOR_TYPE', armorType: 'light' }],
      ['shield_mastery', { type: 'SHIELD_EQUIPPED' }],
    ] as const) {
      expect(skill(slug).kind).toBe('passive');
      for (const { passiveModifiers } of skill(slug).levels) {
        expect(passiveModifiers).toContainEqual(expect.objectContaining({ condition }));
      }
    }
    for (const slug of ['wind_strike', 'ice_bolt', 'blaze', 'aqua_swirl', 'twister', 'flame_strike', 'solar_flare', 'shadow_flare']) {
      for (const { effects } of skill(slug).levels) {
        expect(effects).toEqual([expect.objectContaining({ type: 'DEAL_DAMAGE', damageType: 'magic', scalingStat: 'mAtk' })]);
      }
    }
  });

  it('reports missing recipe ingredients, monster zones and race starters', () => {
    const { registry, locales } = createSampleFixture();
    const items = new Map(registry.items);
    items.delete(ore);
    const result = validateGameDataIntegrity({ ...registry, items, zones: new Map(), jobs: new Map() }, locales);
    expect(result.errors).toEqual(expect.arrayContaining([
      `${recipe}: missing input itemId ${ore}`, `${monster}: missing zoneId ${zone}`, `${race}: missing starterJobId ${novice}`,
    ]));
  });

  it('checks references in armor sets, quests and shops', () => {
    const { registry, locales } = createSampleFixture();
    const missing = 'test:item:missing';
    const set = ArmorSetSchema.parse({ id: setId, grade: 'NG', requiredItemIds: [axe, missing], setModifiers: [modifier] });
    const quest = QuestSchema.parse({ ...rawQuest, objectives: [{ id: 'test:objective:kill', type: 'KILL_MONSTER', monsterId: 'test:monster:missing', qty: 1 }] });
    const shop = ShopSchema.parse({ id: shopId, category: 'general', listings: [{ itemId: missing, buyPrice: 1 }] });
    const cert = SubclassCertificationSchema.parse(rawCert);
    const result = validateGameDataIntegrity({ ...registry, armorSets: new Map([[setId, set]]), quests: new Map([[questId, quest]]), shops: new Map([[shopId, shop]]), subclassCertifications: new Map([[certId, cert]]) }, locales);
    expect(result.errors).toEqual(expect.arrayContaining([
      `${setId}: missing requiredItemId ${missing}`, `${questId}: missing objective monsterId test:monster:missing`, `${shopId}: missing listing itemId ${missing}`,
    ]));
  });

  it('checks parent race/tier and detects a cycle spanning parent and job unlock links', () => {
    const { registry, locales } = createSampleFixture();
    const root = registry.jobs.get(novice)!;
    const child = registry.jobs.get(warrior)!;
    const jobs = new Map(registry.jobs);
    jobs.set(novice, { ...root, unlockConditions: [{ type: 'JOB_LEVEL', jobId: warrior, minLevel: 1 }] });
    jobs.set(warrior, { ...child, tier: 2, raceId: 'test:race:other' });
    const errors = validateGameDataIntegrity({ ...registry, jobs }, locales).errors;
    expect(errors).toEqual(expect.arrayContaining([
      `${warrior}: parentJobId race mismatch ${novice}`, `${warrior}: parentJobId tier mismatch ${novice}`, `Job unlock cycle includes ${novice}`,
    ]));
  });

  it('detects cycles between prerequisites of quests', () => {
    const { registry, locales } = createSampleFixture();
    const other = 'test:quest:other';
    const quests = new Map([
      [questId, QuestSchema.parse({ ...rawQuest, prerequisiteQuestIds: [other] })],
      [other, QuestSchema.parse({ ...rawQuest, id: other, prerequisiteQuestIds: [questId] })],
    ]);
    expect(validateGameDataIntegrity({ ...registry, quests }, locales).errors).toContain(`Quest prerequisite cycle includes ${questId}`);
  });

  it('rejects missing entity and skill localized descriptions', () => {
    const { registry, locales } = createSampleFixture();
    const entities = { ...locales.entities, [race]: { ...text, desc: ' ' } };
    const skills = { ...locales.skills };
    delete skills['core:skill:herbalism'];
    expect(validateGameDataIntegrity(registry, { entities, skills }).errors).toEqual(expect.arrayContaining([
      `${race}: missing entity locale`, 'core:skill:herbalism: missing skill locale',
    ]));
  });

  it('rejects handlers, scopes, weapon-bound monsters and incompatible toggle fields', () => {
    const { registry, locales } = createSampleFixture();
    const toggle = 'test:cskill:toggle';
    const combatSkills = withEntry(registry.combatSkills, attack, CombatSkillSchema.parse({
      id: attack, kind: 'active', customHandler: 'test:handler:burn', requiredWeaponTypes: ['sword'], requiresShield: true, levels: [{
        level: 1, mpCost: 1, hpCost: 1, castTimeMs: 100, effects: [{ ...strike, ignoreShield: true }, { type: 'APPLY_STATUS', target: 'enemy', statusId, chance: 0.5, durationMs: 100 }, { type: 'CLEANSE' }, { type: 'RESTORE_MP', flat: 10 }],
      }],
    }));
    combatSkills.set(toggle, CombatSkillSchema.parse({ id: toggle, kind: 'toggle', requiresShield: true, requiredWeaponTypes: ['sword'], levels: [{ level: 1, toggleStatusId: statusId, mpCost: 2, hpCost: 3, castTimeMs: 200, cooldownMs: 300 }] }));
    combatSkills.set(passive, CombatSkillSchema.parse({ id: passive, kind: 'passive', requiresShield: true, levels: [{ level: 1, passiveModifiers: [modifier], mpCost: 1 }] }));
    const items = withEntry(registry.items, axe, { ...registry.items.get(axe)!, modifiers: [{ ...modifier, scope: action, condition: { type: 'SHIELD_EQUIPPED' } }, { stat: 'hpRegen', op: 'flat', value: 1 }] });
    const statuses = new Map([[statusId, StatusEffectSchema.parse({ id: statusId, category: 'debuff', stackGroup: 'burn', stackOrder: 1 })]]);
    const jobs = withEntry(registry.jobs, warrior, { ...registry.jobs.get(warrior)!, learnableSkills: [{ skillId: passive, skillLevel: 1, requiredLevel: 1, spCost: 10, goldCost: 0, autoLearn: false }] });
    expect(validateGameDataIntegrity({ ...registry, combatSkills, items, statuses, jobs }, locales).errors).toEqual(expect.arrayContaining([
      `${attack}: unsupported customHandler test:handler:burn`, `${axe}: unsupported modifier.scope ${action}`,
      `${monster}: monster skill cannot require a weapon ${attack}`, `${toggle}: invalid toggleStatusId ${statusId}`,
      `${toggle}: invalid requiredWeaponTypes for toggle`, `${toggle}: invalid mpCost for toggle`, `${toggle}: invalid hpCost for toggle`,
      `${toggle}: invalid castTimeMs for toggle`, `${toggle}: invalid cooldownMs for toggle`, `${passive}: invalid mpCost for passive`,
      `${monster}: monster skill cannot require a shield ${attack}`, `${toggle}: invalid requiresShield for toggle`, `${passive}: invalid requiresShield for passive`,
    ]));
  });

  it('allows valid potion effects, shots and crafting charges and checks their status references', () => {
    const { registry, locales } = createSampleFixture();
    const shot = 'test:item:shot';
    const items = withEntry(registry.items, potion, ItemSchema.parse({ id: potion, category: 'consumable', sellPrice: 1, consumableEffect: { restoreMp: 1, cleanseDebuffs: 1, applyStatusId: statusId, statusDurationMs: 100, cooldownMs: 100 } }));
    items.set(shot, ItemSchema.parse({ id: shot, category: 'soulshot', sellPrice: 1, grade: 'NG', shotPower: { damageMult: 2 } }));
    const craftingRecipes = withEntry(registry.craftingRecipes, recipe, { ...registry.craftingRecipes.get(recipe)!, goldCost: 1 });
    const extended = { ...registry, items, craftingRecipes };
    const localized = { ...locales, entities: { ...locales.entities, [shot]: text, [statusId]: text } };
    expect(validateGameDataIntegrity(extended, localized).errors).toEqual([`${potion}: missing applyStatusId ${statusId}`]);
    const status = (category: 'buff' | 'toggle') => new Map([[statusId, StatusEffectSchema.parse({ id: statusId, category, stackGroup: 'test', stackOrder: 1 })]]);
    expect(validateGameDataIntegrity({ ...extended, statuses: status('buff') }, localized).errors).toEqual([]);
    const combatSkills = withEntry(registry.combatSkills, attack, CombatSkillSchema.parse({ id: attack, kind: 'active', levels: [
      { level: 1, effects: [{ type: 'APPLY_STATUS', target: 'self', statusId, chance: 1, durationMs: 100 }] },
    ] }));
    expect(validateGameDataIntegrity({ ...extended, combatSkills, statuses: status('toggle') }, localized).errors).toEqual([
      `${potion}: invalid consumable applyStatusId ${statusId}`, `${attack}: invalid APPLY_STATUS ${statusId}`,
    ]);
  });

  it('accepts implemented sets, certifications, quests, shops and configuration-only combat effects', () => {
    const { registry, locales } = createSampleFixture();
    const shieldId = 'test:item:shield';
    const armorId = 'test:item:armor';
    const toggleId = 'test:status:focus';
    const items = withEntry(registry.items, armorId, ItemSchema.parse({ id: armorId, category: 'armor', equipSlot: 'chest', armorType: 'heavy', grade: 'NG', armorSetId: setId, sellPrice: 1 }));
    items.set(shieldId, ItemSchema.parse({ id: shieldId, category: 'armor', equipSlot: 'shield', armorType: 'shield', grade: 'NG', sellPrice: 1 }));
    const armorSets = new Map([[setId, ArmorSetSchema.parse({ id: setId, grade: 'NG', requiredItemIds: [axe, armorId], optionalShieldId: shieldId,
      setModifiers: [{ stat: 'hpRegen', op: 'flat', value: 1, condition: { type: 'ARMOR_TYPE', armorType: 'heavy' } }],
      shieldModifiers: [{ stat: 'stunResist', op: 'flat', value: 0.3, condition: { type: 'SHIELD_EQUIPPED' } }],
    })]]);
    const statuses = new Map([
      [statusId, StatusEffectSchema.parse({ id: statusId, category: 'buff', stackGroup: 'burn', stackOrder: 1 })],
      [toggleId, StatusEffectSchema.parse({ id: toggleId, category: 'toggle', stackGroup: 'focus', stackOrder: 1, tickIntervalMs: 100, mpDrainPerTick: 1 })],
    ]);
    const combatSkills = new Map(registry.combatSkills);
    const shieldStrike = 'test:cskill:shield_strike';
    combatSkills.set(shieldStrike, CombatSkillSchema.parse({
      id: shieldStrike, kind: 'active', requiresShield: true, levels: [{ level: 1, effects: [strike] }],
    }));
    for (const kind of ['buff', 'song', 'dance', 'toggle'] as const) {
      const id = `test:cskill:${kind}`;
      const fields = kind === 'toggle' ? { toggleStatusId: toggleId } : {
        mpCost: 1, hpCost: 1, castTimeMs: 100, effects: [
          { ...strike, ignoreShield: true }, { type: 'CLEANSE' }, { type: 'RESTORE_MP', flat: 1 },
          { type: 'APPLY_STATUS', target: 'self', statusId, chance: 1, durationMs: 100 },
        ],
      };
      combatSkills.set(id, CombatSkillSchema.parse({ id, kind, levels: [{ level: 1, ...fields }] }));
    }
    const jobs = withEntry(registry.jobs, warrior, { ...registry.jobs.get(warrior)!, learnableSkills: [{ skillId: passive, skillLevel: 1, requiredLevel: 1, spCost: 10, goldCost: 2, autoLearn: false }] });
    const quests = new Map([[questId, QuestSchema.parse(rawQuest)]]);
    const shops = new Map([[shopId, ShopSchema.parse({ id: shopId, category: 'general', listings: [{ itemId: axe, buyPrice: 2 }] })]]);
    const subclassCertifications = new Map([[certId, SubclassCertificationSchema.parse(rawCert)]]);
    const entities = { ...locales.entities, ...Object.fromEntries([shieldId, armorId, setId, statusId, toggleId, questId, shopId, certId, ...combatSkills.keys()].map((id) => [id, text])) };
    expect(validateGameDataIntegrity({ ...registry, items, armorSets, statuses, combatSkills, jobs, quests, shops, subclassCertifications }, { ...locales, entities })).toEqual({ valid: true, errors: [] });
  });

  it('allows only nonempty sets of unique certification tiers', () => {
    expect(SubclassCertificationSchema.parse(rawCert).allowedSubclassLevels).toEqual([65, 70]);
    expect(() => SubclassCertificationSchema.parse({ ...rawCert, allowedSubclassLevels: [65, 65] })).toThrow('tiers must be unique');
    for (const allowedSubclassLevels of [[], [60]]) {
      expect(SubclassCertificationSchema.safeParse({ ...rawCert, allowedSubclassLevels }).success).toBe(false);
    }
  });

  it('requires targeted cleanse groups to be unique and to contain a cleanseable debuff', () => {
    const { registry, locales } = createSampleFixture();
    const statuses = new Map([
      [statusId, StatusEffectSchema.parse({ id: statusId, category: 'debuff', stackGroup: 'burn', stackOrder: 1 })],
      ['test:status:might', StatusEffectSchema.parse({ id: 'test:status:might', category: 'buff', stackGroup: 'might', stackOrder: 1 })],
      ['test:status:hex', StatusEffectSchema.parse({ id: 'test:status:hex', category: 'debuff', stackGroup: 'hex', stackOrder: 1, cleanseable: false })],
    ]);
    const localized = { ...locales, entities: { ...locales.entities, ...Object.fromEntries([...statuses.keys()].map((id) => [id, text])) } };
    const cleanse = (stackGroups: string[]) => ({
      id: attack, kind: 'active', levels: [{ level: 1, effects: [{ type: 'CLEANSE', stackGroups }] }],
    });
    expect(() => CombatSkillSchema.parse(cleanse(['burn', ' burn ']))).toThrow('stack groups must be unique');
    for (const stackGroups of [[], [' ']]) {
      expect(CombatSkillSchema.safeParse(cleanse(stackGroups)).success).toBe(false);
    }
    const validate = (stackGroups: string[]) => validateGameDataIntegrity({
      ...registry, statuses, combatSkills: withEntry(registry.combatSkills, attack, CombatSkillSchema.parse(cleanse(stackGroups))),
    }, localized);
    expect(validate([' burn '])).toEqual({ valid: true, errors: [] });
    expect(validate(['burn', 'missing', 'might', 'hex']).errors).toEqual(
      ['missing', 'might', 'hex'].map((group) => `${attack}: CLEANSE stackGroup has no cleanseable debuff ${group}`),
    );
  });

  it('accepts max-HP healing only within (0, 1] and without damage-based healing', () => {
    const skillWithHeal = (fields: { maxHpPct: number; ratioOfDamage?: number }) => ({
      id: attack, kind: 'active', levels: [{ level: 1, effects: [{ type: 'HEAL_SELF', ...fields }] }],
    });
    const skill = CombatSkillSchema.parse(skillWithHeal({ maxHpPct: 1 }));
    expect(skill.requiresShield).toBe(false);
    expect(skill.levels[0].effects).toEqual([{ type: 'HEAL_SELF', maxHpPct: 1 }]);
    expect(() => CombatSkillSchema.parse(skillWithHeal({ maxHpPct: 0.25, ratioOfDamage: 0.5 }))).toThrow('not both');
    for (const maxHpPct of [0, -0.25, 1.01, Infinity]) {
      expect(CombatSkillSchema.safeParse(skillWithHeal({ maxHpPct })).success).toBe(false);
    }
  });

  it('enforces equipment, consumable, starter, skill level and quest schema invariants', () => {
    expect(() => ItemSchema.parse({ id: potion, category: 'consumable', sellPrice: 1, consumableEffect: {} })).toThrow('at least one effect');
    expect(() => ItemSchema.parse({ id: axe, category: 'weapon', sellPrice: 1, equipSlot: 'weapon' })).toThrow(/weaponType[\s\S]*grade/);
    expect(() => ItemSchema.parse({ id: axe, category: 'weapon', sellPrice: 1, equipSlot: 'weapon', grade: 'NG', weaponType: 'two_hand_sword' })).toThrow('both weapon and shield');
    const { registry } = createSampleFixture();
    expect(() => JobSchema.parse({ ...registry.jobs.get(novice), basePrimaryStats: undefined })).toThrow('require basePrimaryStats');
    expect(() => CombatSkillSchema.parse({ id: attack, kind: 'active', levels: [{ level: 2, effects: [strike] }] })).toThrow('contiguous');
    expect(() => QuestSchema.parse({ ...rawQuest, repeatable: true })).toThrow('Only bounty quests can repeat');
  });

  it('rejects inverted and unsafe RNG ranges in schemas, registry creation and integrity validation', () => {
    const pack = samplePack();
    const limit = Number.MAX_SAFE_INTEGER;
    const { registry, locales } = createGameDataRegistry(pack);
    const goldRange = (min: number, max: number) => ({ ...pack.monsters[0]!, goldRange: [min, max] });
    const dropRange = (minQty: number, maxQty: number) => ({
      ...pack.dropTables[0]!, entries: [{ ...pack.dropTables[0]!.entries[0]!, minQty, maxQty }],
    });
    for (const [min, max, error] of [[0, limit, 'goldRange span'], [2, 1, 'Inverted goldRange']] as const) {
      const invalid = goldRange(min, max);
      expect(() => MonsterSchema.parse(invalid)).toThrow(error);
      expect(() => createGameDataRegistry({ ...pack, monsters: [invalid] })).toThrow(error);
    }
    for (const [min, max, error] of [[0, limit, 'Drop quantity span'], [2, 1, 'minQty exceeds maxQty']] as const) {
      const invalid = dropRange(min, max);
      expect(() => DropTableSchema.parse(invalid)).toThrow(error);
      expect(() => createGameDataRegistry({ ...pack, dropTables: [invalid] })).toThrow(error);
    }
    expect(DropTableSchema.safeParse(dropRange(1, limit + 1)).success).toBe(false);
    const validMonster = MonsterSchema.parse(goldRange(0, limit - 1));
    const validDrop = DropTableSchema.parse(dropRange(1, limit));
    const valid = createGameDataRegistry({ ...pack, monsters: [validMonster], dropTables: [validDrop] });
    expect(validateGameDataIntegrity(valid.registry, valid.locales)).toEqual({ valid: true, errors: [] });

    expect(validateGameDataIntegrity({
      ...registry,
      monsters: withEntry(registry.monsters, monster, { ...validMonster, goldRange: [0, limit] }),
      dropTables: withEntry(registry.dropTables, validDrop.id, {
        ...validDrop, entries: [{ ...validDrop.entries[0], minQty: 0 }],
      }),
    }, locales).errors).toEqual([
      `${validDrop.id}: drop quantity span must be a safe integer`,
      `${monster}: goldRange span must be a safe integer`,
    ]);
  });

  it('rejects item fields outside their allowed categories, including equipment fields on materials', () => {
    const material = { id: ore, category: 'material', sellPrice: 1 };
    const fields = {
      equipSlot: 'weapon', occupiesSlots: ['weapon'], modifiers: [], weaponType: 'sword', armorType: 'heavy',
      armorSetId: setId, consumableEffect: { healHp: 1 }, shotPower: { damageMult: 2 }, grade: 'NG',
    };
    for (const [field, value] of Object.entries(fields)) {
      const result = ItemSchema.safeParse({ ...material, [field]: value });
      expect(result.error?.issues).toContainEqual(expect.objectContaining({ path: [field], message: expect.stringContaining('only allowed') }));
    }
    const ring = { ...material, category: 'jewelry', equipSlot: 'ring', grade: 'NG', armorType: 'jewelry', modifiers: [modifier] };
    expect(ItemSchema.safeParse(ring).success).toBe(true);
    expect(() => ItemSchema.parse({ ...ring, armorSetId: setId })).toThrow('armorSetId is only allowed on armor');
    expect(() => ItemSchema.parse({ ...ring, weaponType: 'sword' })).toThrow('weaponType is only allowed on weapons');
    const shot = { ...material, category: 'soulshot', grade: 'NG', shotPower: fields.shotPower };
    expect(ItemSchema.safeParse(shot).success).toBe(true);
    expect(() => ItemSchema.parse({ ...shot, equipSlot: 'weapon' })).toThrow('equipSlot is only allowed on equipment');
  });
});

it('rejects duplicate objective IDs and ambiguous legacy progress mappings', () => {
  const obj = { ...rawQuest.objectives[0]!, legacyIndex: 0 };
  const other = { ...obj, id: 'test:objective:second' };
  expect(() => QuestSchema.parse({ ...rawQuest, objectives: [obj, { ...obj, legacyIndex: 1 }] })).toThrow('duplicate objective ID');
  expect(() => QuestSchema.parse({ ...rawQuest, objectives: [obj, other] })).toThrow('Invalid legacy objective index');
  expect(() => QuestSchema.parse({ ...rawQuest, objectives: [obj, { ...other, legacyIndex: undefined }] })).toThrow('Incomplete legacy');
  for (const quest of loadCoreGameData().registry.quests.values()) {
    expect(quest.objectives.every((goal) => goal.legacyIndex !== undefined)).toBe(true);
  }
});
