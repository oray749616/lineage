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
const food = 'test:item:cooked_shrimp';
const sword = 'test:item:bronze_sword';

describe('combat and jobs', () => {
  it('kills a goblin, grants rewards, and respawns after the delay', () => {
    const state = new GameEngine(registry, { seed: 1 }).exportState();
    state.bank = { [sword]: 1, [food]: 30 };
    const engine = GameEngine.fromState(state, registry);
    expect(engine.dispatch({ type: 'EQUIP_ITEM', slot: 'weapon', itemId: sword }).ok).toBe(true);
    expect(engine.dispatch({ type: 'SET_AUTO_EAT_FOOD', itemId: food, thresholdPct: 0.5 }).ok).toBe(true);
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
    expect(engine.exportState()).toMatchObject({ skills: { 'core:skill:combat': 30 }, jobs: { [novice]: 30 }, monstersDefeated: { [goblin]: 1 } });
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
    expect(engine.dispatch({ type: 'SET_AUTO_EAT_FOOD', itemId: food, thresholdPct: 0.5 }).ok).toBe(true);
    expect(engine.dispatch({ type: 'START_COMBAT', monsterId: wolf }).ok).toBe(true);
    const events = engine.step(60_000);
    expect(events.filter((event) => event.type === 'COMBAT_HEAL')).toEqual([
      { type: 'COMBAT_HEAL', target: 'player', source: 'food', itemId: food, amount: 25 },
    ]);
    expect(events).toContainEqual({ type: 'PLAYER_DEFEATED', monsterId: wolf });
    expect(events).toContainEqual({ type: 'ACTION_STOPPED', reason: 'PLAYER_DEFEATED' });
    expect(engine.exportState().bank).toEqual({});
    expect(engine.getUiSnapshot().activeActivity).toBeNull();
    expect(engine.step(60_000)).toEqual([]);
  });

  it('gates a job on level, applies its passive, and executes both skill effects', () => {
    const initial = new GameEngine(registry);
    const switchJob = { type: 'SWITCH_JOB', jobId: warrior } as const;
    expect(initial.dispatch(switchJob)).toEqual({ ok: false, code: 'JOB_LOCKED', events: [] });
    const state = initial.exportState();
    state.jobs[novice] = xpForLevel(5);
    state.combat.playerHp = 50;
    const engine = GameEngine.fromState(state, registry);
    expect(engine.dispatch(switchJob).ok).toBe(true);
    expect(engine.getUiSnapshot().combat.playerMaxHp).toBe(110);
    expect(engine.dispatch({ type: 'START_COMBAT', monsterId: goblin }).ok).toBe(true);
    const events = engine.step(2400);
    const skillId = 'test:cskill:power_strike';
    const attack = events.filter((event) => event.type === 'COMBAT_ATTACK').find((event) => event.skillId === skillId);
    expect(attack?.damage).toBeGreaterThan(0);
    expect(events).toContainEqual({ type: 'COMBAT_HEAL', target: 'player', source: 'skill', skillId, amount: Math.round((attack?.damage ?? 0) * 0.25) });
  });

  it('requires reaching a prerequisite job even when minLevel is 1', () => {
    const engine = new GameEngine(registry);
    expect(engine.dispatch({ type: 'SWITCH_JOB', jobId: warrior })).toEqual({ ok: false, code: 'JOB_LOCKED', events: [] });
    expect(engine.dispatch({ type: 'SWITCH_JOB', jobId: paladin })).toEqual({ ok: false, code: 'JOB_LOCKED', events: [] });

    const state = engine.exportState();
    state.jobs[novice] = xpForLevel(5);
    const unlocked = GameEngine.fromState(state, registry);
    expect(unlocked.dispatch({ type: 'SWITCH_JOB', jobId: paladin })).toEqual({ ok: false, code: 'JOB_LOCKED', events: [] });
    expect(unlocked.dispatch({ type: 'SWITCH_JOB', jobId: warrior }).ok).toBe(true);
    expect(unlocked.dispatch({ type: 'SWITCH_JOB', jobId: paladin }).ok).toBe(true);
    expect(unlocked.getUiSnapshot().activeJobId).toBe(paladin);
  });

  it('counts equipped items for ITEM_OWNED prerequisites without consuming equipped items in crafting', () => {
    const state = new GameEngine(registry).exportState();
    state.bank[sword] = 1;
    const engine = GameEngine.fromState(state, registry);
    expect(engine.dispatch({ type: 'SWITCH_JOB', jobId: bladeMaster }).ok).toBe(true);
    expect(engine.dispatch({ type: 'SWITCH_JOB', jobId: novice }).ok).toBe(true);
    expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: sword, slot: 'weapon' }).ok).toBe(true);
    expect(engine.getInventorySnapshot().bank[sword]).toBeUndefined();
    expect(engine.dispatch({ type: 'SWITCH_JOB', jobId: bladeMaster }).ok).toBe(true);
    expect(engine.dispatch({ type: 'UNEQUIP_SLOT', slot: 'weapon' }).ok).toBe(true);
    expect(engine.dispatch({ type: 'SWITCH_JOB', jobId: novice }).ok).toBe(true);
    expect(engine.dispatch({ type: 'SWITCH_JOB', jobId: bladeMaster }).ok).toBe(true);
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

  it('stops cleanly in a saveable state without partial rewards when kill gold overflows', () => {
    const state = new GameEngine(registry, { seed: 1 }).exportState();
    state.bank = { [sword]: 1 };
    state.gold = Number.MAX_SAFE_INTEGER;
    const engine = GameEngine.fromState(state, registry);
    expect(engine.dispatch({ type: 'EQUIP_ITEM', slot: 'weapon', itemId: sword }).ok).toBe(true);
    expect(engine.dispatch({ type: 'START_COMBAT', monsterId: goblin }).ok).toBe(true);

    const events = engine.step(20_000);
    expect(events).toContainEqual({ type: 'ACTION_STOPPED', reason: 'CAPACITY_LIMIT' });
    expect(events.some((event) => event.type === 'ITEM_ADDED')).toBe(false);
    expect(events.some((event) => event.type === 'GOLD_CHANGED')).toBe(false);
    expect(events.some((event) => event.type === 'MONSTER_DEFEATED')).toBe(false);
    expect(engine.exportState().gold).toBe(Number.MAX_SAFE_INTEGER);
    expect(engine.exportState().bank).toEqual({});
    expect(engine.getUiSnapshot().activeActivity).toBeNull();

    const envelope = serializeSave(engine, { revision: 1, updatedAt: 100, characterName: '测试', gameVersion: '0.1.0' });
    const reloaded = deserializeSave(envelope, registry);
    expect(reloaded.exportState()).toEqual(engine.exportState());
  });
});
