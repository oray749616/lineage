import { expect, test } from 'bun:test';
import { GameEngine, serializeSave } from '@lineage/engine';
import { getCoreGameData } from '../src/data/game-data';
import { LocalStorageAdapter } from '../src/storage/local-storage-adapter';
import { CorruptedSaveError, DEFAULT_SLOT_ID } from '../src/storage/storage-adapter';

class MemoryStorage implements Storage {
  private data = new Map<string, string>();
  get length() { return this.data.size; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
  clear() { this.data.clear(); }
  setItem(k: string, v: string) { this.data.set(k, v); }
  getItem(k: string) { return this.data.get(k) ?? null; }
  removeItem(k: string) { this.data.delete(k); }
}
test('round-trips envelope and lists only namespaced slots', async () => {
  const backend = new MemoryStorage(); backend.setItem('unrelated', 'keep');
  const adapter = new LocalStorageAdapter(backend);
  const engine = new GameEngine(getCoreGameData().registry, { seed: 123 });
  const envelope = serializeSave(engine, { revision: 1, updatedAt: 123, gameVersion: 'test', characterName: '阿兰' });
  expect(await adapter.loadSlot(DEFAULT_SLOT_ID)).toBeNull();
  await adapter.saveSlot(DEFAULT_SLOT_ID, envelope);
  expect(await adapter.loadSlot(DEFAULT_SLOT_ID)).toEqual(envelope);
  expect(await adapter.listSlots()).toEqual([{ slotId: DEFAULT_SLOT_ID, updatedAt: 123, summary: envelope.summary }]);
  await adapter.deleteSlot(DEFAULT_SLOT_ID);
  expect(await adapter.listSlots()).toEqual([]);
  expect(backend.getItem('unrelated')).toBe('keep');
});
for (const raw of ['{bad', 'null', '{}']) test(`preserves unreadable slot: ${raw}`, async () => {
  const backend = new MemoryStorage(); const key = `lineage:save:v2:${DEFAULT_SLOT_ID}`;
  backend.setItem(key, raw);
  await expect(new LocalStorageAdapter(backend).loadSlot(DEFAULT_SLOT_ID)).rejects.toBeInstanceOf(CorruptedSaveError);
  expect(backend.getItem(key)).toBe(raw);
});
