import type { SaveEnvelope } from '@lineage/engine';
import { CorruptedSaveError, type SaveSlotRecord, type StorageAdapter } from './storage-adapter';

const prefix = 'lineage:save:v2:';
export class LocalStorageAdapter implements StorageAdapter {
  constructor(private readonly storage: Storage = globalThis.localStorage) {}
  async loadSlot(id: string): Promise<SaveEnvelope | null> {
    const raw = this.storage.getItem(prefix + id);
    if (raw === null) return null;
    try {
      const obj = JSON.parse(raw);
      if (!obj || typeof obj !== 'object' || !obj.summary || !obj.payload || typeof obj.checksum !== 'string') throw new Error('Invalid envelope');
      // Worker performs the authoritative schema, checksum and reference checks.
      return obj;
    } catch (cause) { throw new CorruptedSaveError('SAVE_INVALID', { cause }); }
  }
  async saveSlot(id: string, envelope: SaveEnvelope) { this.storage.setItem(prefix + id, JSON.stringify(envelope)); }
  async deleteSlot(id: string) { this.storage.removeItem(prefix + id); }
  async listSlots() {
    const records: SaveSlotRecord[] = [];
    for (let i = 0; i < this.storage.length; i++) {
      const key = this.storage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const slotId = key.slice(prefix.length);
      const envelope = await this.loadSlot(slotId);
      if (envelope) records.push({ slotId, updatedAt: envelope.updatedAt, summary: envelope.summary });
    }
    return records;
  }
}
