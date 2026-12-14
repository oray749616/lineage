import type { SaveEnvelope, SaveSummary } from '@lineage/engine';
import type { CheckedSave } from '../worker/inspect-save';
import { decodeSaveCode, encodeSaveCode } from './save-code';
import { CorruptedSaveError, DEFAULT_SLOT_ID, SaveConflictError, type SlotVersion, type StorageAdapter, type StoredSlot } from './storage-adapter';

export const SLOT_IDS = [DEFAULT_SLOT_ID, 'slot-2', 'slot-3'] as const;
export function slotNumber(id: string) { return String(SLOT_IDS.findIndex(slotId => slotId === id) + 1).padStart(2, '0'); }
export interface SaveDetails { summary: SaveSummary; level: number; updatedAt: number }
export type SlotView =
  | { slotId: string; kind: 'unavailable' }
  | { slotId: string; kind: 'corrupt'; version?: SlotVersion }
  | ({ slotId: string; kind: 'empty' } & SlotVersion)
  | ({ slotId: string; kind: 'saved'; hasBackups: boolean } & SlotVersion & SaveDetails);
export type ImportTarget = Extract<SlotView, { kind: 'empty' | 'saved' }>;
export interface ImportPreview { source: SaveDetails; target: ImportTarget; commit: () => Promise<void> }
export interface ExportedSave extends SaveDetails { slotId: string; code: string }
export type InspectSave = (input: SaveEnvelope | string) => Promise<CheckedSave>;
export type AcquireSlot = (id: string) => Promise<() => void>;

export const acquireSlot: AcquireSlot = async id => {
  // Without Web Locks, the IndexedDB transaction still checks generation and revision.
  if (!navigator.locks) return () => {};
  return new Promise((resolve, reject) => {
    void navigator.locks.request(`lineage:slot:${id}`, { ifAvailable: true }, lock => {
      if (!lock) throw new SaveConflictError('SAVE_CONFLICT');
      return new Promise<void>(release => resolve(release));
    }).catch(reject);
  });
};

function details({ envelope, level }: CheckedSave): SaveDetails {
  return { summary: envelope.summary, updatedAt: envelope.updatedAt, level };
}

export function checkVersion(slot: StoredSlot, expected: SlotVersion) {
  if (slot.generation !== expected.generation || slot.revision !== expected.revision) {
    throw new SaveConflictError('SAVE_CONFLICT');
  }
}

export class SlotLibrary {
  constructor(
    private readonly storage: StorageAdapter,
    private readonly inspect: InspectSave,
    private readonly acquire: AcquireSlot = acquireSlot,
  ) {}

  private async describe(slotId: string): Promise<SlotView> {
    let slot: StoredSlot;
    try {
      // loadSlot also discovers a legacy localStorage character before showing an empty slot.
      slot = await this.storage.loadSlot(slotId);
    } catch (error) {
      return { slotId, kind: error instanceof CorruptedSaveError ? 'corrupt' : 'unavailable' };
    }
    const { generation, revision, envelope } = slot;
    if (revision === null) return { slotId, generation, revision, kind: 'empty' };
    if (envelope?.revision === revision) {
      try {
        const checked = await this.inspect(envelope);
        return { slotId, generation, revision, kind: 'saved', hasBackups: slot.backups.length > 0, ...details(checked) };
      } catch {
        // A single invalid save must not prevent opening the others.
      }
    }
    return { slotId, kind: 'corrupt', version: { generation, revision } };
  }

  list() { return Promise.all(SLOT_IDS.map(id => this.describe(id))); }

  async exportSave(slotId: string, envelope: SaveEnvelope): Promise<ExportedSave> {
    const checked = await this.inspect(envelope);
    return { slotId, ...details(checked), code: await encodeSaveCode(checked.envelope) };
  }

  async exportSlot(view: SlotView) {
    if (view.kind === 'empty') throw new Error('SAVE_SLOT_EMPTY');
    if (view.kind !== 'saved') throw new Error('SAVE_INVALID');
    const slot = await this.storage.loadSlot(view.slotId);
    checkVersion(slot, view);
    if (slot.envelope?.revision !== view.revision) throw new Error('SAVE_INVALID');
    return this.exportSave(view.slotId, slot.envelope);
  }

  async previewImport(view: ImportTarget, code: string): Promise<ImportPreview> {
    const { slotId, generation, revision } = view;
    const checked = await this.inspect(await decodeSaveCode(code));
    // A future clock would freeze the restored session until the local clock catches up.
    if (checked.envelope.updatedAt > Date.now()) throw new Error('CODE_FUTURE');
    // Capture the exact target shown to the player. No lock, writes or clock advancement in preview.
    const commit = async () => {
      const release = await this.acquire(slotId);
      try {
        if (checked.envelope.updatedAt > Date.now()) throw new Error('CODE_FUTURE');
        // saveSlot rechecks both counters and rotates backups in the same transaction.
        const envelope = { ...checked.envelope, revision: (revision ?? 0) + 1 };
        await this.storage.saveSlot(slotId, envelope, { generation, revision });
      } finally {
        release();
      }
    };
    return { source: details(checked), target: view, commit };
  }
}
