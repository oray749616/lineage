import { describe, expect, it } from 'bun:test';
import { deserializeSave, GameEngine, MONSTER_RESPAWN_MS, serializeSave, TICK_MS, xpForLevel } from '@lineage/engine';
import { createTestGameData } from './fixtures/test-pack';

const { registry } = createTestGameData();
const goblin = 'test:monster:goblin';
const wolf = 'test:monster:forest_wolf';
const novice = 'test:job:novice';
const warrior = 'test:job:warrior';
const paladin = 'test:job:paladin';
const bladeMaster = 'test:job:blade_master';
const food = 'test:item:hp_potion';
const sword = 'test:item:bronze_sword';

describe('combat and jobs', () => {
  it('projects the enemy attack timer for the active encounter only', () => {
    const engine = new GameEngine(registry, { seed: 1 });
    const idle = { monsterActionMs: 0, monsterActionIntervalMs: 0 };
    expect(engine.getUiSnapshot().combat).toMatchObject(idle);
    expect(engine.dispatch({ type: 'START_COMBAT', monsterId: goblin }).ok).toBe(true);
    engine.step(TICK_MS);
    const combat = engine.getUiSnapshot().combat;
    expect(combat.monsterActionMs).toBe(TICK_MS);
    expect(combat.monsterActionIntervalMs).toBeGreaterThan(TICK_MS);
    engine.dispatch({ type: 'STOP_ACTION' });
    expect(engine.getUiSnapshot().combat).toMatchObject(idle);
  });

  it('kills a goblin, grants rewards, and respawns after the delay', () => {
    const state = new GameEngine(registry, { seed: 1 }).exportState();
    state.bank = { [sword]: 1, [food]: 30 };
    const engine = GameEngine.fromState(state, registry);
    expect(engine.dispatch({ type: 'EQUIP_ITEM', slot: 'weapon', itemId: sword }).ok).toBe(true);
    expect(engine.dispatch({ type: 'SET_AUTO_HP_POTION', itemId: food, thresholdPct: 0.5 }).ok).toBe(true);
    expect(engine.dispatch({ type: 'START_COMBAT', monsterId: goblin }).ok).toBe(true);
    let killed = false;
    const events = [];
    for (let time = 0; !killed && time < 20_000; time += TICK_MS) {
      const batch = engine.step(TICK_MS);
      events.push(...batch);
      killed = batch.some((event) => event.type === 'MONSTER_DEFEATED');
    }
    expect(killed).toBe(true);
    expect(events).toContainEqual(expect.objectContaining({ type: 'COMBAT_ATTACK', attacker: 'player' }));
    expect(events).toContainEqual({ type: 'MONSTER_DEFEATED', monsterId: goblin });
    expect(engine.exportState()).toMatchObject({ classSlots: [{ jobId: novice, xp: 120, sp: 3 }], monstersDefeated: { [goblin]: 1 } });
    expect(events).toContainEqual({ type: 'SP_CHANGED', slotIndex: 0, amount: 3 });
    expect(engine.getUiSnapshot().gold).toBeGreaterThanOrEqual(2);
    expect(engine.getUiSnapshot().combat).toMatchObject({ monsterHp: 0, respawnRemainingMs: MONSTER_RESPAWN_MS });
    engine.step(MONSTER_RESPAWN_MS);
    expect(engine.getUiSnapshot().combat).toMatchObject({ monsterHp: 60, respawnRemainingMs: 0 });
    const laterEvents = engine.step(200_000);
    const laterState = engine.exportState();
    expect(laterState.monstersDefeated[goblin]).toBeGreaterThanOrEqual(10);
    expect(laterEvents).toContainEqual(expect.objectContaining({ type: 'ITEM_ADDED', itemId: 'test:item:copper_ore' }));
    expect(laterState.bank['test:item:copper_ore']).toBeGreaterThan(0);
  });

  it('uses food only when hurt and stops after defeat without negative inventory', () => {
    const state = new GameEngine(registry, { seed: 99 }).exportState();
    state.bank[food] = 1;
    const engine = GameEngine.fromState(state, registry);
    expect(engine.dispatch({ type: 'SET_AUTO_HP_POTION', itemId: food, thresholdPct: 0.5 }).ok).toBe(true);
    expect(engine.dispatch({ type: 'START_COMBAT', monsterId: wolf }).ok).toBe(true);
    const events = engine.step(60_000);
    expect(events.filter((event) => event.type === 'COMBAT_HEAL')).toEqual([
      { type: 'COMBAT_HEAL', target: 'player', source: 'consumable', itemId: food, amount: 25 },
    ]);
    expect(events).toContainEqual({ type: 'PLAYER_DEFEATED', monsterId: wolf });
    expect(events).toContainEqual({ type: 'ACTION_STOPPED', reason: 'PLAYER_DEFEATED' });
    expect(engine.exportState().bank).toEqual({});
    expect(engine.getUiSnapshot().activeActivity).toBeNull();
    expect(engine.step(60_000)).toEqual([]);
  });

  it('gates a job on level, applies its passive, and executes both skill effects', () => {
    const initial = new GameEngine(registry);
    const promote = { type: 'PROMOTE_JOB', targetJobId: warrior } as const;
    expect(initial.dispatch(promote)).toEqual({ ok: false, code: 'JOB_LOCKED', events: [] });
    const state = initial.exportState();
    state.classSlots[0]!.xp = xpForLevel(5);
    state.classSlots[0]!.sp = 9;
    state.combat.playerHp = 50;
    const engine = GameEngine.fromState(state, registry);
    const result = engine.dispatch(promote);
    expect(result.ok).toBe(true);
    expect(result.events).toContainEqual({ type: 'JOB_PROMOTED', slotIndex: 0, fromJobId: novice, toJobId: warrior });
    expect(engine.getUiSnapshot()).toMatchObject({ characterLevel: 5, classXp: xpForLevel(5), sp: 9, primaryStats: { str: 41 }, combat: { playerMaxHp: 152 } });
    expect(engine.exportState().classSlots[0]).toMatchObject({ jobHistory: [novice, warrior], learnedSkills: { 'test:cskill:basic_attack': 1, 'test:cskill:power_strike': 1, 'test:cskill:endurance': 1 } });
    expect(engine.dispatch({ type: 'START_COMBAT', monsterId: goblin }).ok).toBe(true);
    const events = engine.step(2400);
    const skillId = 'test:cskill:power_strike';
    const attack = events.filter((event) => event.type === 'COMBAT_ATTACK').find((event) => event.skillId === skillId);
    expect(attack?.damage).toBeGreaterThan(0);
    expect(events).toContainEqual({ type: 'COMBAT_HEAL', target: 'player', source: 'skill', skillId, amount: Math.round((attack?.damage ?? 0) * 0.25) });
  });

  it('requires the immediate parent even with enough character XP', () => {
    const state = new GameEngine(registry).exportState();
    state.classSlots[0]!.xp = xpForLevel(5);
    const engine = GameEngine.fromState(state, registry);
    expect(engine.dispatch({ type: 'PROMOTE_JOB', targetJobId: paladin })).toEqual({ ok: false, code: 'JOB_LOCKED', events: [] });
    expect(engine.dispatch({ type: 'PROMOTE_JOB', targetJobId: warrior }).ok).toBe(true);
    expect(engine.dispatch({ type: 'PROMOTE_JOB', targetJobId: paladin }).ok).toBe(true);
    expect(engine.getUiSnapshot().activeJobId).toBe(paladin);
  });

  it('counts equipped items for ITEM_OWNED prerequisites', () => {
    const state = new GameEngine(registry).exportState();
    const promote = { type: 'PROMOTE_JOB', targetJobId: bladeMaster } as const;
    expect(GameEngine.fromState(state, registry).dispatch(promote)).toEqual({ ok: false, code: 'JOB_LOCKED', events: [] });
    state.bank[sword] = 1;
    expect(GameEngine.fromState(state, registry).dispatch(promote).ok).toBe(true);
    const engine = GameEngine.fromState(state, registry);
    expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: sword, slot: 'weapon' }).ok).toBe(true);
    expect(engine.getInventorySnapshot().bank[sword]).toBeUndefined();
    expect(engine.dispatch(promote).ok).toBe(true);
    expect(engine.getInventorySnapshot().equipment.weapon).toBe(sword);
  });

  it('equips the same ring in either slot', () => {
    const ring = 'test:item:ring';
    const state = new GameEngine(registry).exportState();
    state.bank[ring] = 2;
    const engine = GameEngine.fromState(state, registry);
    expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: ring, slot: 'necklace' }).ok).toBe(false);
    expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: ring, slot: 'ring1' }).ok).toBe(true);
    expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: ring, slot: 'ring2' }).ok).toBe(true);
    expect(engine.getInventorySnapshot().equipment).toEqual({ ring1: ring, ring2: ring });
    expect(engine.getInventorySnapshot().bank).toEqual({});
  });

  it('atomically displaces both weapon and shield for a two-hand weapon', () => {
    const shield = 'test:item:hp_shield';
    const greatsword = 'test:item:greatsword';
    const state = new GameEngine(registry).exportState();
    state.bank[greatsword] = 1;
    state.equipment = { weapon: sword, shield };
    const equip = { type: 'EQUIP_ITEM', itemId: greatsword, slot: 'weapon' } as const;
    const engine = GameEngine.fromState(state, registry);
    expect(engine.dispatch(equip).ok).toBe(true);
    expect(engine.getInventorySnapshot()).toEqual({ bankVersion: 3, usableSoulshotIds: [], hpPotionIds: [], bank: { [sword]: 1, [shield]: 1 }, equipment: { weapon: greatsword } });
    const badState = engine.exportState();
    badState.equipment.shield = shield;
    expect(() => GameEngine.fromState(badState, registry)).toThrow('overlapping equipment');
    state.bank[shield] = Number.MAX_SAFE_INTEGER;
    const full = GameEngine.fromState(state, registry);
    const before = full.exportState();
    expect(full.dispatch(equip)).toEqual({ ok: false, code: 'CAPACITY_LIMIT', events: [] });
    expect(full.exportState()).toEqual(before);
  });

  it('auto-learns newly eligible passive skills on combat level-up and updates modifiers immediately', () => {
    const state = new GameEngine(registry, { seed: 7, raceId: 'test:race:elf', starterJobId: 'test:job:elf_fighter' }).exportState();
    state.bank[sword] = 1;
    state.classSlots[0]!.xp = xpForLevel(2) - 40;
    const engine = GameEngine.fromState(state, registry);
    expect(engine.dispatch({ type: 'EQUIP_ITEM', slot: 'weapon', itemId: sword }).ok).toBe(true);
    expect(engine.getUiSnapshot().combat.playerMaxHp).toBe(120);
    expect(engine.dispatch({ type: 'START_COMBAT', monsterId: goblin }).ok).toBe(true);
    const offline = GameEngine.fromState(engine.exportState(), registry);
    const events = engine.step(20_000);
    offline.fastForward(20_000);
    expect(events).toContainEqual({ type: 'CLASS_LEVEL_UP', slotIndex: 0, jobId: 'test:job:elf_fighter', level: 2 });
    expect(events).toContainEqual({ type: 'SKILL_LEARNED', slotIndex: 0, skillId: 'test:cskill:lv2_vitality', level: 1 });
    expect(engine.getUiSnapshot().combat.playerMaxHp).toBe(142);
    expect(offline.exportState()).toEqual(engine.exportState());
  });

  it('enforces equipment grade minimum level before mutating bank', () => {
    const sSword = 'test:item:s_sword';
    const state = new GameEngine(registry).exportState();
    state.bank[sSword] = 1;
    const low = GameEngine.fromState(state, registry);
    expect(low.dispatch({ type: 'EQUIP_ITEM', itemId: sSword, slot: 'weapon' })).toEqual({ ok: false, code: 'LEVEL_REQUIRED', events: [] });
    expect(low.getInventorySnapshot().bank[sSword]).toBe(1);
    state.classSlots[0]!.xp = xpForLevel(76);
    const high = GameEngine.fromState(state, registry);
    expect(high.dispatch({ type: 'EQUIP_ITEM', itemId: sSword, slot: 'weapon' }).ok).toBe(true);
    expect(high.getInventorySnapshot().equipment.weapon).toBe(sSword);
  });

  it('promotes an active cross-race subclass slot using that slot race rather than character raceId', () => {
    const state = new GameEngine(registry).exportState();
    state.classSlots.push({
      jobId: 'test:job:elf_fighter', jobHistory: ['test:job:elf_fighter'], xp: xpForLevel(2), sp: 0,
      learnedSkills: { 'test:cskill:basic_attack': 1 }, skillBar: [], disabledSkills: [], activeToggles: [], claimedCertifications: {},
    });
    state.activeClassSlotIndex = 1;
    const engine = GameEngine.fromState(state, registry);
    expect(engine.dispatch({ type: 'PROMOTE_JOB', targetJobId: 'test:job:elf_knight' }).ok).toBe(true);
    expect(engine.getUiSnapshot().activeJobId).toBe('test:job:elf_knight');
  });

  it('restores valid skill preferences and rejects duplicates', () => {
    const state = new GameEngine(registry).exportState();
    const id = 'test:cskill:basic_attack';
    state.classSlots[0]!.disabledSkills = [id];
    expect(GameEngine.fromState(state, registry).exportState()).toEqual(state);
    state.classSlots[0]!.disabledSkills.push(id);
    expect(() => GameEngine.fromState(state, registry)).toThrow('Duplicate classSlots.disabledSkills');
  });

  it('rejects learning outside the active job history without mutating game state', () => {
    const engine = new GameEngine(registry);
    const before = engine.exportState();
    expect(engine.dispatch({ type: 'LEARN_SKILL', skillId: 'test:cskill:power_strike' })).toEqual({ ok: false, code: 'SKILL_NOT_LEARNABLE', events: [] });
    expect(engine.exportState()).toEqual(before);
  });

  it('preserves pending respawn delay when restarting combat during the countdown', () => {
    const state = new GameEngine(registry, { seed: 1 }).exportState();
    state.bank[sword] = 1;
    const engine = GameEngine.fromState(state, registry);
    expect(engine.dispatch({ type: 'EQUIP_ITEM', slot: 'weapon', itemId: sword }).ok).toBe(true);
    expect(engine.dispatch({ type: 'START_COMBAT', monsterId: goblin }).ok).toBe(true);
    while (!engine.step(TICK_MS).some((event) => event.type === 'MONSTER_DEFEATED')) {
      // Advance until goblin dies.
    }
    expect(engine.getUiSnapshot().combat).toMatchObject({ monsterHp: 0, respawnRemainingMs: MONSTER_RESPAWN_MS });

    // Reissuing START_COMBAT on the same target must keep the pending respawn countdown.
    expect(engine.dispatch({ type: 'START_COMBAT', monsterId: goblin }).ok).toBe(true);
    expect(engine.getUiSnapshot().combat).toMatchObject({ monsterHp: 0, respawnRemainingMs: MONSTER_RESPAWN_MS });

    // Stopping and restarting the same target also respects the remaining respawn cooldown.
    expect(engine.dispatch({ type: 'STOP_ACTION' }).ok).toBe(true);
    engine.step(300);
    expect(engine.dispatch({ type: 'START_COMBAT', monsterId: goblin }).ok).toBe(true);
    expect(engine.getUiSnapshot().combat).toMatchObject({ monsterHp: 0, respawnRemainingMs: MONSTER_RESPAWN_MS - 300 });
    engine.step(MONSTER_RESPAWN_MS - 300);
    expect(engine.getUiSnapshot().combat).toMatchObject({ monsterHp: 60, respawnRemainingMs: 0 });
  });

  it.each(['gold', 'sp', 'xp'] as const)('stops cleanly before any kill rewards when %s overflows', (resource) => {
    const state = new GameEngine(registry, { seed: 1 }).exportState();
    state.bank = { [sword]: 1 };
    if (resource === 'gold') state.gold = Number.MAX_SAFE_INTEGER;
    else state.classSlots[0]![resource] = Number.MAX_SAFE_INTEGER;
    const engine = GameEngine.fromState(state, registry);
    expect(engine.dispatch({ type: 'EQUIP_ITEM', slot: 'weapon', itemId: sword }).ok).toBe(true);
    expect(engine.dispatch({ type: 'START_COMBAT', monsterId: goblin }).ok).toBe(true);

    const events = engine.step(20_000);
    expect(events).toContainEqual({ type: 'ACTION_STOPPED', reason: 'CAPACITY_LIMIT' });
    expect(events.some((event) => event.type === 'ITEM_ADDED')).toBe(false);
    expect(events.some((event) => event.type === 'GOLD_CHANGED')).toBe(false);
    expect(events.some((event) => event.type === 'MONSTER_DEFEATED')).toBe(false);
    expect(events.some((event) => event.type === 'SP_CHANGED' || event.type === 'CLASS_XP_GAINED')).toBe(false);
    expect(engine.exportState().gold).toBe(state.gold);
    expect(engine.exportState().classSlots[0]).toEqual(state.classSlots[0]);
    expect(engine.exportState().bank).toEqual({});
    expect(engine.getUiSnapshot().activeActivity).toBeNull();

    const envelope = serializeSave(engine, { revision: 1, updatedAt: 100, characterName: '测试', gameVersion: '0.1.0' });
    const reloaded = deserializeSave(envelope, registry);
    expect(reloaded.exportState()).toEqual(engine.exportState());
  });
});
