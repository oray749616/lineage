import { describe, expect, it } from 'bun:test';
import { CURRENT_SCHEMA_VERSION, computeChecksum, deserializeSave, GameEngine, MAX_OFFLINE_MS, serializeSave, TICK_MS, xpForLevel } from '@lineage/engine';
import { loadCoreGameData } from '@lineage/game-data';
import { createTestGameData } from './fixtures/test-pack';
import { cert, instance, item, job, m15, metadata, monster, quest, scenario, skill, status } from './fixtures/m15-pack';

const { registry } = createTestGameData();
const log = 'test:item:normal_log';
const goblin = 'test:monster:goblin';
const food = 'test:item:hp_potion';
const sword = 'test:item:bronze_sword';
const gather = { type: 'START_GATHERING', actionId: 'test:action:chop_normal_tree' } as const;
const ticksPerDay = MAX_OFFLINE_MS / TICK_MS;

function simulateOnlineDay(engine: GameEngine): void {
  for (let tick = 0; tick < ticksPerDay; tick++) engine.step(TICK_MS);
}

function verifyNumbers(value: unknown): void {
  if (typeof value === 'number') {
    expect(Number.isFinite(value) && value >= 0).toBe(true);
  } else if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) verifyNumbers(child);
  }
}

const canonical = (value: unknown): string => Array.isArray(value)
  ? `[${value.map(canonical).join(',')}]`
  : value !== null && typeof value === 'object'
    ? `{${Object.keys(value as Record<string, unknown>).sort().map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(',')}}`
    : JSON.stringify(value);

const legacyPayload = {
  rngState: [1, 2, 3, 4], tick: 3, elapsedMs: 300, tickAccumulatorMs: 12.5, gold: 7,
  skills: { 'core:skill:woodcutting': 25, 'core:skill:smithing': 10, 'core:skill:combat': 120 },
  activeJobId: 'test:job:warrior', jobs: { 'test:job:novice': 100, 'test:job:warrior': 90 },
  bank: { [food]: 2 }, bankVersion: 1, equipment: {}, activeActivity: { kind: 'combat', monsterId: goblin },
  combat: {
    playerHp: 44, autoEatFoodId: food, autoEatThresholdPct: 0.7, playerCooldowns: {}, respawnCooldowns: {},
    encounter: { monsterHp: 30, respawnRemainingMs: 0, playerAttackMs: 300, monsterAttackMs: 300, monsterCooldowns: {} },
  },
  monstersDefeated: {},
};
const legacySave = {
  schemaVersion: 1, gameVersion: '0.1.0', revision: 1, updatedAt: 100,
  checksum: 'fnv1a64:f7d3310e2a60ad06', payload: legacyPayload,
  summary: { characterName: '测试', totalLevel: 4, gold: 7, activeActionId: goblin, playTimeSec: 0 },
};

describe('deterministic offline catch-up', () => {
  it('migrates a checksummed v1 save with in-flight combat to the current version and can resume it', () => {
    const engine = deserializeSave(legacySave, registry);
    expect(engine.exportState()).toMatchObject({
      rngState: [1, 2, 3, 4], tickAccumulatorMs: 12.5, raceId: 'test:race:human',
      skills: { 'core:skill:mining': 100, 'core:skill:smithing': 40, 'core:skill:herbalism': 0, 'core:skill:alchemy': 0 },
      classSlots: [{ jobId: 'test:job:warrior', jobHistory: ['test:job:novice', 'test:job:warrior'], xp: 480, sp: 0,
        learnedSkills: { 'test:cskill:basic_attack': 1, 'test:cskill:power_strike': 1, 'test:cskill:endurance': 1 } }],
      combat: { playerHp: 44, playerMp: 0, autoHpPotionId: food, autoHpThresholdPct: 0.7,
        encounter: { monsterHp: 30, monsterMp: 15, playerActionMs: 300, monsterActionMs: 300 } },
    });
    const nextSave = serializeSave(engine, { revision: 2, updatedAt: 200, characterName: '测试', gameVersion: '0.2.0' });
    expect(nextSave.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(nextSave.summary.totalLevel).toBe(engine.getUiSnapshot().characterLevel + 4);
    const reloaded = deserializeSave(nextSave, registry);
    expect(reloaded.step(5200)).toEqual(engine.step(5200));
    expect(reloaded.exportState()).toEqual(engine.exportState());
  });

  it('rescales v2 main, subclass and life skill XP exactly once', () => {
    const character = scenario((s) => { s.classSlots[0]!.xp = xpForLevel(75); });
    expect(character.dispatch({ type: 'ADD_SUBCLASS', starterJobId: job.alt }).ok).toBe(true);
    const save = serializeSave(character, metadata);
    const payload = save.payload;
    for (const slot of payload.classSlots) slot.xp = slot.xp / 4 + 0.25;
    payload.skills = { 'core:skill:mining': 82.75, 'core:skill:smithing': 83, 'core:skill:herbalism': 0.25, 'core:skill:alchemy': 0 };
    const v2 = { ...save, schemaVersion: 2, checksum: computeChecksum(canonical(payload)) };
    const migrated = deserializeSave(v2, m15);
    expect(migrated.getCharacterSnapshot().classSlots.map(({ level, xp }) => [level, xp])).toEqual([
      [75, xpForLevel(75) + 1], [40, xpForLevel(40) + 1],
    ]);
    expect(migrated.getUiSnapshot().skills).toEqual({
      'core:skill:mining': { level: 1, xp: 331 }, 'core:skill:smithing': { level: 2, xp: 332 },
      'core:skill:herbalism': { level: 1, xp: 1 }, 'core:skill:alchemy': { level: 1, xp: 0 },
    });
    expect(deserializeSave(serializeSave(migrated, metadata), m15).exportState()).toEqual(migrated.exportState());
    expect(() => deserializeSave({ ...v2, schemaVersion: CURRENT_SCHEMA_VERSION }, m15)).toThrow();
  });

  it('fails clearly when a v1 save has no matching active job in the new registry', () => {
    expect(() => deserializeSave(legacySave, { ...registry, jobs: new Map() })).toThrow('Cannot migrate v1 save: unknown activeJobId test:job:warrior');
  });

  it('rejects a v1 save whose jobs map omits activeJobId and resolves newly overlapping v1 equipment', () => {
    const missingJobPayload = { ...legacyPayload, jobs: { 'test:job:novice': 100 } };
    expect(() => deserializeSave({ ...legacySave, payload: missingJobPayload, checksum: computeChecksum(canonical(missingJobPayload)) }, registry))
      .toThrow('Cannot migrate v1 save: missing jobs[test:job:warrior]');

    const overlapPayload = { ...legacyPayload, equipment: { weapon: 'test:item:greatsword', shield: 'test:item:hp_shield' } };
    const migrated = deserializeSave({ ...legacySave, payload: overlapPayload, checksum: computeChecksum(canonical(overlapPayload)) }, registry);
    expect(migrated.getInventorySnapshot()).toEqual({
      bankVersion: 2,
      usableSoulshotIds: [], hpPotionIds: [food],
      bank: { [food]: 2, 'test:item:hp_shield': 1 },
      equipment: { weapon: 'test:item:greatsword' },
    });
  });
  it('matches 864,000 online ticks exactly after 24h of gathering', () => {
    const online = new GameEngine(registry, { seed: 424242 });
    expect(online.dispatch(gather).ok).toBe(true);
    const offline = GameEngine.fromState(online.exportState(), registry);
    simulateOnlineDay(online);
    const summary = offline.fastForward(MAX_OFFLINE_MS);
    expect(summary).toMatchObject({ ticks: 864_000, capped: false, itemsGained: { [log]: 28_800 } });
    const state = offline.exportState();
    expect(state).toEqual(online.exportState());
    verifyNumbers(state);
  });

  it('matches 24h of online combat including loot, HP potions, class XP and SP', () => {
    const state = new GameEngine(registry, { seed: 987654 }).exportState();
    state.bank = { [sword]: 1, [food]: 500 };
    const online = GameEngine.fromState(state, registry);
    expect(online.dispatch({ type: 'EQUIP_ITEM', slot: 'weapon', itemId: sword }).ok).toBe(true);
    expect(online.dispatch({ type: 'SET_AUTO_HP_POTION', itemId: food, thresholdPct: 0.7 }).ok).toBe(true);
    expect(online.dispatch({ type: 'START_COMBAT', monsterId: goblin }).ok).toBe(true);
    const offline = GameEngine.fromState(online.exportState(), registry);
    simulateOnlineDay(online);
    const summary = offline.fastForward(MAX_OFFLINE_MS);
    const result = offline.exportState();
    expect(result).toEqual(online.exportState());
    expect(result.activeActivity).toMatchObject({ kind: 'combat' });
    expect(result.monstersDefeated[goblin]).toBeGreaterThan(0);
    expect(summary.monstersDefeated).toEqual(result.monstersDefeated);
    expect(summary.itemsConsumed[food]).toBeGreaterThan(0);
    expect(summary.goldGained).toBe(result.gold);
    expect(summary.classXpGained).toBe(result.classSlots[0]!.xp);
    expect(summary.spGained).toBe(result.classSlots[0]!.sp);
    expect(summary.spGained).toBeGreaterThan(0);
    verifyNumbers(result);
  });

  it('matches 24h with persisted status, skill bar, supplies, certifications and quest progress', () => {
    const created = scenario((state) => {
      state.classSlots[0]!.xp = xpForLevel(75);
      state.equipment.weapon = item.sword;
      state.bank = { [item.red]: 40, [item.blue]: 120, [item.clean]: 30, [item.soul]: 50, [item.spirit]: 50 };
      state.combat.playerHp = 50;
      state.combat.playerMp = 15;
      state.combat.playerStatuses = [instance(status.root), instance(status.might, skill.might, 10_000)];
    }, 4321);
    expect(created.dispatch({ type: 'ADD_SUBCLASS', starterJobId: job.alt }).ok).toBe(true);
    const state = created.exportState(); state.classSlots[1]!.xp = xpForLevel(70);
    const online = GameEngine.fromState(state, m15);
    for (const tier of [65, 70] as const) {
      expect(online.dispatch({ type: 'CLAIM_CERTIFICATION', subclassSlotIndex: 1, tier, certificationId: cert.second }).ok).toBe(true);
    }
    expect(online.dispatch({ type: 'ACCEPT_QUEST', questId: quest.bounty }).ok).toBe(true);
    expect(online.dispatch({ type: 'SET_SKILL_BAR', skillIds: [skill.might, skill.magic, skill.physical_cast] }).ok).toBe(true);
    expect(online.dispatch({ type: 'TOGGLE_SKILL', skillId: skill.strike, enabled: false }).ok).toBe(true);
    expect(online.dispatch({ type: 'TOGGLE_SKILL', skillId: skill.toggle, enabled: true }).ok).toBe(true);
    expect(online.dispatch({ type: 'SET_AUTO_HP_POTION', itemId: item.red, thresholdPct: 0.7 }).ok).toBe(true);
    expect(online.dispatch({ type: 'SET_AUTO_MP_POTION', itemId: item.blue, thresholdPct: 0.65 }).ok).toBe(true);
    expect(online.dispatch({ type: 'SET_AUTO_CLEANSE_POTION', itemId: item.clean }).ok).toBe(true);
    expect(online.dispatch({ type: 'SET_AUTO_SHOTS', soulshotItemId: item.soul, spiritshotItemId: item.spirit }).ok).toBe(true);
    online.dispatch({ type: 'START_COMBAT', monsterId: monster.mob });
    online.step(137.5);
    const loaded = deserializeSave(serializeSave(online, metadata), m15);
    expect(loaded.exportState()).toEqual(online.exportState());
    simulateOnlineDay(online);
    const report = loaded.fastForward(MAX_OFFLINE_MS);
    const after = loaded.exportState();
    expect(after).toEqual(online.exportState());
    expect(after.tickAccumulatorMs).toBe(37.5);
    expect(after.activeActivity).toMatchObject({ kind: 'combat' });
    expect(loaded.getQuestSnapshot().active[quest.bounty]?.progress).toEqual([1, 1]);
    expect(after.monstersDefeated[monster.mob]).toBeGreaterThan(1000);
    expect(report.itemsConsumed[item.spirit]).toBeGreaterThan(0);
    expect(report.itemsConsumed[item.soul]).toBeGreaterThan(0);
    expect(report.itemsConsumed[item.blue]).toBeGreaterThan(0);
    expect(loaded.exportState()).toEqual(deserializeSave(serializeSave(loaded, metadata), m15).exportState());
  });

  it('carries a partial tick across calls and save reloads', () => {
    const online = new GameEngine(registry, { seed: 123 });
    online.dispatch(gather);
    online.step(40);
    const envelope = serializeSave(online, { revision: 0, updatedAt: 12, characterName: '见习者', gameVersion: '0.1.0' });
    const offline = deserializeSave(envelope, registry);
    expect(offline.exportState().tickAccumulatorMs).toBe(40);
    online.step(165);
    expect(offline.fastForward(165).ticks).toBe(2);
    expect(offline.exportState()).toEqual(online.exportState());
    expect(offline.exportState().tickAccumulatorMs).toBe(5);
  });

  it('caps 48h at 24h, round-trips a save, and rejects corrupted payloads', () => {
    const engine = new GameEngine(registry, { seed: 123 });
    engine.dispatch(gather);
    const progress: number[] = [];
    expect(engine.fastForward(MAX_OFFLINE_MS * 2, { onProgress: (fraction) => progress.push(fraction) })).toMatchObject({
      capped: true, requestedMs: MAX_OFFLINE_MS * 2, simulatedMs: MAX_OFFLINE_MS, ticks: ticksPerDay,
    });
    expect(progress.at(-1)).toBe(1);
    expect(progress.every((fraction, index) => fraction > (progress[index - 1] ?? 0))).toBe(true);
    const metadata = { revision: 1, updatedAt: 100, characterName: '测试', gameVersion: '0.1.0' };
    const envelope = serializeSave(engine, metadata);
    const restored = deserializeSave(JSON.parse(JSON.stringify(envelope)), registry);
    expect(restored.exportState()).toEqual(engine.exportState());
    expect(serializeSave(restored, metadata)).toEqual(envelope);
    const reordered = Object.fromEntries(Object.entries(envelope.payload).reverse());
    expect(JSON.stringify(reordered)).not.toBe(JSON.stringify(envelope.payload));
    const reorderedSave = deserializeSave({ ...envelope, payload: reordered }, registry);
    expect(serializeSave(reorderedSave, metadata).checksum).toBe(envelope.checksum);
    expect(() => deserializeSave({ ...envelope, payload: { ...envelope.payload, gold: 1 } }, registry)).toThrow('Save checksum mismatch');
  });

  it('preserves fractional elapsed time across step calls and save reloads', () => {
    const metadata = { revision: 1, updatedAt: 100, characterName: '测试', gameVersion: '0.1.0' };
    const stepped = new GameEngine(registry, { seed: 7 });
    stepped.dispatch(gather);
    const fast = GameEngine.fromState(stepped.exportState(), registry);

    for (let i = 0; i < 3; i++) stepped.step(12.5);
    expect(stepped.exportState().tick).toBe(0);
    expect(stepped.exportState().tickAccumulatorMs).toBe(37.5);

    const reloaded = deserializeSave(serializeSave(stepped, metadata), registry);
    expect(reloaded.exportState().tickAccumulatorMs).toBe(37.5);
    for (let i = 0; i < 5; i++) reloaded.step(12.5);

    const summary = fast.fastForward(100);
    expect(summary.ticks).toBe(1);
    expect(reloaded.exportState().tick).toBe(1);
    expect(reloaded.exportState().tickAccumulatorMs).toBe(0);
    expect(reloaded.exportState()).toEqual(fast.exportState());
  });

  it.each([gather, { type: 'START_COMBAT', monsterId: goblin }] as const)(
    'matches 1,000 fractional steps, a mid-tick save and batch catch-up during $type', (command) => {
      const online = new GameEngine(registry, { seed: 42 });
      expect(online.dispatch(command).ok).toBe(true);
      const offline = GameEngine.fromState(online.exportState(), registry);

      for (let i = 0; i < 333; i++) online.step(16.6);
      const resumed = deserializeSave(serializeSave(online, metadata), registry);
      expect(resumed.exportState().tickAccumulatorMs).toBe(27.8);
      for (let i = 333; i < 1000; i++) {
        online.step(16.6);
        resumed.step(16.6);
      }
      expect(offline.fastForward(16_600).ticks).toBe(166);
      const state = offline.exportState();
      expect(state).toMatchObject({ tick: 166, elapsedMs: 16_600, tickAccumulatorMs: 0 });
      expect(online.exportState()).toEqual(state);
      expect(resumed.exportState()).toEqual(state);
      if (command.type === 'START_COMBAT') expect(state.monstersDefeated[goblin]).toBeGreaterThan(0);
      else expect(state.bank[log]).toBeGreaterThan(0);
    },
  );

  it('caps near-max-safe elapsed input at 24h and rejects cumulative overflow before mutation', () => {
    const engine = new GameEngine(registry);
    const requestedMs = Number.MAX_SAFE_INTEGER - TICK_MS;
    engine.step(16.6);
    expect(engine.fastForward(requestedMs)).toMatchObject({ requestedMs, capped: true, ticks: ticksPerDay });
    const state = engine.exportState();
    expect(state).toMatchObject({ tick: ticksPerDay, elapsedMs: MAX_OFFLINE_MS, tickAccumulatorMs: 16.6 });
    expect(() => engine.fastForward(requestedMs, { maxOfflineMs: requestedMs })).toThrow('Elapsed time overflow');
    expect(engine.exportState()).toEqual(state);
  });

  it('applies equipment modifiers in a fixed slot order regardless of JSON key order', () => {
    const metadata = { revision: 1, updatedAt: 100, characterName: '测试', gameVersion: '0.1.0' };
    const state = new GameEngine(registry, { seed: 1 }).exportState();
    state.bank = {
      'test:item:hp_helm': 1,
      'test:item:hp_chest': 1,
      'test:item:hp_shield': 1,
    };
    const engine = GameEngine.fromState(state, registry);
    expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: 'test:item:hp_helm', slot: 'helmet' }).ok).toBe(true);
    expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: 'test:item:hp_chest', slot: 'chest' }).ok).toBe(true);
    expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: 'test:item:hp_shield', slot: 'shield' }).ok).toBe(true);

    const expectedMaxHp = engine.getUiSnapshot().combat.playerMaxHp;
    const envelope = serializeSave(engine, metadata);
    const reorderedEquipment = {
      shield: 'test:item:hp_shield',
      chest: 'test:item:hp_chest',
      helmet: 'test:item:hp_helm',
    } as const;
    const reloaded = deserializeSave({
      ...envelope,
      payload: { ...envelope.payload, equipment: reorderedEquipment },
    }, registry);
    expect(reloaded.getUiSnapshot().combat.playerMaxHp).toBe(expectedMaxHp);
  });

  it('exposes restored inventory and equipment via the read-only inventory snapshot', () => {
    const metadata = { revision: 1, updatedAt: 100, characterName: '测试', gameVersion: '0.1.0' };
    const state = new GameEngine(registry, { seed: 1 }).exportState();
    state.bank = { [sword]: 1, [food]: 12 };
    const engine = GameEngine.fromState(state, registry);
    expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: sword, slot: 'weapon' }).ok).toBe(true);

    const restored = deserializeSave(serializeSave(engine, metadata), registry);
    const ui = restored.getUiSnapshot();
    const inv = restored.getInventorySnapshot();
    expect(inv.bankVersion).toBe(ui.bankVersion);
    expect(inv.bank).toEqual({ [food]: 12 });
    expect(inv.equipment).toEqual({ weapon: sword });
    expect(Object.isFrozen(inv)).toBe(true);
    expect(Object.isFrozen(inv.bank)).toBe(true);
    expect(Object.isFrozen(inv.equipment)).toBe(true);
  });

  it('rejects invalid engine state in fromState and serializeSave', () => {
    const metadata = { revision: 1, updatedAt: 100, characterName: '测试', gameVersion: '0.1.0' };
    const engine = new GameEngine(registry, { seed: 1 });
    const badState = engine.exportState();
    badState.bank[log] = -1;

    expect(() => GameEngine.fromState(badState, registry)).toThrow();
    const fakeCorruptEngine = {
      exportState: () => badState,
      getUiSnapshot: () => engine.getUiSnapshot(),
    } as unknown as GameEngine;
    expect(() => serializeSave(fakeCorruptEngine, metadata)).toThrow();
  });
});

it('maps legacy objectives by published index and keeps v4 progress attached to IDs after reordering', () => {
  const { registry } = loadCoreGameData();
  const id = 'core:quest:milestone_02_life_skills';
  const quest = registry.quests.get(id)!;
  const reordered = {
    ...registry,
    manifest: { ...registry.manifest, version: '0.4.0' },
    quests: new Map(registry.quests).set(id, { ...quest, objectives: quest.objectives.toReversed() as typeof quest.objectives }),
  };
  const save = serializeSave(new GameEngine(registry), metadata);
  const payload = { ...save.payload, quests: { active: { [id]: { questId: id, progress: [3, 0] } }, completed: {} } };
  const legacy = { ...save, schemaVersion: 3, contentVersion: undefined, payload, checksum: computeChecksum(canonical(payload)) };
  const restored = deserializeSave(legacy, reordered);
  expect(restored.getQuestSnapshot().active[id]?.progress).toEqual([0, 3]);
  const current = serializeSave(restored, metadata);
  expect(current.contentVersion).toBe('0.4.0');
  expect(current.payload.quests.active[id]?.progress).toEqual({
    'core:objective:mine_copper_ore': 3, 'core:objective:craft_bronze_ingot': 0,
  });
  expect(deserializeSave(current, registry).getQuestSnapshot().active[id]?.progress).toEqual([3, 0]);
  expect(() => deserializeSave({ ...current, contentVersion: undefined }, registry)).toThrow('Missing content version');
});
