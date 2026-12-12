import { expect, test } from 'bun:test';
import { GameEngine } from '@lineage/engine';
import { getCoreGameData } from '../src/data/game-data';
import { gameStoreActions as store } from '../src/store/game-store';

test('boot, create, recover, dismiss summary and clear all stale projections', () => {
  const attackBeats = { player: null, monster: null };
  const engine = new GameEngine(getCoreGameData().registry);
  store.reset('booting'); expect(store.read().phase).toBe('booting');
  store.reset('character_creation'); expect(store.read().ui).toBeNull();
  store.loaded({ type: 'SESSION_LOADED', attackBeats, requestId: '1', characterName: '旅人', revision: 1, ui: engine.getUiSnapshot(), inventory: engine.getInventorySnapshot(), character: engine.getCharacterSnapshot(), quests: engine.getQuestSnapshot(), offlineSummary: null });
  expect(store.read().phase).toBe('playing');
  const inv = store.read().inventory;
  store.applyBundle({ attackBeats, ui: engine.getUiSnapshot() }, Array.from({ length: 60 }, () => ({ type: 'GOLD_CHANGED', amount: 1 })));
  expect(store.read().recentEvents).toHaveLength(50);
  expect(store.read().inventory).toBe(inv);
  store.reportProgress({ fraction: 1, requestedMs: 59999, simulatedMs: 59999 });
  expect(store.read().phase).toBe('playing'); // No summary to dismiss after a short background stall.
  store.startOffline(99_000); expect(store.read().phase).toBe('fast_forwarding');
  store.reportProgress({ fraction: 0.5, requestedMs: 99_000, simulatedMs: 49_500 });
  expect(store.read().offlineProgress.fraction).toBe(0.5);
  store.finishOffline(engine.fastForward(99_000)); expect(store.read().phase).toBe('playing');
  expect(store.read().offlineSummary?.ticks).toBe(990);
  store.dismissOfflineSummary(); expect(store.read().offlineSummary).toBeNull();
  store.patch({ phase: 'corrupted_save', loadError: 'SAVE_INVALID' });
  store.reset('character_creation'); expect(store.read().loadError).toBeNull();
  expect(store.read().inventory).toBeNull(); expect(store.read().recentEvents).toHaveLength(0);
});

test('applies tick deltas without losing unchanged character attributes or skills', () => {
  const ui = new GameEngine(getCoreGameData().registry).getUiSnapshot();
  const attackBeats = { player: null, monster: null };
  store.reset('playing');
  store.applyBundle({ ui, attackBeats });
  const { primaryStats, derivedStats, skills, ...frequent } = ui;
  store.applyBundle({ ui: { ...frequent, tick: 1 }, attackBeats });
  expect(store.read().ui?.tick).toBe(1);
  expect(store.read().ui?.primaryStats).toBe(primaryStats);
  expect(store.read().ui?.derivedStats).toBe(derivedStats);
  expect(store.read().ui?.skills).toBe(skills);
  store.applyBundle({ ui: { ...frequent, derivedStats: { ...derivedStats, pAtk: 101 } }, attackBeats });
  expect(store.read().ui?.derivedStats.pAtk).toBe(101);
});
