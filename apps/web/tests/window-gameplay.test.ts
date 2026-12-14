import { expect, test } from 'bun:test';
import { GameEngine, serializeSave, xpForLevel, type GameCommand, type GameEvent } from '@lineage/engine';
import { getCoreGameData } from '../src/data/game-data';
import { compareItems, modifierValue } from '../src/data/item-details';
import { gameStoreActions as store } from '../src/store/game-store';
import { EngineWorkerHost } from '../src/worker/engine-host';

const { registry } = getCoreGameData();
const bronze = 'core:item:bronze_breastplate';
const leather = 'core:item:leather_tunic';
const shots = 'core:item:soulshot_ng';
const questId = 'core:quest:bounty_starter_wilds';

function fixture() {
  const state = new GameEngine(registry, { seed: 101 }).exportState();
  state.classSlots[0]!.xp = xpForLevel(12);
  state.classSlots[0]!.learnedSkills = { 'core:cskill:power_strike': 1, 'core:cskill:mortal_blow': 1 };
  state.bank = { [bronze]: 1, [shots]: 100 };
  state.equipment = { chest: leather, weapon: 'core:item:short_sword' };
  return GameEngine.fromState(state, registry);
}

function session() {
  let now = 0;
  const engine = fixture();
  const events: GameEvent[] = [];
  store.reset('playing');
  const host = new EngineWorkerHost({
    registry, now: () => now,
    postMessage(message) {
      switch (message.type) {
        case 'SESSION_LOADED': store.loaded(message); break;
        case 'COMMAND_RESULT':
          expect(message.result.ok).toBe(true);
          store.applyBundle(message, message.result.events);
          break;
        case 'TICK_UPDATE':
          events.push(...message.events);
          store.applyBundle(message, message.events, 'tick');
          break;
        case 'SESSION_ERROR': throw new Error(message.message);
      }
    },
  });
  const envelope = serializeSave(engine, { revision: 1, updatedAt: now, characterName: '伊恩', gameVersion: '0.1.0' });
  host.handle({ type: 'LOAD_SAVE', requestId: 'load', nowMs: now, envelope });
  function dispatch(command: GameCommand) {
    host.handle({ type: 'DISPATCH', requestId: 'command', command });
    expect(engine.dispatch(command).ok).toBe(true);
  }
  return { engine, events, dispatch, tick() { now += 100; host.tick(); return engine.step(100); } };
}

test('single-item comparison excludes armor sets, preserves removed stats and formats rates', () => {
  const chest = registry.items.get(bronze)!;
  const tunic = registry.items.get(leather)!;
  expect(compareItems(chest, tunic)).toEqual([
    { stat: 'pDef', current: '+4', previous: '+3', delta: 1, difference: '+1' },
  ]);
  expect(compareItems(tunic, chest)[0]?.difference).toBe('-1');
  expect(compareItems({ ...chest, modifiers: [] }, tunic)[0]?.difference).toBe('-3');
  expect(modifierValue({ stat: 'pCritRate', op: 'flat', value: 0.025 })).toBe('+2.5%');
});

test('disabled skills retain their priority and can be enabled again via the Worker', () => {
  const { dispatch } = session();
  const skillId = 'core:cskill:power_strike';
  dispatch({ type: 'SET_SKILL_BAR', skillIds: [skillId] });
  dispatch({ type: 'TOGGLE_SKILL', skillId, enabled: false });
  expect(store.read().character?.classSlots[0]?.disabledSkills).toEqual([skillId]);
  dispatch({ type: 'TOGGLE_SKILL', skillId, enabled: true });
  expect(store.read().character?.classSlots[0]?.disabledSkills).toEqual([]);
  expect(store.read().character?.classSlots[0]?.skillBar).toEqual([skillId]);
});

test('inventory alone equips and removes gear while both projections stay current', () => {
  const { engine, dispatch } = session();
  store.openWindow('inventory');
  const prior = store.read().ui!.derivedStats.pDef;
  dispatch({ type: 'EQUIP_ITEM', itemId: bronze, slot: 'chest' });
  expect(store.read().inventory?.equipment.chest).toBe(bronze);
  expect(store.read().inventory?.bank[leather]).toBe(1);
  expect(store.read().ui?.derivedStats.pDef).toBeGreaterThan(prior);
  store.openWindow('character');
  dispatch({ type: 'UNEQUIP_SLOT', slot: 'chest' });
  expect(store.read().inventory?.bank[bronze]).toBe(1);
  expect(store.read().inventory?.equipment.chest).toBeUndefined();
  expect(store.read().ui?.derivedStats).toEqual(engine.getUiSnapshot().derivedStats);
  expect(store.read().combatLog).toEqual([]);
});

test('window changes preserve tick order, supplies, loot and the exact bounty turn-in boundary', () => {
  const { engine, dispatch, tick, events } = session();
  const skillIds = ['core:cskill:power_strike', 'core:cskill:mortal_blow'];
  dispatch({ type: 'SET_SKILL_BAR', skillIds });
  expect(store.read().character?.classSlots[0]?.skillBar).toEqual(skillIds);
  dispatch({ type: 'ACCEPT_QUEST', questId });
  dispatch({ type: 'SET_AUTO_SHOTS', soulshotItemId: shots, spiritshotItemId: null });
  dispatch({ type: 'START_COMBAT', monsterId: 'core:monster:keltir' });
  const expected: GameEvent[] = [];
  const turnIn = { type: 'TURN_IN_QUEST', questId } as const;
  let kills = 0;
  for (let i = 0; i < 600 && kills < 5; i++) {
    const before = store.read().combatLog;
    switch (i % 5) {
      case 0: store.openWindow('character'); break;
      case 1: store.openWindow('inventory'); break;
      case 2: store.openWindow('character'); break;
      default: store.closeWindow();
    }
    expect(store.read().combatLog).toBe(before);
    const next = tick();
    expected.push(...next);
    if (!next.some(e => e.type === 'MONSTER_DEFEATED')) continue;
    kills++;
    expect(store.read().quests?.active[questId]?.progress).toEqual([kills]);
    expect(store.read().trackedQuestId).toBe(questId);
    expect(engine.getActionAvailability(turnIn).available).toBe(kills === 5);
    if (kills === 4) expect(engine.dispatch(turnIn).ok).toBe(false);
  }
  expect(kills).toBe(5);
  expect(events).toEqual(expected);
  expect(store.read().ui).toEqual(engine.getUiSnapshot());
  expect(store.read().inventory).toEqual(engine.getInventorySnapshot());
  expect(store.read().inventory?.bank[shots]).toBe(95);
  expect(events.some(e => e.type === 'ITEM_ADDED')).toBe(true);
  const log = store.read().combatLog;
  expect(log.map(row => row.event)).toEqual(expected.slice(-50));
  dispatch(turnIn);
  expect(store.read().trackedQuestId).toBeNull();
  expect(store.read().combatLog).toBe(log);
});

test('combat log drops its oldest entries and clears on session reset', () => {
  const { dispatch, tick, events } = session();
  dispatch({ type: 'START_COMBAT', monsterId: 'core:monster:keltir' });
  for (let i = 0; i < 600; i++) tick();
  expect(events.length).toBeGreaterThan(50);
  expect(store.read().combatLog.map(row => row.event)).toEqual(events.slice(-50));
  store.reset('playing');
  expect(store.read().combatLog).toEqual([]);
});
