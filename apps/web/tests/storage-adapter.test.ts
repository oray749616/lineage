import { expect, test } from 'bun:test';
import { IDBFactory } from 'fake-indexeddb';
import { GameEngine, serializeSave } from '@lineage/engine';
import { getCoreGameData } from '../src/data/game-data';
import { IndexedDbAdapter } from '../src/storage/indexed-db-adapter';
import { CorruptedSaveError, DEFAULT_SLOT_ID as id, SaveConflictError } from '../src/storage/storage-adapter';

class MemoryStorage implements Storage {
  private data = new Map<string, string>();
  get length() { return this.data.size; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
  clear() { this.data.clear(); }
  setItem(k: string, v: string) { this.data.set(k, v); }
  getItem(k: string) { return this.data.get(k) ?? null; }
  removeItem(k: string) { this.data.delete(k); }
}

const key = `lineage:save:v2:${id}`;
const engine = new GameEngine(getCoreGameData().registry, { seed: 123 });
const save = (revision: number) => serializeSave(engine, { revision, updatedAt: 123, gameVersion: 'test', characterName: '阿兰' });

test('round-trips a slot, migrates the legacy envelope once and retains five previous revisions', async () => {
  const backend = new MemoryStorage();
  backend.setItem('unrelated', 'keep');
  backend.setItem(key, JSON.stringify(save(1)));
  const adapter = new IndexedDbAdapter(new IDBFactory(), backend);
  let slot = await adapter.loadSlot(id);
  expect(slot.envelope).toEqual(save(1));
  expect((await adapter.loadSlot('other')).envelope).toBeNull();
  for (let revision = 2; revision <= 8; revision++) slot = await adapter.saveSlot(id, save(revision), slot);
  expect((await adapter.loadSlot(id)).backups.map(e => e.revision)).toEqual([7, 6, 5, 4, 3]);
  expect(await adapter.listSlots()).toEqual([{ slotId: id, updatedAt: 123, summary: save(8).summary }]);
  await adapter.deleteSlot(id, slot);
  expect(await adapter.listSlots()).toEqual([]);
  expect(backend.getItem('unrelated')).toBe('keep');
  expect(backend.getItem(key)).toBeNull();
});

test('two writers cannot commit the same base, overwrite a newer save or resurrect a deleted character', async () => {
  const factory = new IDBFactory();
  const backend = new MemoryStorage();
  const a = new IndexedDbAdapter(factory, backend);
  const b = new IndexedDbAdapter(factory, backend);
  const initial = await a.loadSlot(id);
  const results = await Promise.allSettled([a.saveSlot(id, save(1), initial), b.saveSlot(id, save(1), initial)]);
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  const old = await b.loadSlot(id);
  const current = await a.saveSlot(id, save(2), old);
  await expect(b.saveSlot(id, save(3), old)).rejects.toBeInstanceOf(SaveConflictError);
  await expect(b.deleteSlot(id, old)).rejects.toBeInstanceOf(SaveConflictError);
  expect(await a.loadSlot(id)).toEqual(current);
  const reset = await a.deleteSlot(id, current);
  await expect(b.saveSlot(id, save(3), current)).rejects.toBeInstanceOf(SaveConflictError);
  await a.saveSlot(id, save(1), reset);
  await expect(b.saveSlot(id, save(2), old)).rejects.toBeInstanceOf(SaveConflictError);
  expect((await a.loadSlot(id)).backups).toEqual([]);
});

for (const raw of ['{bad', 'null', '{}']) test(`preserves unreadable slot: ${raw}`, async () => {
  const backend = new MemoryStorage();
  backend.setItem(key, raw);
  const adapter = new IndexedDbAdapter(new IDBFactory(), backend);
  await expect(adapter.loadSlot(id)).rejects.toBeInstanceOf(CorruptedSaveError);
  expect(backend.getItem(key)).toBe(raw);
});

test('a damaged IndexedDB record cannot be mistaken for a new empty slot', async () => {
  const factory = new IDBFactory();
  const adapter = new IndexedDbAdapter(factory, new MemoryStorage());
  const empty = await adapter.loadSlot(id);
  await new Promise<void>((resolve, reject) => {
    const request = factory.open('lineage');
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('slots', 'readwrite');
      tx.objectStore('slots').put({ slotId: id, generation: 0, revision: null, backups: [save(3)] });
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
    request.onerror = () => reject(request.error);
  });
  await expect(adapter.loadSlot(id)).rejects.toThrow('Invalid empty slot');
  await expect(adapter.saveSlot(id, save(1), empty)).rejects.toThrow('Invalid empty slot');
});
