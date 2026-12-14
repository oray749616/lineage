import { expect, test } from 'bun:test';
import { IDBFactory } from 'fake-indexeddb';
import { GameEngine, serializeSave } from '@lineage/engine';
import { getCoreGameData } from '../src/data/game-data';
import { GameRuntime } from '../src/runtime/game-runtime';
import { IndexedDbAdapter } from '../src/storage/indexed-db-adapter';
import { decodeSaveCode } from '../src/storage/save-code';
import { SaveConflictError } from '../src/storage/storage-adapter';
import { gameStoreActions as state } from '../src/store/game-store';
import { EngineWorkerHost } from '../src/worker/engine-host';
import { inspectSave } from '../src/worker/inspect-save';
import type { WorkerMessage, WorkerRequest } from '../src/worker/protocol';
import { MemoryStorage } from './memory-storage';

const { registry } = getCoreGameData();
const character = (characterName: string) => ({
  characterName, raceId: 'core:race:human', starterJobId: 'core:job:human_fighter',
});
const entry = (index: number) => state.read().slots[index]!;
const gather = { type: 'START_GATHERING', actionId: 'core:action:mine_copper_ore' } as const;

class TestWorker {
  onmessage?: (event: { data: WorkerMessage }) => void;
  stopped = false;
  readonly host = new EngineWorkerHost({ registry, now: Date.now, postMessage: data => this.onmessage?.({ data }) });
  postMessage(request: WorkerRequest) { this.host.handle(request); }
  terminate() { this.stopped = true; }
}

function setup() {
  const factory = new IDBFactory();
  const legacy = new MemoryStorage();
  const storage = new IndexedDbAdapter(factory, legacy);
  const other = new IndexedDbAdapter(factory, legacy);
  const workers: TestWorker[] = [];
  const locks = new Set<string>();
  const runtime = new GameRuntime(() => storage, () => {
    const worker = new TestWorker();
    workers.push(worker);
    return worker as unknown as Worker;
  }, async id => {
    if (locks.has(id)) throw new SaveConflictError('SAVE_CONFLICT');
    locks.add(id);
    return () => { locks.delete(id); };
  });
  return { runtime, storage, other, locks, workers, legacy };
}

test('A → B → A drains in-flight writes, isolates locks, autosaves, UI and the latest five backups', async () => {
  const { runtime, storage, locks, workers } = setup();
  await runtime.init();
  await runtime.openSlot(entry(0));
  await runtime.createCharacter(character('伊恩'));
  state.openWindow('character');
  expect((await runtime.dispatch(gather)).ok).toBe(true);
  const exported = await runtime.exportCurrent();
  expect(exported.summary.activeActionId).toBe(gather.actionId);
  expect(inspectSave(await decodeSaveCode(exported.code), registry).envelope).toEqual((await storage.loadSlot('slot-1')).envelope!);
  const old = workers[0]!;
  const pending = runtime.saveNow();
  const leaving = runtime.returnToSlots();
  expect((await runtime.dispatch({ type: 'STOP_ACTION' })).ok).toBe(false);
  await Promise.all([pending, leaving]);
  expect(locks.size).toBe(0);
  expect(old.stopped).toBe(true);
  expect(entry(0)).toMatchObject({ revision: 4, summary: { characterName: '伊恩', activeActionId: gather.actionId } });
  await runtime.openSlot(entry(1));
  await runtime.createCharacter(character('朝露'));
  expect([...locks]).toEqual(['slot-2']);
  expect(state.read().windows).toEqual([]);
  const a = await storage.loadSlot('slot-1');
  old.onmessage?.({ data: { type: 'SAVE_SNAPSHOT', envelope: a.envelope!, reason: 'autosave' } });
  old.onmessage?.({ data: { type: 'SESSION_ERROR', code: 'SAVE_INVALID', message: 'late', requestId: 'late' } });
  for (let i = 0; i < 7; i++) await runtime.saveNow();
  await runtime.returnToSlots();
  expect(await storage.loadSlot('slot-1')).toEqual(a);
  const b = await storage.loadSlot('slot-2');
  expect(b.revision).toBe(9);
  expect(b.backups.map(e => e.summary.characterName)).toEqual(Array(5).fill('朝露'));
  expect((await runtime.exportSlot(entry(0))).summary.characterName).toBe('伊恩');
  await runtime.openSlot(entry(0));
  expect(state.read().characterName).toBe('伊恩');
  expect([...locks]).toEqual(['slot-1']);
  await runtime.returnToSlots();
  expect(await storage.loadSlot('slot-2')).toEqual(b);
  runtime.dispose();
});

test('a failed switch keeps the session for retry, a concurrent writer stops persistence but preserves an export', async () => {
  const { runtime, storage, other, workers } = setup();
  await runtime.init();
  await runtime.openSlot(entry(0));
  await runtime.createCharacter(character('甲'));
  const write = storage.saveSlot.bind(storage);
  storage.saveSlot = async () => { throw new Error('QUOTA'); };
  await runtime.returnToSlots();
  expect(state.read()).toMatchObject({ phase: 'playing', switching: false, saveFailed: true, characterName: '甲' });
  expect(workers[0]!.stopped).toBe(false);
  storage.saveSlot = write;
  await runtime.saveNow();
  expect(state.read().saveFailed).toBe(false);
  const base = await other.loadSlot('slot-1');
  const winner = await other.saveSlot('slot-1', { ...base.envelope!, revision: base.revision! + 1 }, base);
  expect((await runtime.dispatch(gather)).ok).toBe(true);
  await runtime.returnToSlots();
  expect(state.read()).toMatchObject({ phase: 'save_conflict', switching: false, hasRescue: true });
  expect((await runtime.exportRescue()).summary.activeActionId).toBe(gather.actionId);
  expect(await other.loadSlot('slot-1')).toEqual(winner);
  await runtime.returnToSlots();
  await runtime.openSlot(entry(1));
  expect(state.read().phase).toBe('character_creation');
  runtime.dispose();
});

test('a busy or corrupt slot does not block another, recovery and reset target only the selected generation', async () => {
  const { runtime, storage, locks, workers, legacy } = setup();
  const good = serializeSave(new GameEngine(registry), { updatedAt: Date.now(), revision: 2, gameVersion: 'test', characterName: '旧角色' });
  legacy.setItem('lineage:save:v2:slot-1', JSON.stringify(good));
  const original = await storage.loadSlot('slot-1');
  const broken = await storage.saveSlot('slot-1', { ...good, revision: 3, checksum: 'broken' }, original);
  await runtime.init();
  expect(entry(0).kind).toBe('corrupt');
  locks.add('slot-1');
  await runtime.openSlot(entry(0));
  expect(state.read().phase).toBe('save_conflict');
  await runtime.returnToSlots();
  await runtime.openSlot(entry(1));
  await runtime.createCharacter(character('保留'));
  await runtime.returnToSlots();
  const preserved = await storage.loadSlot('slot-2');
  locks.delete('slot-1');
  await runtime.openSlot(entry(0));
  expect(state.read()).toMatchObject({ phase: 'corrupted_save', backups: [{ name: '旧角色', index: 0 }] });
  runtime.restoreBackup(0);
  await runtime.returnToSlots();
  expect(entry(0)).toMatchObject({ kind: 'saved', summary: good.summary, revision: 5 });
  await runtime.openSlot(entry(0));
  const prior = workers.at(-1)!;
  await runtime.resetCurrentSlot();
  expect(state.read().phase).toBe('character_creation');
  await runtime.createCharacter(character('重建'));
  prior.onmessage?.({ data: { type: 'SAVE_SNAPSHOT', reason: 'visibility', envelope: good } });
  await runtime.returnToSlots();
  expect(await storage.loadSlot('slot-1')).toMatchObject({ generation: broken.generation + 1, revision: 2, envelope: { summary: { characterName: '重建' } } });
  expect(await storage.loadSlot('slot-2')).toEqual(preserved);
  runtime.dispose();
});

test('recovery cannot clear a legacy slot repaired in another tab after listing', async () => {
  const { runtime, legacy, other } = setup();
  const key = 'lineage:save:v2:slot-1';
  legacy.setItem(key, 'broken');
  await runtime.init();
  expect(entry(0).kind).toBe('corrupt');
  const repaired = serializeSave(new GameEngine(registry), { updatedAt: Date.now(), revision: 1, gameVersion: 'test', characterName: '已恢复' });
  legacy.setItem(key, JSON.stringify(repaired));
  await runtime.openSlot(entry(0));
  expect(state.read().phase).toBe('save_conflict');
  await runtime.resetCurrentSlot();
  expect((await other.loadSlot('slot-1')).envelope).toEqual(repaired);
  runtime.dispose();
});

test('conflict export waits for the final snapshot, including commands issued during the losing write', async () => {
  const { runtime, storage, workers } = setup();
  await runtime.init();
  await runtime.openSlot(entry(0));
  await runtime.createCharacter(character('甲'));
  const worker = workers[0]!;
  let failWrite!: () => void;
  storage.saveSlot = () => new Promise((_, reject) => { failWrite = () => reject(new SaveConflictError('SAVE_CONFLICT')); });
  const pending = runtime.saveNow();
  expect((await runtime.dispatch(gather)).ok).toBe(true);
  const receive = worker.onmessage!;
  let final: Extract<WorkerMessage, { type: 'SAVE_SNAPSHOT' }> | undefined;
  worker.onmessage = event => {
    if (event.data.type === 'SAVE_SNAPSHOT') final = event.data;
    else receive(event);
  };
  failWrite();
  await expect(pending).rejects.toBeInstanceOf(SaveConflictError);
  expect(final).toBeDefined();
  expect(state.read().hasRescue).toBe(false);
  await expect(runtime.exportRescue()).rejects.toThrow('NOT_READY');
  receive({ data: { ...final!, requestId: 'unrelated' } });
  expect(state.read().hasRescue).toBe(false);
  receive({ data: final! });
  expect(state.read()).toMatchObject({ hasRescue: true, phase: 'save_conflict' });
  const rescue = await runtime.exportRescue();
  expect(inspectSave(await decodeSaveCode(rescue.code), registry).envelope).toEqual(final!.envelope);
  expect(rescue.summary.activeActionId).toBe(gather.actionId);
  runtime.dispose();
});

test('failed final capture explicitly identifies the last available snapshot as partial', async () => {
  const { runtime, storage, workers } = setup();
  await runtime.init();
  await runtime.openSlot(entry(0));
  await runtime.createCharacter(character('甲'));
  const worker = workers[0]!;
  storage.saveSlot = async () => {
    worker.host.handle({ type: 'RESET_SESSION', requestId: 'interrupt' });
    throw new SaveConflictError('SAVE_CONFLICT');
  };
  await runtime.returnToSlots();
  expect(state.read()).toMatchObject({ phase: 'save_conflict', hasRescue: true, loadError: 'RESCUE_PARTIAL' });
  expect((await runtime.exportRescue()).summary.characterName).toBe('甲');
  runtime.dispose();
});
