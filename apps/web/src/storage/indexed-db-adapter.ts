import type { SaveEnvelope } from '@lineage/engine';
import { CorruptedSaveError, SaveConflictError, type SlotVersion, type StorageAdapter, type StoredSlot } from './storage-adapter';

const legacyPrefix = 'lineage:save:v2:';
const maxBackups = 5;

function emptySlot(slotId: string, generation = 0): StoredSlot {
  return { slotId, generation, revision: null, envelope: null, backups: [] };
}

export class IndexedDbAdapter implements StorageAdapter {
  private readonly db: Promise<IDBDatabase>;

  constructor(factory: IDBFactory = indexedDB, private readonly legacy?: Storage) {
    this.db = new Promise((resolve, reject) => {
      const request = factory.open('lineage', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('slots', { keyPath: 'slotId' });
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      request.onerror = () => reject(request.error);
    });
  }

  // Keep the comparison, backup and replacement in one transaction across all tabs.
  private async update(id: string, change: (slot: StoredSlot | undefined) => StoredSlot) {
    const db = await this.db;
    return new Promise<StoredSlot>((resolve, reject) => {
      const tx = db.transaction('slots', 'readwrite');
      const store = tx.objectStore('slots');
      const request = store.get(id);
      let result: StoredSlot;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error ?? new Error('STORAGE_UNAVAILABLE'));
      request.onsuccess = () => {
        try {
          const slot: StoredSlot | undefined = request.result;
          if (slot !== undefined) {
            if (!Number.isSafeInteger(slot?.generation) || slot.generation < 0 || !Array.isArray(slot.backups)) {
              throw new Error('Invalid slot metadata');
            }
            if (slot.revision === null) {
              if (slot.envelope !== null || slot.backups.length) throw new Error('Invalid empty slot');
            } else if (!Number.isSafeInteger(slot.revision) || slot.revision < 0) {
              throw new Error('Invalid slot revision');
            }
          }
          result = change(slot);
          if (slot !== result) store.put(result);
        } catch (error) {
          tx.abort();
          reject(error);
        }
      };
    });
  }

  loadSlot(id: string) {
    return this.update(id, (slot) => {
      if (slot) return slot;
      const raw = (this.legacy ?? globalThis.localStorage).getItem(legacyPrefix + id);
      if (raw === null) return emptySlot(id);
      try {
        const envelope = JSON.parse(raw);
        // The Worker verifies the checksum, schema and game references before playing.
        if (!envelope?.summary || !envelope.payload || typeof envelope.checksum !== 'string'
          || !Number.isSafeInteger(envelope.revision) || envelope.revision < 0) throw new Error('Invalid envelope');
        return { ...emptySlot(id), revision: envelope.revision, envelope };
      } catch (cause) {
        throw new CorruptedSaveError(raw, cause);
      }
    });
  }

  saveSlot(id: string, envelope: SaveEnvelope, expected: SlotVersion) {
    return this.update(id, (slot) => {
      if (!slot || slot.generation !== expected.generation || slot.revision !== expected.revision
        || !Number.isSafeInteger(envelope.revision) || envelope.revision <= (slot.revision ?? -1)) {
        throw new SaveConflictError('SAVE_CONFLICT');
      }
      const backups = slot.envelope ? [slot.envelope, ...slot.backups].slice(0, maxBackups) : slot.backups;
      return { ...slot, revision: envelope.revision, envelope, backups };
    });
  }

  async deleteSlot(id: string, expected: SlotVersion, legacyRaw?: string) {
    const cleared = await this.update(id, (current) => {
      if (legacyRaw !== undefined && (current || (this.legacy ?? globalThis.localStorage).getItem(legacyPrefix + id) !== legacyRaw)) {
        throw new SaveConflictError('SAVE_CONFLICT');
      }
      const slot = current ?? emptySlot(id);
      if (slot.generation !== expected.generation || slot.revision !== expected.revision) {
        throw new SaveConflictError('SAVE_CONFLICT');
      }
      // Even if the next character also starts at revision 1, the previous writer is obsolete.
      return emptySlot(id, slot.generation + 1);
    });
    // The tombstone is authoritative even if browser permissions change after the commit.
    try {
      const storage = this.legacy ?? globalThis.localStorage;
      if (legacyRaw === undefined || storage.getItem(legacyPrefix + id) === legacyRaw) storage.removeItem(legacyPrefix + id);
    } catch { /* A subsequent load reads the tombstone first. */ }
    return cleared;
  }

  async listSlots() {
    const db = await this.db;
    const slots = await new Promise<StoredSlot[]>((resolve, reject) => {
      const request = db.transaction('slots').objectStore('slots').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return slots.flatMap(({ slotId, envelope }) =>
      envelope ? [{ slotId, updatedAt: envelope.updatedAt, summary: envelope.summary }] : []);
  }
}
