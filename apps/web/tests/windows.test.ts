import { expect, test } from 'bun:test';
import { GameEngine } from '@lineage/engine';
import { getCoreGameData } from '../src/data/game-data';
import { gameStoreActions as store } from '../src/store/game-store';
import { shortcutFor, windowIds, windowKeys, windowMoveFor } from '../src/store/windows';

test('raising a window keeps one instance and Escape pops only the front window', () => {
  store.reset('playing');
  store.openWindow('character');
  store.openWindow('inventory');
  const pair = store.read().windows;
  expect(pair).toEqual(['character', 'inventory']);
  store.openWindow('inventory');
  expect(store.read().windows).toBe(pair);
  store.openWindow('character');
  expect(store.read().windows).toEqual(['inventory', 'character']);
  store.closeWindow();
  expect(store.read().windows).toEqual(['inventory']);
  store.openWindow('shop');
  store.closeWindow('inventory');
  expect(store.read().windows).toEqual(['shop']);
  store.reset('character_creation');
  expect(store.read().windows).toEqual([]);
});

test('window operations preserve combat projections and worker updates preserve the stack', () => {
  const engine = new GameEngine(getCoreGameData().registry);
  const attackBeats = { player: null, monster: null };
  store.reset('playing');
  engine.dispatch({ type: 'START_COMBAT', monsterId: 'core:monster:keltir' });
  store.applyBundle({ ui: engine.getUiSnapshot(), attackBeats });
  const before = store.read().ui;
  expect(before?.activeActivity?.kind).toBe('combat');
  store.openWindow('character');
  store.openWindow('inventory');
  expect(store.read().ui).toBe(before);
  const pair = store.read().windows;
  engine.step(1000);
  store.applyBundle({ ui: engine.getUiSnapshot(), attackBeats });
  expect(store.read().windows).toBe(pair);
  const after = store.read().ui;
  store.closeWindow();
  store.closeWindow();
  expect(store.read().ui).toBe(after);
  expect(after?.tick).toBeGreaterThan(before!.tick);
  expect(after?.activeActivity).toEqual(before?.activeActivity);
});

test('shortcuts are unique and respect composition, modifiers, held keys and handled events', () => {
  const key = {
    key: 'Escape', repeat: false, isComposing: false, ctrlKey: false,
    metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false,
  };
  expect(shortcutFor(key)).toBe('close');
  expect(windowMoveFor(key)).toBeUndefined();
  expect(windowMoveFor({ ...key, key: 'ArrowLeft' })).toEqual({ x: -16, y: 0 });
  expect(windowMoveFor({ ...key, key: 'ArrowRight', repeat: true })).toEqual({ x: 16, y: 0 });
  expect(shortcutFor({ ...key, repeat: true })).toBeUndefined();
  expect(shortcutFor({ ...key, key: 'c' })).toBe('character');
  expect(shortcutFor({ ...key, key: 'i' })).toBe('inventory');
  for (const id of windowIds) {
    expect(shortcutFor({ ...key, key: windowKeys[id].toLowerCase() })).toBe(id);
  }
  for (const flag of ['isComposing', 'ctrlKey', 'metaKey', 'altKey', 'shiftKey', 'defaultPrevented']) {
    expect(shortcutFor({ ...key, key: 'c', [flag]: true })).toBeUndefined();
    expect(windowMoveFor({ ...key, key: 'ArrowLeft', [flag]: true })).toBeUndefined();
    expect(windowMoveFor({ ...key, key: 'ArrowRight', [flag]: true })).toBeUndefined();
  }
});
