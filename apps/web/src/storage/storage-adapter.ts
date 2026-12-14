import type { SaveEnvelope, SaveSummary } from '@lineage/engine';

export const DEFAULT_SLOT_ID = 'slot-1';
export class CorruptedSaveError extends Error {
  constructor(readonly legacyRaw: string, cause: unknown) { super('SAVE_INVALID', { cause }); }
}
export class SaveConflictError extends Error {}

export interface SaveSlotRecord { slotId: string; updatedAt: number; summary: SaveSummary }
export interface SlotVersion {
  generation: number;
  revision: number | null;
}
export interface StoredSlot extends SlotVersion {
  slotId: string;
  envelope: SaveEnvelope | null;
  backups: SaveEnvelope[];
}

export interface StorageAdapter {
  loadSlot(id: string): Promise<StoredSlot>;
  saveSlot(id: string, envelope: SaveEnvelope, expected: SlotVersion): Promise<StoredSlot>;
  deleteSlot(id: string, expected: SlotVersion, legacyRaw?: string): Promise<StoredSlot>;
  listSlots(): Promise<SaveSlotRecord[]>;
}
