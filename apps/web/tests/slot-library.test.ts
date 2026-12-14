import { expect, test } from 'bun:test';
import { IDBFactory } from 'fake-indexeddb';
import { deserializeSave, GameEngine, xpForLevel, serializeSave, type SaveEnvelope } from '@lineage/engine';
import { getCoreGameData } from '../src/data/game-data';
import { IndexedDbAdapter } from '../src/storage/indexed-db-adapter';
import { decodeSaveCode, encodeSaveCode } from '../src/storage/save-code';
import { SlotLibrary, type ImportTarget } from '../src/storage/slot-library';
import { SaveConflictError } from '../src/storage/storage-adapter';
import { EngineWorkerHost } from '../src/worker/engine-host';
import type { WorkerMessage } from '../src/worker/protocol';
import { inspectSave } from '../src/worker/inspect-save';
import { MemoryStorage } from './memory-storage';

const { registry } = getCoreGameData();
const save = (characterName: string, revision: number) => serializeSave(new GameEngine(registry, { seed: revision }), {
  updatedAt: 100 * revision, revision, characterName, gameVersion: 'test',
});
const a = save('伊恩', 345);
const b = save('朝露', 7);
function setup() {
  const legacy = new MemoryStorage();
  const factory = new IDBFactory();
  const storage = new IndexedDbAdapter(factory, legacy);
  const other = new IndexedDbAdapter(factory, legacy);
  const locks = new Set<string>();
  const library = new SlotLibrary(storage, async value => inspectSave(value, registry), async id => {
    if (locks.has(id)) throw new SaveConflictError('SAVE_CONFLICT');
    locks.add(id);
    return () => { locks.delete(id); };
  });
  function seed(id: string, envelope: SaveEnvelope) { legacy.setItem('lineage:save:v2:' + id, JSON.stringify(envelope)); }
  return { library, storage, other, locks, seed, legacy };
}

test('first list migrates a legacy save, isolates corrupt slots and exports only the requested character', async () => {
  const { library, legacy, seed, storage } = setup();
  seed('slot-1', a);
  legacy.setItem('lineage:save:v2:slot-3', 'no JSON');
  const slots = await library.list();
  expect(slots.map(s => s.kind)).toEqual(['saved', 'empty', 'corrupt']);
  expect(slots[0]).toMatchObject({ summary: a.summary, level: 1, updatedAt: a.updatedAt });
  const result = await library.exportSlot(slots[0]!);
  expect(inspectSave(await decodeSaveCode(result.code), registry).envelope).toEqual(a);
  await expect(library.exportSlot(slots[1]!)).rejects.toThrow('SAVE_SLOT_EMPTY');
  await expect(library.exportSlot(slots[2]!)).rejects.toThrow('SAVE_INVALID');
  expect((await storage.loadSlot('slot-1')).backups).toEqual([]);
  expect(legacy.getItem('lineage:save:v2:slot-3')).toBe('no JSON');
});

test('preview and cancellation are read only, import rebases revision, preserves time and rotates per-slot backups', async () => {
  const { library, storage, locks, seed } = setup();
  seed('slot-1', a);
  seed('slot-2', b);
  const [source, target, empty] = await library.list() as ImportTarget[];
  const code = await encodeSaveCode(a);
  const original = await storage.loadSlot('slot-2');
  const preview = await library.previewImport(target!, code);
  expect(preview.target).toEqual(target!);
  expect(preview.source).toEqual({ summary: a.summary, updatedAt: a.updatedAt, level: 1 });
  await expect(library.previewImport(target!, 'bad')).rejects.toThrow('CODE_BASE64');
  expect(await storage.loadSlot('slot-2')).toEqual(original);
  expect(locks.size).toBe(0);
  await (await library.previewImport(target!, code)).commit();
  expect(await storage.loadSlot('slot-2')).toEqual({
    slotId: 'slot-2', generation: 0, revision: 8, envelope: { ...a, revision: 8 }, backups: [b],
  });
  await expect(preview.commit()).rejects.toBeInstanceOf(SaveConflictError);
  await (await library.previewImport(empty!, code)).commit();
  expect((await storage.loadSlot('slot-3')).envelope).toEqual({ ...a, revision: 1 });
  expect((await library.list())[0]).toEqual(source!);
  expect(locks.size).toBe(0);
});

test('rejects updates, delete-and-recreate ABA, locked targets, stale exports and failed writes without collateral changes', async () => {
  const { library, storage, other, seed, locks } = setup();
  seed('slot-1', a);
  seed('slot-2', b);
  const target = (await library.list())[1] as ImportTarget;
  const code = await encodeSaveCode(a);
  const preview = await library.previewImport(target, code);
  locks.add('slot-2');
  await expect(preview.commit()).rejects.toBeInstanceOf(SaveConflictError);
  locks.clear();
  const write = storage.saveSlot.bind(storage);
  storage.saveSlot = async () => { throw new Error('QUOTA'); };
  await expect(preview.commit()).rejects.toThrow('QUOTA');
  storage.saveSlot = write;
  expect(locks.size).toBe(0);
  const original = await other.loadSlot('slot-2');
  expect(original.envelope).toEqual(b);
  const newer = await other.saveSlot('slot-2', save('新进度', 8), original);
  await expect(preview.commit()).rejects.toBeInstanceOf(SaveConflictError);
  await expect(library.exportSlot(target)).rejects.toBeInstanceOf(SaveConflictError);
  const cleared = await other.deleteSlot('slot-2', newer);
  const replacement = await other.saveSlot('slot-2', save('重建', 7), cleared);
  await expect(preview.commit()).rejects.toBeInstanceOf(SaveConflictError);
  expect(await storage.loadSlot('slot-2')).toEqual(replacement);
  expect((await storage.loadSlot('slot-1')).envelope).toEqual(a);
  expect(locks.size).toBe(0);
});

test('clearing a broken legacy save cannot delete a character restored concurrently', async () => {
  const { seed, legacy, storage } = setup();
  legacy.setItem('lineage:save:v2:slot-1', 'bad');
  await expect(storage.loadSlot('slot-1')).rejects.toThrow('SAVE_INVALID');
  seed('slot-1', a);
  await expect(storage.deleteSlot('slot-1', { generation: 0, revision: null }, 'bad')).rejects.toBeInstanceOf(SaveConflictError);
  expect((await storage.loadSlot('slot-1')).envelope).toEqual(a);
});

test('海岸巡猎 survives export/import at 4/5, reaches 5/5 identically online or offline and pays once', async () => {
  const { storage, library, seed } = setup();
  const questId = 'core:quest:bounty_starter_wilds';
  const shots = 'core:item:soulshot_ng';
  const turnIn = { type: 'TURN_IN_QUEST', questId } as const;
  const initial = new GameEngine(registry, { seed: 101 }).exportState();
  initial.classSlots[0]!.xp = xpForLevel(12);
  initial.classSlots[0]!.learnedSkills = { 'core:cskill:power_strike': 1, 'core:cskill:mortal_blow': 1 };
  initial.equipment = { chest: 'core:item:leather_tunic', weapon: 'core:item:short_sword' };
  initial.bank = { [shots]: 100, 'core:item:bronze_breastplate': 1 };
  const online = GameEngine.fromState(initial, registry);
  expect(online.dispatch({ type: 'ACCEPT_QUEST', questId }).ok).toBe(true);
  expect(online.dispatch({ type: 'SET_AUTO_SHOTS', soulshotItemId: shots, spiritshotItemId: null }).ok).toBe(true);
  expect(online.dispatch({ type: 'START_COMBAT', monsterId: 'core:monster:keltir' }).ok).toBe(true);
  const count = () => online.getQuestSnapshot().active[questId]!.progress[0];
  let nowMs = 0;
  function advanceTo(kills: number) {
    while (count() !== kills && nowMs < 60000) { online.step(100); nowMs += 100; }
    expect(count()).toBe(kills);
  }
  advanceTo(4);
  expect(online.dispatch(turnIn).ok).toBe(false);
  const sourceSave = serializeSave(online, { updatedAt: nowMs, revision: 42, gameVersion: 'test', characterName: '伊恩' });
  seed('slot-1', sourceSave);
  seed('slot-2', b);
  const [from, , target] = await library.list() as ImportTarget[];
  const code = (await library.exportSlot(from!)).code;
  await library.previewImport(target!, code); // cancelled
  expect((await storage.loadSlot('slot-3')).revision).toBeNull();
  await (await library.previewImport(target!, code)).commit();
  const imported = await storage.loadSlot('slot-3');
  const before = deserializeSave(imported.envelope!, registry);
  expect(before.exportState()).toEqual(online.exportState());
  expect(before.getActionAvailability(turnIn).available).toBe(false);
  advanceTo(5);
  const messages: WorkerMessage[] = [];
  const host = new EngineWorkerHost({ registry, postMessage: m => messages.push(m), now: () => nowMs });
  host.handle({ type: 'LOAD_SAVE', requestId: 'offline', envelope: imported.envelope!, nowMs });
  const snapshot = messages.find(m => m.type === 'SAVE_SNAPSHOT')!;
  expect(snapshot.envelope.payload).toEqual(online.exportState());
  expect(snapshot.envelope.payload.bank[shots]).toBe(95);
  const saved = await storage.saveSlot('slot-3', snapshot.envelope, imported);
  messages.length = 0;
  host.handle({ type: 'LOAD_SAVE', requestId: 'again', envelope: saved.envelope!, nowMs });
  expect(messages.map(m => m.type)).toEqual(['SESSION_LOADED']);
  expect(online.getActionAvailability(turnIn).available).toBe(true);
  const gold = online.getUiSnapshot().gold;
  for (const ok of [true, false]) {
    host.handle({ type: 'DISPATCH', command: turnIn, requestId: 'turn-in' });
    expect(online.dispatch(turnIn).ok).toBe(ok);
    expect(messages.at(-1)).toMatchObject({ type: 'COMMAND_RESULT', result: { ok }, ui: { gold: gold + 13 } });
  }
  host.handle({ type: 'REQUEST_SAVE', reason: 'autosave', nowMs });
  expect(messages.at(-1)).toMatchObject({ type: 'SAVE_SNAPSHOT', envelope: { revision: 3, payload: online.exportState() } });
  expect((await storage.loadSlot('slot-1')).envelope).toEqual(sourceSave);
  expect((await storage.loadSlot('slot-2')).envelope).toEqual(b);
});

test('a future imported clock cannot freeze an existing character or replace its backups', async () => {
  const { seed, library, storage } = setup();
  seed('slot-1', a);
  const [target] = await library.list() as ImportTarget[];
  const original = await storage.loadSlot('slot-1');
  const code = await encodeSaveCode({ ...b, updatedAt: Date.now() + 86400000 });
  await expect(library.previewImport(target!, code)).rejects.toThrow('CODE_FUTURE');
  expect(await storage.loadSlot('slot-1')).toEqual(original);
});
