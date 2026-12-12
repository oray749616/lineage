import { describe, expect, it } from 'bun:test';
import { GameEngine, xpForLevel } from '@lineage/engine';
import { createTestGameData } from './fixtures/test-pack';

const { registry } = createTestGameData();
const normal = { type: 'START_GATHERING', actionId: 'test:action:chop_normal_tree' } as const;
const oak = { type: 'START_GATHERING', actionId: 'test:action:chop_oak_tree' } as const;
const smelt = { type: 'START_CRAFTING', recipeId: 'test:recipe:smelt_bronze_bar' } as const;
const log = 'test:item:normal_log';
const ore = 'test:item:copper_ore';
const bar = 'test:item:bronze_bar';
const axe = 'test:item:bronze_axe';

describe('gathering and crafting', () => {
  it('gains logs and XP at completion, and unlocks oak at level 5', () => {
    const engine = new GameEngine(registry);
    expect(xpForLevel(1)).toBe(0);
    expect(xpForLevel(2)).toBe(332);
    expect(engine.dispatch(oak)).toEqual({ ok: false, code: 'LEVEL_REQUIRED', events: [] });
    expect(engine.dispatch(normal).ok).toBe(true);
    expect(engine.step(2999)).toEqual([]);
    expect(engine.step(1)).toContainEqual({ type: 'ITEM_ADDED', itemId: log, quantity: 1 });
    expect(engine.exportState().skills['core:skill:mining']).toBe(40);
    const batches = Math.ceil(xpForLevel(5) / 40) - 1;
    expect(engine.step(batches * 3000)).toContainEqual({ type: 'SKILL_LEVEL_UP', skillId: 'core:skill:mining', level: 5 });
    expect(engine.dispatch(oak).ok).toBe(true);
    engine.step(4500);
    expect(engine.exportState().bank['test:item:oak_log']).toBe(1);
  });

  it('recalculates the gathering interval after equipping and unequipping the axe', () => {
    const state = new GameEngine(registry).exportState();
    state.bank[axe] = 1;
    const engine = GameEngine.fromState(state, registry);
    expect(engine.dispatch(normal).ok).toBe(true);
    expect(engine.getUiSnapshot().actionProgress?.intervalMs).toBe(3000);
    expect(engine.dispatch({ type: 'EQUIP_ITEM', itemId: axe, slot: 'weapon' })).toEqual({
      ok: true, events: [{ type: 'ITEM_REMOVED', itemId: axe, quantity: 1 }],
    });
    expect(engine.getUiSnapshot().actionProgress?.intervalMs).toBe(2700);
    expect(engine.step(2699)).toEqual([]);
    expect(engine.step(1)).toContainEqual({ type: 'ITEM_ADDED', itemId: log, quantity: 1 });
    expect(engine.dispatch({ type: 'UNEQUIP_SLOT', slot: 'weapon' }).ok).toBe(true);
    expect(engine.getUiSnapshot().actionProgress?.intervalMs).toBe(3000);
  });

  it('routes herbalism and alchemy through their own interval modifiers and skill XP', () => {
    const state = new GameEngine(registry).exportState();
    state.bank[axe] = 1;
    const engine = GameEngine.fromState(state, registry);
    expect(engine.dispatch({ type: 'EQUIP_ITEM', slot: 'weapon', itemId: axe }).ok).toBe(true);
    expect(engine.dispatch({ type: 'START_GATHERING', actionId: 'test:action:herbs' }).ok).toBe(true);
    expect(engine.getUiSnapshot().actionProgress?.intervalMs).toBe(800);
    engine.step(800);
    expect(engine.getUiSnapshot().skills['core:skill:herbalism'].xp).toBe(20);
    expect(engine.dispatch({ type: 'START_CRAFTING', recipeId: 'test:recipe:brew' }).ok).toBe(true);
    expect(engine.getUiSnapshot().actionProgress?.intervalMs).toBe(900);
    engine.step(900);
    expect(engine.getUiSnapshot().skills['core:skill:alchemy'].xp).toBe(32);
    expect(engine.getInventorySnapshot().bank).toEqual({ 'test:item:hp_potion': 1 });
  });

  it('makes exactly two bars with exact inputs and stops before a third', () => {
    const empty = new GameEngine(registry);
    expect(empty.dispatch(smelt)).toEqual({ ok: false, code: 'OUT_OF_MATERIALS', events: [] });
    const state = empty.exportState();
    state.bank = { [log]: 2, [ore]: 2 };
    const engine = GameEngine.fromState(state, registry);
    expect(engine.dispatch(smelt).ok).toBe(true);
    const events = engine.step(10_000);
    expect(events.filter((event) => event.type === 'ACTION_STOPPED')).toEqual([{ type: 'ACTION_STOPPED', reason: 'OUT_OF_MATERIALS' }]);
    expect(engine.exportState().bank).toEqual({ [bar]: 2 });
    expect(engine.exportState().skills['core:skill:smithing']).toBe(120);
    expect(engine.getUiSnapshot().activeActivity).toBeNull();
  });

  it('stops before granting items or consuming ingredients when skill XP would overflow', () => {
    const state = new GameEngine(registry).exportState();
    state.skills['core:skill:mining'] = Number.MAX_SAFE_INTEGER;
    state.skills['core:skill:smithing'] = Number.MAX_SAFE_INTEGER;
    state.bank = { [log]: 1, [ore]: 1 };
    const engine = GameEngine.fromState(state, registry);
    expect(engine.dispatch(normal).ok).toBe(true);
    expect(engine.step(3000)).toEqual([{ type: 'ACTION_STOPPED', reason: 'CAPACITY_LIMIT' }]);
    expect(engine.dispatch(smelt)).toEqual({ ok: false, code: 'CAPACITY_LIMIT', events: [] });
    expect(engine.exportState()).toMatchObject({ bank: state.bank, skills: state.skills });
  });

  it('checks output stack capacity before consuming crafting ingredients', () => {
    const fullState = new GameEngine(registry).exportState();
    fullState.bank = { [log]: 1, [ore]: 1, [bar]: Number.MAX_SAFE_INTEGER };
    const fullEngine = GameEngine.fromState(fullState, registry);
    expect(fullEngine.dispatch(smelt)).toEqual({ ok: false, code: 'CAPACITY_LIMIT', events: [] });
    expect(fullEngine.exportState().bank).toEqual({ [log]: 1, [ore]: 1, [bar]: Number.MAX_SAFE_INTEGER });

    const nearFullState = new GameEngine(registry).exportState();
    nearFullState.bank = { [log]: 2, [ore]: 2, [bar]: Number.MAX_SAFE_INTEGER - 1 };
    const nearFullEngine = GameEngine.fromState(nearFullState, registry);
    expect(nearFullEngine.dispatch(smelt).ok).toBe(true);
    const events = nearFullEngine.step(10_000);
    expect(events.filter((event) => event.type === 'ACTION_STOPPED')).toEqual([{ type: 'ACTION_STOPPED', reason: 'CAPACITY_LIMIT' }]);
    expect(nearFullEngine.exportState().bank).toEqual({ [log]: 1, [ore]: 1, [bar]: Number.MAX_SAFE_INTEGER });
    expect(nearFullEngine.getUiSnapshot().activeActivity).toBeNull();
  });
});
