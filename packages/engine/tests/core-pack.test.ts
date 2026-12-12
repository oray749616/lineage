import { expect, it } from 'bun:test';
import { deserializeSave, GameEngine, serializeSave, xpForLevel } from '@lineage/engine';
import type { EngineState, GameEvent } from '@lineage/engine';
import { DropTableSchema, ItemSchema, loadCoreGameData, MonsterSchema, ZoneSchema } from '@lineage/game-data';

const { registry } = loadCoreGameData();
const metadata = { revision: 1, updatedAt: 0, characterName: '测试', gameVersion: '0.2.0' };
const promotionPaths = [
  ['human', 'human_fighter', 'warrior', 'gladiator', 'duelist'],
  ['human', 'human_mystic', 'wizard', 'sorcerer', 'archmage'],
  ['elf', 'elven_fighter', 'elven_knight', 'swordsinger', 'sword_muse'],
  ['elf', 'elven_mystic', 'elven_wizard', 'elemental_summoner', 'elemental_master'],
  ['dark_elf', 'dark_elf_fighter', 'assassin', 'abyss_walker', 'ghost_hunter'],
  ['dark_elf', 'dark_elf_mystic', 'shillien_oracle', 'shillien_elder', 'shillien_saint'],
  ['dwarf', 'dwarven_fighter', 'artisan', 'warsmith', 'maestro'],
] as const;

// 跳过反复刷级，只注入门槛 XP；试炼的击杀、印记和完成记录均由真实命令产生。
function atLevel(engine: GameEngine, slotIndex: number, level: number): GameEngine {
  const state = engine.exportState();
  state.classSlots[slotIndex]!.xp = xpForLevel(level);
  return GameEngine.fromState(state, registry);
}

function completeTransferTrial(character: GameEngine, tier: 1 | 2): GameEngine {
  // 只准备普通武器和补给，不注入任务进度、印记或击杀。
  const state = character.exportState();
  const potion = 'core:item:medium_hp_potion';
  state.equipment.weapon = 'core:item:short_sword';
  state.bank[potion] = 50;
  const engine = GameEngine.fromState(state, registry);
  expect(engine.dispatch({ type: 'SET_AUTO_HP_POTION', itemId: potion, thresholdPct: 0.75 }).ok).toBe(true);

  const source = engine.getUiSnapshot().activeJobId.slice('core:job:'.length);
  const questId = `core:quest:transfer_t${tier}_${source}`;
  const objectives = registry.quests.get(questId)!.objectives;
  const kill = objectives.find((o) => o.type === 'KILL_MONSTER')!;
  const mark = objectives.find((o) => o.type === 'COLLECT_ITEM')!;
  const turnIn = { type: 'TURN_IN_QUEST', questId } as const;
  expect(engine.dispatch({ type: 'ACCEPT_QUEST', questId }).events).toContainEqual({ type: 'QUEST_ACCEPTED', questId });
  expect(engine.getQuestSnapshot().active[questId]!.progress).toEqual([0, 0]);
  expect(engine.dispatch(turnIn)).toMatchObject({ ok: false, code: 'QUEST_INCOMPLETE' });
  expect(engine.dispatch({ type: 'START_COMBAT', monsterId: kill.monsterId }).ok).toBe(true);

  let kills = 0, marks = 0;
  for (let batch = 0; batch < 60 && (kills < kill.qty || marks < mark.qty); batch++) {
    const summary = engine.fastForward(5000);
    expect(summary.playerDefeated).toBe(false);
    kills += summary.monstersDefeated[kill.monsterId] ?? 0;
    marks += summary.itemsGained[mark.itemId] ?? 0;
  }
  expect(kills).toBeGreaterThanOrEqual(kill.qty);
  expect(marks).toBeGreaterThanOrEqual(mark.qty);
  expect(engine.getQuestSnapshot().active[questId]!.progress).toEqual(objectives.map((o) => o.qty));
  expect(engine.dispatch({ type: 'STOP_ACTION' }).ok).toBe(true);
  const { events } = engine.dispatch(turnIn);
  expect(events).toContainEqual({ type: 'ITEM_REMOVED', itemId: mark.itemId, quantity: mark.qty });
  expect(events).toContainEqual({ type: 'QUEST_COMPLETED', questId });
  expect(engine.getQuestSnapshot().completed[questId]).toBe(1);
  return engine;
}

for (const [race, starter, first, second, third] of promotionPaths) {
  it(`creates and promotes the core ${starter} through all tiers`, () => {
    const raceId = `core:race:${race}`;
    const starterJobId = `core:job:${starter}`;
    let engine = new GameEngine(registry, { raceId, starterJobId });
    const { primaryStats } = engine.getUiSnapshot();
    expect(engine.getUiSnapshot()).toMatchObject({ raceId, activeJobId: starterJobId, characterLevel: 1 });

    const history = [starterJobId];
    for (const [tier, level, target] of [[1, 20, first], [2, 40, second], [3, 76, third]] as const) {
      const targetJobId = `core:job:${target}`;
      const promotion = { type: 'PROMOTE_JOB', targetJobId } as const;
      if (tier !== 3) {
        // 等级足够但未交任务不可转；试炼可在转职等级前一级接取。
        expect(atLevel(engine, 0, level).dispatch(promotion)).toMatchObject({ ok: false, code: 'JOB_LOCKED' });
        engine = completeTransferTrial(atLevel(engine, 0, level - 1), tier);
      }
      // 击杀可能已使角色升级；在保留真实完成记录的副本上独立检查等级门槛。
      expect(atLevel(engine, 0, level - 1).dispatch(promotion)).toMatchObject({ ok: false, code: 'JOB_LOCKED' });
      engine = atLevel(engine, 0, level);
      expect(engine.dispatch(promotion).ok).toBe(true);
      history.push(targetJobId);
      expect(engine.getUiSnapshot()).toMatchObject({ activeJobId: targetJobId, characterLevel: level, primaryStats });
      expect(engine.exportState().classSlots[0]!.jobHistory).toEqual(history);
    }
  });
}

it('adds a cross-race core subclass at 75 and persists both basic ranks and a master certification', () => {
  const raceId = 'core:race:human';
  const starterJobId = 'core:job:human_fighter';
  let engine = new GameEngine(registry, { raceId, starterJobId });
  const add = { type: 'ADD_SUBCLASS', starterJobId: 'core:job:elven_fighter' } as const;
  engine = atLevel(engine, 0, 74);
  expect(engine.dispatch(add)).toMatchObject({ ok: false, code: 'LEVEL_REQUIRED' });
  engine = atLevel(engine, 0, 75);
  expect(engine.dispatch(add).events).toContainEqual({ type: 'SUBCLASS_ADDED', slotIndex: 1, jobId: add.starterJobId });
  expect(engine.exportState().classSlots[1]).toMatchObject({ jobId: add.starterJobId, xp: xpForLevel(40) });

  expect(engine.dispatch({ type: 'SWITCH_CLASS_SLOT', slotIndex: 1 }).ok).toBe(true);
  for (const [tier, target] of [[1, 'elven_knight'], [2, 'swordsinger']] as const) {
    expect(engine.dispatch(promote(target))).toMatchObject({ ok: false, code: 'JOB_LOCKED' });
    engine = completeTransferTrial(engine, tier);
    expect(engine.dispatch(promote(target)).ok).toBe(true);
  }
  expect(engine.getUiSnapshot()).toMatchObject({ raceId, activeJobId: 'core:job:swordsinger' });
  expect(engine.dispatch({ type: 'SWITCH_CLASS_SLOT', slotIndex: 0 }).ok).toBe(true);
  const basePAtk = engine.getUiSnapshot().derivedStats.pAtk;
  const novice = 'core:cert:novice_attack';
  const master = 'core:cert:master_attack';
  for (const [tier, certificationId, bonus] of [[65, novice, 2], [70, novice, 4], [75, master, 9]] as const) {
    const claim = { type: 'CLAIM_CERTIFICATION', subclassSlotIndex: 1, tier, certificationId } as const;
    expect(engine.dispatch(claim)).toMatchObject({ ok: false, code: 'LEVEL_REQUIRED' });
    engine = atLevel(engine, 1, tier);
    expect(engine.dispatch(claim).events).toContainEqual({ type: 'CERTIFICATION_CLAIMED', subclassSlotIndex: 1, tier, certificationId });
    expect(engine.getUiSnapshot().derivedStats.pAtk).toBeCloseTo(basePAtk + bonus);
  }
  expect(engine.exportState().classSlots[1]!.claimedCertifications).toEqual({ 65: novice, 70: novice, 75: master });

  const save = serializeSave(engine, metadata);
  const restored = deserializeSave(JSON.parse(JSON.stringify(save)), registry);
  expect(restored.exportState()).toEqual(engine.exportState());
  expect(restored.getUiSnapshot()).toEqual(engine.getUiSnapshot());
});

const skill = (slug: string) => `core:cskill:${slug}`;
const job = (slug: string) => `core:job:${slug}`;
const learn = (skillId: string) => ({ type: 'LEARN_SKILL', skillId } as const);
const bar = (...skillIds: string[]) => ({ type: 'SET_SKILL_BAR', skillIds } as const);
const toggle = (skillId: string, enabled: boolean) => ({ type: 'TOGGLE_SKILL', skillId, enabled } as const);
const promote = (slug: string) => ({ type: 'PROMOTE_JOB', targetJobId: job(slug) } as const);
const monsterId = 'core:monster:training_target';
const shieldId = 'core:item:training_shield';
const heavyChestId = 'core:item:training_heavy_chest';
const zoneId = 'core:zone:training_ground';
const dropId = 'core:drop:training_empty';
const start = { type: 'START_COMBAT', monsterId } as const;
const soulshotId = 'core:item:training_soulshot';
const spiritshotId = 'core:item:training_spiritshot';
const trainingWeapon = (type: string) => `core:item:training_${type}`;

// 技能行为隔离夹具：以慢速目标和无修饰符装备排除正式怪物、掉落与套装对断言的干扰。
const combatRegistry = {
  ...registry,
  items: new Map([
    [shieldId, ItemSchema.parse({ id: shieldId, category: 'armor', equipSlot: 'shield', armorType: 'shield', grade: 'NG', sellPrice: 1 })],
    [heavyChestId, ItemSchema.parse({ id: heavyChestId, category: 'armor', equipSlot: 'chest', armorType: 'heavy', grade: 'NG', sellPrice: 1 })],
    ...['blunt', 'bow', 'sword'].map((weaponType) => [trainingWeapon(weaponType), ItemSchema.parse({
      id: trainingWeapon(weaponType), category: 'weapon', equipSlot: 'weapon', grade: 'NG', weaponType, sellPrice: 1,
      ...(weaponType === 'bow' && { occupiesSlots: ['weapon', 'shield'] }),
    })] as const),
    [soulshotId, ItemSchema.parse({ id: soulshotId, category: 'soulshot', grade: 'NG', sellPrice: 1, shotPower: { damageMult: 2 } })],
    [spiritshotId, ItemSchema.parse({ id: spiritshotId, category: 'spiritshot', grade: 'NG', sellPrice: 1,
      shotPower: { damageMult: 2, castSpdAddPct: 0.5 } })],
  ]),
  zones: new Map([[zoneId, ZoneSchema.parse({ id: zoneId, recommendedLevel: 1 })]]),
  dropTables: new Map([[dropId, DropTableSchema.parse({ id: dropId, rolls: 1, entries: [{ itemId: null, weight: 1, minQty: 1, maxQty: 1 }] })]]),
  monsters: new Map([[monsterId, MonsterSchema.parse({
    id: monsterId, zoneId, dropTableId: dropId, combatLevel: 1,
    primaryStats: { str: 20, dex: 20, con: 20, int: 20, wit: 20, men: 20 },
    stats: { maxHp: 2000, maxMp: 100, pAtk: 1, mAtk: 1, pDef: 1, mDef: 1, atkSpd: 50, castSpd: 50 },
    skills: [{ skillId: skill('energy_bolt'), weight: 1 }],
    xpReward: 1, spReward: 1, goldRange: [0, 0],
  })]]),
};

function combatCharacter(starter: string, first: string, level: number, setup?: (state: EngineState) => void): GameEngine {
  const state = new GameEngine(combatRegistry, { starterJobId: job(starter), seed: 1 }).exportState();
  Object.assign(state.classSlots[0]!, { xp: xpForLevel(level), sp: 999 });
  // 慢速假人不掉转职印记；此处只测试晋升后的正式技能，任务链由上面的核心包用例覆盖。
  state.quests.completed[`core:quest:transfer_t1_${starter}`] = 1;
  setup?.(state);
  const engine = GameEngine.fromState(state, combatRegistry);
  expect(engine.dispatch(promote(first)).ok).toBe(true);
  return engine;
}

function playerHits(events: GameEvent[]) {
  return events.filter((event): event is Extract<GameEvent, { type: 'COMBAT_ATTACK' }> =>
    event.type === 'COMBAT_ATTACK' && event.attacker === 'player');
}

it('locks Warsmith on a dwarf subclass and on load, but allows the same main-class promotion', () => {
  const dwarf = job('dwarven_fighter');
  let subclass = atLevel(new GameEngine(registry, { starterJobId: job('human_fighter') }), 0, 75);
  expect(subclass.dispatch({ type: 'ADD_SUBCLASS', starterJobId: dwarf }).ok).toBe(true);
  expect(subclass.dispatch({ type: 'SWITCH_CLASS_SLOT', slotIndex: 1 }).ok).toBe(true);
  subclass = completeTransferTrial(subclass, 1);
  expect(subclass.dispatch(promote('artisan')).ok).toBe(true);
  subclass = completeTransferTrial(subclass, 2);
  const before = subclass.exportState();
  expect(subclass.dispatch(promote('warsmith'))).toEqual({ ok: false, code: 'JOB_LOCKED', events: [] });
  expect(subclass.exportState()).toEqual(before);

  // 旧版本可能已经把受限职业写进副职槽，甚至晋升为更高阶职业。
  const oldSlot = before.classSlots[1]!;
  oldSlot.jobId = job('warsmith');
  oldSlot.jobHistory.push(oldSlot.jobId);
  expect(() => GameEngine.fromState(before, registry)).toThrow('Invalid save reference classSlots.jobHistory: core:job:warsmith');
  oldSlot.jobId = job('maestro');
  oldSlot.jobHistory.push(oldSlot.jobId);
  oldSlot.xp = xpForLevel(76);
  const jobs = new Map(registry.jobs).set(oldSlot.jobId, { ...registry.jobs.get(oldSlot.jobId)!, canBeSubclass: true });
  expect(() => GameEngine.fromState(before, { ...registry, jobs })).toThrow('Invalid save reference classSlots.jobHistory: core:job:warsmith');

  let main = atLevel(new GameEngine(registry, { starterJobId: dwarf }), 0, 40);
  main = completeTransferTrial(main, 1);
  expect(main.dispatch(promote('artisan')).ok).toBe(true);
  main = completeTransferTrial(main, 2);
  expect(main.dispatch(promote('warsmith')).ok).toBe(true);
  const restored = deserializeSave(serializeSave(main, metadata), registry);
  expect(restored.getUiSnapshot().activeJobId).toBe(job('warsmith'));
});

it.each([
  ['human_fighter', 'warrior', 20, 'stun_attack', 'blunt'],
  ['human_fighter', 'rogue', 36, 'stunning_shot', 'bow'],
  ['dark_elf_fighter', 'assassin', 24, 'sting', 'sword'],
] as const)('core %s → %s at level %i uses only soulshots for %s with a %s', (starter, first, level, attack, weaponType) => {
  const engine = combatCharacter(starter, first, level, (state) => {
    state.equipment.weapon = trainingWeapon(weaponType);
    state.bank = { [soulshotId]: 3, [spiritshotId]: 3 };
  });
  const skillId = skill(attack);
  expect(engine.dispatch(learn(skillId)).ok).toBe(true);
  expect(engine.dispatch(bar(skillId)).ok).toBe(true);
  expect(engine.dispatch(start).ok).toBe(true);
  const unboosted = engine.getUiSnapshot().combat.playerActionIntervalMs;
  expect(engine.dispatch({ type: 'SET_AUTO_SHOTS', soulshotItemId: soulshotId, spiritshotItemId: spiritshotId }).ok).toBe(true);
  expect(engine.getUiSnapshot().combat.playerActionIntervalMs).toBe(unboosted);

  const readyAt = Math.ceil(unboosted / 100) * 100;
  expect(playerHits(engine.step(readyAt - 100))).toEqual([]);
  expect(playerHits(engine.step(100))).toEqual([expect.objectContaining({ skillId, damageType: 'physical', shotUsed: soulshotId })]);
  expect(engine.getInventorySnapshot().bank).toEqual({ [soulshotId]: 2, [spiritshotId]: 3 });
});

it('accelerates a pure core status spell and consumes only its spiritshot', () => {
  const engine = combatCharacter('human_mystic', 'wizard', 25, (state) => {
    state.equipment.weapon = trainingWeapon('sword');
    state.bank = { [soulshotId]: 3, [spiritshotId]: 3 };
  });
  const sleep = skill('sleep');
  expect(engine.dispatch(learn(sleep)).ok).toBe(true);
  expect(engine.dispatch(bar(sleep)).ok).toBe(true);
  expect(engine.dispatch(start).ok).toBe(true);
  const unboosted = engine.getUiSnapshot().combat.playerActionIntervalMs;
  expect(engine.dispatch({ type: 'SET_AUTO_SHOTS', soulshotItemId: soulshotId, spiritshotItemId: spiritshotId }).ok).toBe(true);
  const boosted = engine.getUiSnapshot().combat.playerActionIntervalMs;
  expect(boosted).toBeLessThan(unboosted);
  const readyAt = Math.ceil(boosted / 100) * 100;
  expect(readyAt).toBeLessThan(unboosted);
  expect(engine.step(readyAt - 100)).toEqual([]);
  expect(engine.step(100)).toContainEqual({ type: 'ITEM_REMOVED', itemId: spiritshotId, quantity: 1 });
  expect(engine.exportState().combat.playerCooldowns[sleep]).toBeGreaterThan(0);
  expect(engine.getInventorySnapshot().bank).toEqual({ [soulshotId]: 3, [spiritshotId]: 2 });
});

it('auto-learns initial mystic skills and purchases consecutive ranks across promotion', () => {
  const heal = skill('heal');
  const selfHeal = skill('self_heal');
  const starter = new GameEngine(registry, { starterJobId: job('human_mystic') });
  expect(starter.exportState().classSlots[0]?.learnedSkills[selfHeal]).toBe(1);
  expect(starter.dispatch(learn(heal))).toMatchObject({ ok: false, code: 'LEVEL_REQUIRED' });

  const state = starter.exportState();
  state.classSlots[0]!.xp = xpForLevel(19);
  let engine = GameEngine.fromState(state, registry);
  expect(engine.dispatch(learn(heal))).toMatchObject({ ok: false, code: 'INSUFFICIENT_SP' });
  state.classSlots[0]!.sp = 200;
  engine = GameEngine.fromState(state, registry);
  for (const level of [1, 2, 3, 4, 5, 6]) {
    expect(engine.dispatch(learn(heal)).events).toContainEqual({ type: 'SKILL_LEARNED', skillId: heal, level, slotIndex: 0 });
  }
  expect(engine.dispatch(learn(heal))).toMatchObject({ ok: false, code: 'SKILL_NOT_LEARNABLE' });
  engine = completeTransferTrial(atLevel(engine, 0, 20), 1);
  expect(engine.dispatch(promote('cleric')).ok).toBe(true);
  const spBeforeRank7 = engine.getUiSnapshot().sp;
  expect(engine.dispatch(learn(heal)).events).toContainEqual({ type: 'SKILL_LEARNED', skillId: heal, level: 7, slotIndex: 0 });
  expect(engine.getUiSnapshot().sp).toBeLessThan(spBeforeRank7);
});

it('casts a prepared core attack in skill bar order', () => {
  const engine = combatCharacter('human_mystic', 'wizard', 20);
  const bolt = skill('energy_bolt');
  const burn = skill('mind_burn');
  expect(engine.dispatch(learn(bolt)).ok).toBe(true);
  expect(engine.dispatch(learn(burn)).ok).toBe(true);
  expect(engine.dispatch(bar(burn, bolt)).ok).toBe(true);
  expect(engine.dispatch(start).ok).toBe(true);
  const hits = playerHits(engine.step(1800));
  expect(hits.map((hit) => [hit.skillId, hit.damageType])).toEqual([[burn, 'magic'], [bolt, 'magic']]);
  for (const { damage } of hits) expect(damage).toBeGreaterThan(0);
});

for (const starterJob of ['human_mystic', 'elven_mystic', 'dark_elf_mystic']) {
  it(`${starterJob} automatically learns and casts Wind Strike at level 1`, () => {
    const engine = new GameEngine(combatRegistry, { starterJobId: job(starterJob) });
    const windStrike = skill('wind_strike');
    expect(engine.exportState().classSlots[0]?.learnedSkills[windStrike]).toBe(1);
    expect(engine.exportState().classSlots[0]?.sp).toBe(0);
    expect(engine.dispatch(start).ok).toBe(true);
    const hits = playerHits(engine.step(900));
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ skillId: windStrike, damageType: 'magic' });
    expect(hits[0]!.damage).toBeGreaterThan(0);
  });
}

for (const [first, spells] of [
  ['elven_wizard', ['aqua_swirl', 'solar_flare']],
  ['oracle', ['ice_bolt', 'wind_strike']],
] as const) {
  it(`core ${first} casts both new prepared magic attacks`, () => {
    const engine = combatCharacter('elven_mystic', first, 25);
    const skillIds = spells.map(skill);
    for (const skillId of skillIds) {
      if (!engine.exportState().classSlots[0]?.learnedSkills[skillId]) expect(engine.dispatch(learn(skillId)).ok).toBe(true);
    }
    expect(engine.dispatch(bar(...skillIds)).ok).toBe(true);
    expect(engine.dispatch(start).ok).toBe(true);
    const hits = playerHits(engine.step(1900));
    expect(hits.map((hit) => [hit.skillId, hit.damageType])).toEqual(skillIds.map((id) => [id, 'magic']));
    for (const { damage } of hits) expect(damage).toBeGreaterThan(0);
  });
}

it('updates a running core toggle on upgrade and preserves its drain remainder through a save', () => {
  const engine = combatCharacter('human_fighter', 'warrior', 24, (state) => {
    state.combat.playerMp = 999; // 读档钳制到当前等级上限，避免自然回蓝干扰耗蓝断言。
  });
  const stance = skill('vicious_stance');
  const baseCrit = engine.getUiSnapshot().derivedStats.critDamage;
  expect(engine.dispatch(learn(stance)).ok).toBe(true);
  expect(engine.dispatch(bar(stance))).toMatchObject({ ok: false, code: 'INVALID_SKILL_BAR' });
  expect(engine.dispatch(toggle(stance, true)).ok).toBe(true);
  const rank1 = engine.getUiSnapshot().derivedStats.critDamage;
  expect(rank1).toBeGreaterThan(baseCrit);
  expect(engine.dispatch(learn(stance)).ok).toBe(true);
  expect(engine.getUiSnapshot().derivedStats.critDamage).toBeGreaterThan(rank1);

  engine.step(2550);
  const restored = deserializeSave(JSON.parse(JSON.stringify(serializeSave(engine, metadata))), combatRegistry);
  expect(restored.exportState()).toEqual(engine.exportState());
  expect(restored.getUiSnapshot()).toEqual(engine.getUiSnapshot());
  const mp = restored.getUiSnapshot().combat.playerMp;
  expect(restored.step(450)).toEqual(engine.step(450));
  expect(restored.exportState()).toEqual(engine.exportState());
  expect(restored.getUiSnapshot().combat.playerMp).toBe(mp - 1);
  expect(restored.dispatch(toggle(stance, false)).ok).toBe(true);
  expect(restored.getUiSnapshot().derivedStats.critDamage).toBe(baseCrit);
  expect(restored.exportState().classSlots[0]?.activeToggles).toEqual([]);
});

it('requires a shield to cast core Shield Stun and activates Shield Mastery only while equipped', () => {
  const engine = combatCharacter('human_fighter', 'knight', 20, (state) => { state.bank[shieldId] = 1; });
  const stun = skill('shield_stun');
  expect(engine.dispatch(learn(stun)).ok).toBe(true);
  const basePDef = engine.getUiSnapshot().derivedStats.pDef;
  expect(engine.dispatch(learn(skill('shield_mastery'))).ok).toBe(true);
  expect(engine.getUiSnapshot().derivedStats.pDef).toBe(basePDef);
  expect(engine.dispatch(bar(stun)).ok).toBe(true);
  expect(engine.dispatch(start).ok).toBe(true);
  const unarmed = engine.step(2400);
  expect(playerHits(unarmed)[0]?.skillId).toBe('');
  expect(unarmed).not.toContainEqual(expect.objectContaining({ type: 'STATUS_APPLIED', target: 'monster' }));

  expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: shieldId, slot: 'shield' }).ok).toBe(true);
  expect(engine.getUiSnapshot().derivedStats.pDef).toBeGreaterThan(basePDef);
  expect(engine.step(1100)).toContainEqual(expect.objectContaining({ type: 'STATUS_APPLIED', target: 'monster', statusId: 'core:status:stun' }));
});

it('a core knight gains heavy armor mastery only with heavy armor and casts short-lived Ultimate Defense', () => {
  const engine = combatCharacter('elven_fighter', 'elven_knight', 20, (state) => { state.bank[heavyChestId] = 1; });
  const mastery = skill('knight_heavy_armor_mastery');
  const defense = skill('ultimate_defense');
  const base = engine.getUiSnapshot().derivedStats;
  expect(engine.dispatch(learn(mastery)).ok).toBe(true);
  expect(engine.getUiSnapshot().derivedStats.pDef).toBe(base.pDef);
  expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: heavyChestId, slot: 'chest' }).ok).toBe(true);
  const equipped = engine.getUiSnapshot().derivedStats;
  expect(equipped.pDef).toBeGreaterThan(base.pDef);

  expect(engine.dispatch(learn(defense)).ok).toBe(true);
  expect(engine.dispatch(bar(defense)).ok).toBe(true);
  expect(engine.dispatch(start).ok).toBe(true);
  expect(engine.step(1000)).toContainEqual({
    type: 'STATUS_APPLIED', target: 'player', statusId: 'core:status:ultimate_defense', durationMs: 8000, stacks: 1,
  });
  const buffed = engine.getUiSnapshot().derivedStats;
  expect(buffed.pDef).toBeCloseTo(equipped.pDef * 1.8);
  expect(buffed.mDef).toBeCloseTo(equipped.mDef * 1.8);
  expect(engine.step(8000)).toContainEqual({ type: 'STATUS_EXPIRED', target: 'player', statusId: 'core:status:ultimate_defense' });
  expect(engine.getUiSnapshot().derivedStats).toEqual(equipped);
  expect(engine.exportState().combat.playerCooldowns[defense]).toBeGreaterThanOrEqual(40000);
});

it('core Berserker Spirit improves both attacks and speeds in exchange for both defenses', () => {
  const engine = combatCharacter('human_mystic', 'cleric', 35);
  const spirit = skill('berserker_spirit');
  const base = engine.getUiSnapshot().derivedStats;
  expect(engine.dispatch(learn(spirit)).ok).toBe(true);
  expect(engine.dispatch(bar(spirit)).ok).toBe(true);
  expect(engine.dispatch(start).ok).toBe(true);
  expect(engine.step(1000)).toContainEqual(expect.objectContaining({
    type: 'STATUS_APPLIED', target: 'player', statusId: 'core:status:berserker_spirit_rank_1',
  }));
  const buffed = engine.getUiSnapshot().derivedStats;
  for (const stat of ['pAtk', 'mAtk', 'atkSpd', 'castSpd'] as const) expect(buffed[stat]).toBeGreaterThan(base[stat]);
  for (const stat of ['pDef', 'mDef'] as const) expect(buffed[stat]).toBeLessThan(base[stat]);
});

it('core Bleed ticks after an enemy casts it and Bandage dispels it', () => {
  const bleed = skill('bleed');
  const bleedStatus = 'core:status:bleed_rank_1';
  const monster = combatRegistry.monsters.get(monsterId)!;
  const monsters = new Map(combatRegistry.monsters).set(monsterId, {
    ...monster, stats: { ...monster.stats, atkSpd: 900 }, skills: [{ skillId: bleed, skillLevel: 1, weight: 1 }],
  });
  const character = combatCharacter('dwarven_fighter', 'scavenger', 24);
  const engine = GameEngine.fromState(character.exportState(), { ...combatRegistry, monsters });
  expect(engine.dispatch(start).ok).toBe(true);
  expect(engine.step(800)).toContainEqual(expect.objectContaining({ type: 'STATUS_APPLIED', target: 'player', statusId: bleedStatus }));
  expect(engine.exportState().combat.playerStatuses[0]?.sourceSkillId).toBe(bleed);
  const tick = engine.step(2000).find((event) => event.type === 'STATUS_TICK' && event.statusId === bleedStatus);
  expect(tick).toMatchObject({ type: 'STATUS_TICK', target: 'player', damage: expect.any(Number) });
  const bandage = skill('bandage');
  expect(engine.dispatch(learn(bandage)).ok).toBe(true);
  expect(engine.dispatch(bar(bandage)).ok).toBe(true);
  expect(engine.step(1000)).toContainEqual({ type: 'STATUS_CLEANSED', target: 'player', statusId: bleedStatus });
  expect(engine.exportState().combat.playerStatuses).toEqual([]);
});

for (const [slug, group, starter, first] of [
  ['antidote', 'poison', 'elven_fighter', 'elven_knight'],
  ['cure_poison', 'poison', 'human_mystic', 'cleric'],
  ['bandage', 'bleed', 'dwarven_fighter', 'scavenger'],
  ['cure_bleeding', 'bleed', 'elven_fighter', 'elven_knight'],
] as const) {
  it(`core ${slug} cleanses only ${group}`, () => {
    const poison = 'core:status:poison_rank_1';
    const bleed = 'core:status:bleed_rank_1';
    const engine = combatCharacter(starter, first, 24, (state) => {
      state.combat.playerStatuses = ([[poison, skill('poison_curse')], [bleed, skill('sting')]] as const).map(([statusId, sourceSkillId]) => ({
        statusId, sourceSkillId, remainingMs: 5000, tickAccumulatorMs: 0, stacks: 1,
      }));
    });
    expect(engine.dispatch(learn(skill(slug))).ok).toBe(true);
    expect(engine.dispatch(bar(skill(slug))).ok).toBe(true);
    expect(engine.dispatch(start).ok).toBe(true);
    const cleansed = engine.step(1100).filter((event) => event.type === 'STATUS_CLEANSED');
    expect(cleansed).toEqual([{ type: 'STATUS_CLEANSED', target: 'player', statusId: group === 'poison' ? poison : bleed }]);
    expect(engine.getUiSnapshot().combat.playerStatuses.map(({ statusId }) => statusId)).toEqual([group === 'poison' ? bleed : poison]);
  });
}

it('core Battle Roar heals from the new max HP after applying its buff', () => {
  const engine = combatCharacter('human_fighter', 'warrior', 28, (state) => { state.combat.playerHp = 60; });
  const roar = skill('battle_roar');
  const maxHp = engine.getUiSnapshot().derivedStats.maxHp;
  const buffedMaxHp = Math.round(maxHp * 1.1);
  expect(engine.dispatch(learn(roar)).ok).toBe(true);
  expect(engine.dispatch(bar(roar)).ok).toBe(true);
  expect(engine.dispatch(start).ok).toBe(true);
  const heal = Math.round(buffedMaxHp * 0.1);
  expect(engine.step(1000)).toEqual([
    { type: 'COMBAT_ACTION', actor: 'player', skillId: roar },
    { type: 'STATUS_APPLIED', target: 'player', statusId: 'core:status:battle_roar', durationMs: 45000, stacks: 1 },
    { type: 'COMBAT_HEAL', target: 'player', source: 'skill', skillId: roar, amount: heal },
  ]);
  expect(engine.getUiSnapshot().combat).toMatchObject({ playerMaxHp: buffedMaxHp, playerHp: 60 + heal });
});

it('core Vampiric Rage buffs actual melee basic attack drain', () => {
  const engine = combatCharacter('dark_elf_mystic', 'shillien_oracle', 30, (state) => { state.combat.playerHp = 60; });
  const rage = skill('vampiric_rage');
  expect(engine.dispatch(learn(rage)).ok).toBe(true);
  expect(engine.dispatch(bar(rage)).ok).toBe(true);
  expect(engine.dispatch(start).ok).toBe(true);
  const events = engine.step(4000);
  expect(engine.getUiSnapshot().derivedStats.lifeStealPct).toBe(0.06);
  const hit = playerHits(events)[0]!;
  expect(hit).toMatchObject({ skillId: '', damageType: 'physical', isMiss: false });
  const amount = Math.round(hit.damage * 0.06);
  expect(amount).toBeGreaterThan(0);
  expect(events[events.indexOf(hit) + 1]).toEqual({ type: 'COMBAT_HEAL', target: 'player', source: 'lifesteal', amount });
});

it('core Vampiric Touch converts damage actually dealt into healing', () => {
  const engine = combatCharacter('human_mystic', 'wizard', 20, (state) => { state.combat.playerHp = 60; });
  const touch = skill('vampiric_touch');
  expect(engine.dispatch(learn(touch)).ok).toBe(true);
  expect(engine.dispatch(bar(touch)).ok).toBe(true);
  expect(engine.dispatch(start).ok).toBe(true);
  const events = engine.step(1200);
  const hit = playerHits(events)[0]!;
  expect(hit).toMatchObject({ skillId: touch, damageType: 'magic' });
  const amount = Math.round(hit.damage * 0.4);
  expect(amount).toBeGreaterThan(0);
  expect(events[events.indexOf(hit) + 1]).toEqual({ type: 'COMBAT_HEAL', target: 'player', source: 'skill', skillId: touch, amount });
});

// 以下场景只加载正式注册表，不替换怪物属性、掉落权重、技能或库存规则。
const coreId = (kind: string, slug: string) => `core:${kind}:${slug}`;
const coreItem = (slug: string) => coreId('item', slug);
function runCommand(engine: GameEngine, command: Parameters<GameEngine['dispatch']>[0]) {
  const result = engine.dispatch(command);
  if (!result.ok) throw new Error(`${JSON.stringify(command)}: ${result.code}`);
  return result.events;
}
function buySupply(engine: GameEngine, shopSlug: string, slug: string, quantity = 1) {
  runCommand(engine, { type: 'BUY_ITEM', shopId: coreId('shop', shopSlug), itemId: coreItem(slug), quantity });
}
function equipCore(engine: GameEngine, itemId: string) {
  const slot = registry.items.get(itemId)!.equipSlot!;
  runCommand(engine, { type: 'EQUIP_ITEM', itemId, slot: slot === 'earring' ? 'earring1' : slot === 'ring' ? 'ring1' : slot });
}
function produce(engine: GameEngine, kind: 'action' | 'recipe', slug: string, cycles: number) {
  const id = coreId(kind, slug);
  const activity = (kind === 'action' ? registry.gatheringActions : registry.craftingRecipes).get(id)!;
  runCommand(engine, kind === 'action' ? { type: 'START_GATHERING', actionId: id } : { type: 'START_CRAFTING', recipeId: id });
  const report = engine.fastForward(Math.ceil((activity.baseIntervalMs * cycles) / 100) * 100);
  expect(report.itemsGained[activity.outputItemId]).toBe(cycles * activity.outputQty);
}

it('survives Lv1–3 first encounters naked on every starter, including all mystics and the dwarf', () => {
  const home: Record<string, string> = {
    human: 'keltir',
    elf: 'young_brown_keltir',
    dark_elf: 'young_red_keltir',
    dwarf: 'scavenger_gremlin',
  };
  for (const [race, starter] of promotionPaths)
    for (const slug of [home[race]!, 'gremlin', 'gray_wolf'])
      for (const seed of [1, 42, 202603]) {
        const engine = new GameEngine(registry, { starterJobId: job(starter), seed });
        expect(engine.getInventorySnapshot().equipment).toEqual({});
        runCommand(engine, { type: 'START_COMBAT', monsterId: coreId('monster', slug) });
        const report = engine.fastForward(slug === home[race] ? 60_000 : 25_000);
        expect(report.playerDefeated).toBe(false);
        expect(report.monstersDefeated[coreId('monster', slug)] ?? 0).toBeGreaterThanOrEqual(slug === home[race] ? 4 : 1);
        expect(report.classXpGained).toBe(report.monstersDefeated[coreId('monster', slug)]!);
        if (slug === home[race] && seed === 202603) {
          const levelUp = engine.fastForward(70 * 60_000);
          expect(levelUp.playerDefeated).toBe(false);
          expect(engine.getUiSnapshot().characterLevel).toBeGreaterThanOrEqual(2);
        }
      }
});

it('turns in milestone and repeatable bounty, then mines, forges, equips and barters from an empty bank', () => {
  const e = new GameEngine(registry, { starterJobId: job('human_fighter'), seed: 202603 });
  const hunt = coreId('quest', 'milestone_01_first_hunt'),
    forge = coreId('quest', 'milestone_02_life_skills'),
    bounty = coreId('quest', 'bounty_starter_wilds');
  expect(e.dispatch({ type: 'ACCEPT_QUEST', questId: forge })).toMatchObject({ code: 'QUEST_LOCKED' });
  runCommand(e, { type: 'ACCEPT_QUEST', questId: hunt });
  runCommand(e, { type: 'ACCEPT_QUEST', questId: bounty });
  runCommand(e, { type: 'START_COMBAT', monsterId: coreId('monster', 'keltir') });
  e.fastForward(58_000);
  for (const questId of [hunt, bounty])
    expect(runCommand(e, { type: 'TURN_IN_QUEST', questId })).toContainEqual({ type: 'QUEST_COMPLETED', questId });
  runCommand(e, { type: 'ACCEPT_QUEST', questId: bounty });
  expect(e.getQuestSnapshot().active[bounty]?.progress).toEqual([0]);
  e.fastForward(8 * 60_000);
  runCommand(e, { type: 'TURN_IN_QUEST', questId: bounty });
  expect(e.getQuestSnapshot().completed[bounty]).toBe(2);
  runCommand(e, { type: 'ACCEPT_QUEST', questId: forge });
  produce(e, 'action', 'mine_copper_ore', 20);
  produce(e, 'recipe', 'bronze_ingot', 5);
  runCommand(e, { type: 'TURN_IN_QUEST', questId: forge });
  produce(e, 'recipe', 'short_sword', 1);
  produce(e, 'recipe', 'soulshot_ng', 1);
  const base = e.getUiSnapshot().derivedStats.pAtk;
  equipCore(e, coreItem('short_sword'));
  expect(e.getUiSnapshot().derivedStats.pAtk).toBeGreaterThan(base);
  expect(e.getInventorySnapshot().bank[coreItem('soulshot_ng')]).toBe(25);
  const pelt = coreItem('animal_pelt'),
    before = e.getUiSnapshot().gold;
  runCommand(e, { type: 'SELL_ITEM', itemId: pelt, quantity: 1 });
  expect(e.getUiSnapshot().gold - before).toBe(registry.items.get(pelt)!.sellPrice);
  buySupply(e, 'talking_island_general', 'minor_hp_potion');
  buySupply(e, 'talking_island_general', 'soulshot_ng');
  buySupply(e, 'gludio_equipment', 'bronze_kite_shield');
  expect(e.getInventorySnapshot().bank[coreItem('soulshot_ng')]).toBe(50);
});

it('brews HP, MP, cleanse and haste potions from gathered herbs, with actual skill XP unlocking each batch', () => {
  const e = new GameEngine(registry);
  produce(e, 'action', 'gather_healing_herb', 180);
  produce(e, 'action', 'gather_mana_leaf', 6);
  produce(e, 'recipe', 'minor_hp_potion', 150);
  produce(e, 'recipe', 'minor_mp_potion', 2);
  produce(e, 'recipe', 'antidote_potion', 1);
  produce(e, 'recipe', 'haste_potion', 1);
  const before = e.getUiSnapshot().derivedStats.atkSpd;
  expect(runCommand(e, { type: 'USE_CONSUMABLE', itemId: coreItem('haste_potion') })).toContainEqual(
    expect.objectContaining({ type: 'STATUS_APPLIED', statusId: 'core:status:potion_haste' }),
  );
  expect(e.getUiSnapshot().derivedStats.atkSpd).toBeCloseTo(before * 1.12);
  e.fastForward(60_000);
  expect(e.getUiSnapshot().derivedStats.atkSpd).toBe(before);
});

it('unlocks D and C listings at their exact character levels', () => {
  for (const [level, slug] of [
    [20, 'elven_long_sword'],
    [40, 'stormbringer'],
  ] as const) {
    const state = new GameEngine(registry).exportState();
    state.gold = 1000;
    state.classSlots[0]!.xp = xpForLevel(level - 1);
    const e = GameEngine.fromState(state, registry);
    const command = { type: 'BUY_ITEM', shopId: 'core:shop:dion_equipment', itemId: coreItem(slug), quantity: 1 } as const;
    expect(e.dispatch(command)).toMatchObject({ code: 'ITEM_LOCKED' });
    expect(e.exportState()).toEqual(state);
    const ready = atLevel(e, 0, level);
    runCommand(ready, command);
    expect(ready.getInventorySnapshot().bank[command.itemId]).toBe(1);
  }
});

// Isolate the loadout under test at the requested checkpoint. Actual equipment, skills,
// preferences and consumables are selected through commands; the transfer chain is tested above.
function expedition(level: 24 | 40, seed: number) {
  const e0 = new GameEngine(registry, { starterJobId: job('human_fighter'), seed });
  const state = e0.exportState();
  const slot = state.classSlots[0]!;
  slot.jobId = job('warrior');
  slot.jobHistory.push(slot.jobId);
  slot.xp = xpForLevel(level);
  slot.sp = 200;
  state.quests.completed['core:quest:transfer_t1_human_fighter'] = 1;
  state.gold = 30_000;
  state.combat.playerHp = 999;
  state.combat.playerMp = 999;
  const e = GameEngine.fromState(state, registry);
  const d = level === 24;
  const set = registry.armorSets.get(coreId('set', d ? 'mithril_heavy' : 'composite_heavy'))!;
  if (!d) {
    buySupply(e, 'dion_equipment', 'mithril_gaiters');
    equipCore(e, coreItem('mithril_gaiters'));
  }
  for (const itemId of set.requiredItemIds) {
    buySupply(e, 'dion_equipment', itemId.split(':')[2]!);
    equipCore(e, itemId);
  }
  if (!d) {
    expect(e.getInventorySnapshot().equipment.legs).toBeUndefined();
    expect(e.getInventorySnapshot().bank[coreItem('mithril_gaiters')]).toBe(1);
  }
  const unshielded = e.getUiSnapshot().derivedStats;
  const shield = set.optionalShieldId!,
    weapon = d ? 'elven_long_sword' : 'stormbringer';
  buySupply(e, 'dion_equipment', shield.split(':')[2]!);
  equipCore(e, shield);
  expect(e.getUiSnapshot().derivedStats.pDef - unshielded.pDef).toBe(d ? 13 : 23);
  expect(e.getUiSnapshot().derivedStats.stunResist - unshielded.stunResist).toBeCloseTo(d ? 0.15 : 0.2);
  buySupply(e, 'dion_equipment', weapon);
  equipCore(e, coreItem(weapon));
  if (!d) {
    buySupply(e, 'dion_equipment', 'berserker_blade');
    equipCore(e, coreItem('berserker_blade'));
    expect(e.getInventorySnapshot().equipment.shield).toBeUndefined();
    expect(e.getInventorySnapshot().bank[shield]).toBe(1);
    expect(e.getInventorySnapshot().bank[coreItem(weapon)]).toBe(1);
    equipCore(e, coreItem(weapon));
    equipCore(e, shield);
  }
  const hp = d ? 'medium_hp_potion' : 'greater_hp_potion',
    mp = d ? 'medium_mp_potion' : 'greater_mp_potion',
    shot = d ? 'soulshot_d' : 'soulshot_c';
  for (const slug of [hp, mp]) buySupply(e, 'cruma_supply_general', slug, 60);
  buySupply(e, 'talking_island_general', 'antidote_potion', 100);
  buySupply(e, 'cruma_supply_general', shot, 4);
  runCommand(e, { type: 'SET_AUTO_HP_POTION', itemId: coreItem(hp), thresholdPct: 0.95 });
  runCommand(e, { type: 'SET_AUTO_MP_POTION', itemId: coreItem(mp), thresholdPct: 0.85 });
  runCommand(e, { type: 'SET_AUTO_CLEANSE_POTION', itemId: coreItem('antidote_potion') });
  runCommand(e, { type: 'SET_AUTO_SHOTS', soulshotItemId: coreItem(shot), spiritshotItemId: null });
  for (const slug of ['vicious_stance', 'power_strike']) runCommand(e, learn(skill(slug)));
  runCommand(e, toggle(skill('vicious_stance'), true));
  runCommand(e, bar(skill('power_strike')));
  return e;
}

it('uses a complete C set, shield, skill bar, shots and auto supplies against the Stakato queen', () => {
  const e = expedition(40, 202603);
  runCommand(e, { type: 'START_COMBAT', monsterId: coreId('monster', 'marsh_stakato_queen') });
  const events = e.step(180_000);
  expect(events).toContainEqual(
    expect.objectContaining({
      type: 'COMBAT_ATTACK',
      attacker: 'player',
      skillId: skill('power_strike'),
      shotUsed: coreItem('soulshot_c'),
    }),
  );
  for (const type of ['STATUS_APPLIED', 'STATUS_CLEANSED'])
    expect(events).toContainEqual(expect.objectContaining({ type, target: 'player', statusId: 'core:status:poison_rank_3' }));
  for (const slug of ['antidote_potion', 'greater_hp_potion', 'greater_mp_potion'])
    expect(events).toContainEqual({ type: 'ITEM_REMOVED', itemId: coreItem(slug), quantity: 1 });
  expect(events).toContainEqual(expect.objectContaining({ type: 'MONSTER_DEFEATED' }));
  expect(events.some((ev) => ev.type === 'PLAYER_DEFEATED')).toBe(false);
});

it('matches all 864,000 real-core online combat ticks against one offline day from a fractional save', () => {
  const online = expedition(24, 202603),
    target = coreId('monster', 'giant_poison_spider'),
    bounty = coreId('quest', 'bounty_ruins_undead');
  runCommand(online, { type: 'ACCEPT_QUEST', questId: bounty });
  runCommand(online, { type: 'START_COMBAT', monsterId: target });
  online.step(137.5);
  const offline = deserializeSave(serializeSave(online, metadata), registry);
  for (let i = 0; i < 864_000; i++) online.step(100);
  const report = offline.fastForward(86_400_000);
  const state = offline.exportState();
  expect(report).toMatchObject({ ticks: 864_000, capped: false, playerDefeated: false, stoppedReason: null });
  expect(report.monstersDefeated[target]).toBeGreaterThan(1000);
  for (const slug of ['soulshot_d', 'medium_mp_potion', 'antidote_potion'])
    expect(report.itemsConsumed[coreItem(slug)] ?? 0).toBeGreaterThan(0);
  expect(Object.keys(report.itemsGained).length).toBeGreaterThan(0);
  expect(offline.getQuestSnapshot().active[bounty]?.progress).toEqual([5]);
  expect(state).toMatchObject({
    tick: 864_001,
    tickAccumulatorMs: 37.5,
    activeActivity: { kind: 'combat', monsterId: target },
  });
  expect(state).toEqual(online.exportState());
  expect(deserializeSave(serializeSave(offline, metadata), registry).exportState()).toEqual(state);
}, 30_000);
