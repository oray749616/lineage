import { expect, test } from 'bun:test';
import { GameEngine } from '@lineage/engine';
import { currentObjective, getCoreGameData } from '../src/data/game-data';
import { gameStoreActions as store } from '../src/store/game-store';

const bounty = 'core:quest:bounty_starter_wilds';
const milestone = 'core:quest:milestone_01_first_hunt';
const attackBeats = { player: null, monster: null };

test('tracking survives partial updates, switches on request and falls back after turn-in', () => {
  const engine = new GameEngine(getCoreGameData().registry);
  const sync = () => store.applyBundle({
    attackBeats, ui: engine.getUiSnapshot(), quests: engine.getQuestSnapshot(),
  });
  store.reset('playing');
  sync();
  expect(store.read().trackedQuestId).toBeNull();
  engine.dispatch({ type: 'ACCEPT_QUEST', questId: bounty });
  engine.dispatch({ type: 'ACCEPT_QUEST', questId: milestone });
  sync();
  expect(store.read().trackedQuestId).toBe(bounty);
  store.trackQuest(milestone);
  store.trackQuest('unknown');
  engine.dispatch({ type: 'START_COMBAT', monsterId: 'core:monster:keltir' });
  store.applyBundle({ ui: engine.getUiSnapshot(), attackBeats });
  expect(store.read().trackedQuestId).toBe(milestone);
  engine.fastForward(60_000);
  sync();
  expect(store.read().trackedQuestId).toBe(milestone);
  expect(store.read().quests?.active[milestone]?.progress).toEqual([3]);
  expect(engine.dispatch({ type: 'TURN_IN_QUEST', questId: milestone }).ok).toBe(true);
  sync();
  expect(store.read().trackedQuestId).toBe(bounty);
  engine.dispatch({ type: 'ABANDON_QUEST', questId: bounty });
  sync();
  expect(store.read().trackedQuestId).toBeNull();
});

test('the HUD follows the first outstanding objective and keeps the final count visible', () => {
  const questId = 'core:quest:milestone_02_life_skills';
  expect(currentObjective(questId, [2, 0])).toMatchObject({
    goal: { type: 'GATHER_ACTION', qty: 3 }, count: 2,
  });
  expect(currentObjective(questId, [3, 0])).toMatchObject({
    goal: { type: 'CRAFT_ITEM', qty: 1 }, count: 0,
  });
  expect(currentObjective(questId, [3, 1])?.count).toBe(1);
  expect(currentObjective(bounty, [4])).toMatchObject({ goal: { qty: 5 }, count: 4 });
  expect(currentObjective(bounty, [5])).toMatchObject({ goal: { qty: 5 }, count: 5 });
  expect(currentObjective('missing', [])).toBeUndefined();
});

test('stopping activity clears the active cycle while retaining quest progress', () => {
  const engine = new GameEngine(getCoreGameData().registry);
  engine.dispatch({ type: 'ACCEPT_QUEST', questId: bounty });
  engine.dispatch({ type: 'START_COMBAT', monsterId: 'core:monster:keltir' });
  engine.fastForward(20_000);
  const before = engine.getQuestSnapshot();
  expect(before.active[bounty]!.progress[0]).toBeGreaterThan(0);
  engine.dispatch({ type: 'STOP_ACTION' });
  expect(engine.getUiSnapshot().activeActivity).toBeNull();
  expect(engine.getQuestSnapshot()).toEqual(before);
});
