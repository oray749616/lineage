import { describe, expect, it } from 'bun:test';
import { deserializeSave, GameEngine, MAX_OFFLINE_MS, serializeSave, TICK_MS } from '@lineage/engine';
import { createTestGameData } from './fixtures/test-pack';

const { registry } = createTestGameData();
const log = 'test:item:normal_log';
const goblin = 'test:monster:goblin';
const food = 'test:item:cooked_shrimp';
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

describe('deterministic offline catch-up', () => {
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

  it('matches 24h of online combat including loot, auto-eat, and job XP', () => {
    const state = new GameEngine(registry, { seed: 987654 }).exportState();
    state.bank = { [sword]: 1, [food]: 500 };
    const online = GameEngine.fromState(state, registry);
    expect(online.dispatch({ type: 'EQUIP_ITEM', slot: 'weapon', itemId: sword }).ok).toBe(true);
    expect(online.dispatch({ type: 'SET_AUTO_EAT_FOOD', itemId: food, thresholdPct: 0.7 }).ok).toBe(true);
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
    expect(summary.jobXpGained).toEqual(result.jobs);
    verifyNumbers(result);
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
