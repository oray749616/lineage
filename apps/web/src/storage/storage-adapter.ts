import type { SaveEnvelope, SaveSummary } from '@lineage/engine';

export const DEFAULT_SLOT_ID = 'slot-1';
export class CorruptedSaveError extends Error {}
export interface SaveSlotRecord { slotId: string; updatedAt: number; summary: SaveSummary }
export interface StorageAdapter {
  loadSlot(id: string): Promise<SaveEnvelope | null>;
  saveSlot(id: string, envelope: SaveEnvelope): Promise<void>;
  deleteSlot(id: string): Promise<void>;
  listSlots(): Promise<SaveSlotRecord[]>;
}
