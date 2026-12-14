import type { CommandResult, GameCommand, SaveEnvelope } from '@lineage/engine';
import { gameStoreActions as state } from '../store/game-store';
import { IndexedDbAdapter } from '../storage/indexed-db-adapter';
import { CorruptedSaveError, SaveConflictError, type StorageAdapter, type StoredSlot } from '../storage/storage-adapter';
import { acquireSlot, checkVersion, SlotLibrary, type AcquireSlot, type ImportTarget, type SlotView } from '../storage/slot-library';
import type { CheckedSave } from '../worker/inspect-save';
import type { ActionPreviews, ActionQueries, SaveReason, WorkerMessage, WorkerRequest } from '../worker/protocol';

type Pending = { resolve: (result?: CommandResult) => void; reject: (reason: Error) => void };
const failure = (e: unknown) => e instanceof Error ? e : new Error(String(e));
const newWorker = () => new Worker(new URL('../worker/engine.worker.ts', import.meta.url), { type: 'module' });
const playing = () => state.read().phase === 'playing' && !state.read().switching;

export class GameRuntime {
  private worker?: Worker;
  private storage!: StorageAdapter;
  private library!: SlotLibrary;
  private slot?: StoredSlot;
  private rescue?: { pendingId?: string; envelope: SaveEnvelope };
  private legacyRaw?: string;
  private releaseLock?: () => void;
  private writes = Promise.resolve();
  private timer?: number;
  private seq = 0;
  private epoch = 0;
  private readonly pending = new Map<string, Pending>();
  private readonly inspections = new Map<string, { resolve: (save: CheckedSave) => void; reject: (error: Error) => void }>();
  private readonly previews = new Map<string, (results: ActionPreviews) => void>();
  private initTask?: Promise<void>;

  constructor(
    private readonly storageFactory: () => StorageAdapter = () => new IndexedDbAdapter(),
    private readonly workerFactory = newWorker,
    private readonly acquire: AcquireSlot = acquireSlot,
  ) {}

  init() {
    if (!this.initTask) {
      if (typeof window !== 'undefined') {
        this.timer = window.setInterval(() => this.backgroundSave('autosave'), 30_000);
        document.addEventListener('visibilitychange', this.visibility);
        window.addEventListener('pagehide', this.pageHide);
      }
      this.initTask = this.showSlots();
    }
    return this.initTask;
  }

  private async showSlots() {
    this.disconnect();
    state.reset('booting');
    const epoch = this.epoch;
    try {
      this.storage ??= this.storageFactory();
      this.connect();
      this.library = new SlotLibrary(this.storage, input => this.inspect(input), this.acquire);
      const slots = await this.library.list();
      if (this.epoch === epoch) state.patch({ phase: 'slot_select', slots });
    } catch (error) {
      if (this.epoch === epoch) this.storageError(error);
    }
  }

  async returnToSlots() {
    const { phase, switching } = state.read();
    if (switching || phase === 'booting' || phase === 'fast_forwarding') return;
    const epoch = this.epoch;
    state.patch({ switching: true });
    if (phase === 'playing') {
      // A final request follows all commands and earlier saves in the Worker and IndexedDB queues.
      try {
        await this.save('manual');
      } catch {
        if (this.epoch === epoch) state.patch({ switching: false });
        return; // Keep the live session and retry, or offer the conflicting snapshot for export.
      }
    }
    await this.writes;
    if (this.epoch === epoch && (phase !== 'playing' || state.read().phase === 'playing')) await this.showSlots();
  }

  async openSlot(view: SlotView, backups = false) {
    if (state.read().phase !== 'slot_select' || !state.read().slots.includes(view)) return;
    const { slotId } = view;
    state.reset('booting', slotId);
    const epoch = this.epoch;
    try {
      const release = await this.acquire(slotId);
      if (this.epoch !== epoch) { release(); return; }
      this.releaseLock = release;
      const slot = await this.storage.loadSlot(slotId);
      if (this.epoch !== epoch) return;
      if (view.kind === 'saved' || view.kind === 'empty') checkVersion(slot, view);
      if (view.kind === 'corrupt') {
        // A broken legacy record can be replaced by a good save between listing and recovery.
        if (!view.version) throw new SaveConflictError('SAVE_CONFLICT');
        checkVersion(slot, view.version);
      }
      this.slot = slot;
      if (slot.revision === null) state.reset('character_creation', slotId);
      else if (slot.envelope?.revision !== slot.revision || view.kind === 'corrupt') await this.showBackups(true);
      else if (backups) await this.showBackups(false);
      else this.load(slot.envelope);
    } catch (error) {
      if (this.epoch === epoch) this.storageError(error);
    }
  }

  private storageError(error: unknown) {
    let phase: 'save_conflict' | 'corrupted_save' | 'storage_error' = 'storage_error';
    if (error instanceof SaveConflictError) phase = 'save_conflict';
    if (error instanceof CorruptedSaveError) {
      phase = 'corrupted_save';
      this.legacyRaw = error.legacyRaw;
    }
    state.patch({ phase, loadError: failure(error).message, switching: false, isSaving: false, offlineSummary: null });
  }

  private async showBackups(corrupted: boolean) {
    const slot = this.slot;
    if (!slot) return;
    const backups = await Promise.all(slot.backups.map(async (backup, index) => {
      try {
        const { envelope } = await this.inspect(backup);
        return { index, name: envelope.summary.characterName, updatedAt: envelope.updatedAt };
      } catch { return null; }
    }));
    if (slot !== this.slot) return;
    state.patch({
      phase: corrupted ? 'corrupted_save' : 'backups', isSaving: false,
      backups: backups.filter(b => b !== null),
      characterName: corrupted ? '' : slot.envelope!.summary.characterName,
    });
  }

  private load(envelope: SaveEnvelope, restoreRevision?: number) {
    const nowMs = Date.now();
    state.startOffline(Math.max(0, nowMs - envelope.updatedAt));
    state.patch({ lastSavedAt: envelope.updatedAt, loadError: null });
    this.post({ type: 'LOAD_SAVE', requestId: this.id(), envelope, nowMs, restoreRevision });
  }

  restoreBackup(index: number) {
    const backup = this.slot?.backups[index];
    if (!['corrupted_save', 'backups'].includes(state.read().phase) || !backup || this.slot?.revision == null) return;
    this.load(backup, this.slot.revision);
  }

  private inspect(input: SaveEnvelope | string) {
    return new Promise<CheckedSave>((resolve, reject) => {
      const requestId = this.id();
      this.inspections.set(requestId, { resolve, reject });
      try { this.post({ type: 'INSPECT_SAVE', requestId, input }); }
      catch (err) { this.inspections.delete(requestId); reject(err); }
    });
  }

  async exportCurrent() {
    if (!playing()) throw new Error('NOT_READY');
    const epoch = this.epoch;
    await this.save('manual');
    if (this.epoch !== epoch || !this.slot?.envelope) throw new Error('NOT_READY');
    return this.library.exportSave(this.slot.slotId, this.slot.envelope);
  }

  async exportRescue() {
    if (!this.rescue || this.rescue.pendingId || !this.slot) throw new Error('NOT_READY');
    return this.library.exportSave(this.slot.slotId, this.rescue.envelope);
  }

  exportSlot(view: SlotView) { return this.library.exportSlot(view); }

  async previewImport(target: ImportTarget, code: string) {
    const epoch = this.epoch;
    const preview = await this.library.previewImport(target, code);
    return { ...preview, commit: async () => {
      if (epoch !== this.epoch || state.read().phase !== 'slot_select') throw new SaveConflictError('SAVE_CONFLICT');
      await preview.commit();
      const slots = await this.library.list();
      if (epoch === this.epoch && state.read().phase === 'slot_select') state.patch({ slots });
    } };
  }

  private connect() {
    const worker = this.workerFactory();
    this.worker = worker;
    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      if (this.worker === worker) this.receive(event.data);
    };
    worker.onerror = event => {
      if (this.worker !== worker) return;
      this.disconnect();
      state.patch({ phase: 'session_error', loadError: event.message, switching: false, isSaving: false, offlineSummary: null });
    };
  }

  private disconnect(keepLock = false) {
    this.epoch++;
    this.worker?.terminate();
    this.worker = undefined;
    this.slot = undefined;
    this.rescue = undefined;
    this.legacyRaw = undefined;
    if (!keepLock) {
      this.releaseLock?.();
      this.releaseLock = undefined;
    }
    for (const p of [...this.pending.values(), ...this.inspections.values()]) p.reject(new Error('SESSION_CLOSED'));
    this.pending.clear();
    this.inspections.clear();
    this.previews.clear();
  }

  dispose() {
    this.disconnect();
    if (typeof window !== 'undefined') {
      window.clearInterval(this.timer);
      document.removeEventListener('visibilitychange', this.visibility);
      window.removeEventListener('pagehide', this.pageHide);
    }
    this.initTask = undefined;
  }

  private visibility = () => {
    if (document.hidden) this.backgroundSave('visibility');
    else if (playing()) this.post({ type: 'SYNC_CLOCK', nowMs: Date.now() });
  };
  private pageHide = () => this.backgroundSave('visibility');
  private backgroundSave(reason: SaveReason) {
    if (playing() && !state.read().isSaving) void this.save(reason).catch(() => {});
  }

  private id() { return String(++this.seq); }
  private post(request: WorkerRequest) {
    if (!this.worker) throw new Error('NOT_READY');
    this.worker.postMessage(request);
  }
  private request(request: WorkerRequest & { requestId: string }) {
    return new Promise<CommandResult | undefined>((resolve, reject) => {
      this.pending.set(request.requestId, { resolve, reject });
      try { this.post(request); } catch (err) { this.pending.delete(request.requestId); reject(err); }
    });
  }
  private finish(id?: string, result?: CommandResult, err?: Error) {
    if (!id) return;
    const p = this.pending.get(id);
    this.pending.delete(id);
    if (err) p?.reject(err); else p?.resolve(result);
  }

  private receive(m: WorkerMessage) {
    if (m.type === 'SAVE_INSPECTED') {
      const pending = this.inspections.get(m.requestId);
      this.inspections.delete(m.requestId);
      if ('error' in m.result) pending?.reject(new Error(m.result.error));
      else pending?.resolve(m.result);
      return;
    }
    if (this.rescue) {
      const id = this.rescue.pendingId;
      if (id && (m.type === 'SAVE_SNAPSHOT' || m.type === 'SESSION_ERROR') && m.requestId === id) {
        if (m.type === 'SAVE_SNAPSHOT') this.rescue.envelope = m.envelope;
        this.rescue.pendingId = undefined;
        state.patch({
          phase: 'save_conflict', hasRescue: true, switching: false,
          loadError: m.type === 'SAVE_SNAPSHOT' ? 'SAVE_CONFLICT' : 'RESCUE_PARTIAL',
        });
      }
      return;
    }
    switch (m.type) {
      case 'READY': break;
      case 'ACTION_PREVIEWS':
        this.previews.get(m.requestId)?.(m.previews);
        this.previews.delete(m.requestId);
        break;
      case 'SESSION_LOADED':
        state.loaded({ ...m, revision: this.slot?.revision ?? 0 });
        break;
      case 'SESSION_ERROR': {
        if (m.code === 'SAVE_INVALID') void this.showBackups(true);
        else {
          const phase = m.code === 'INVALID_NAME' ? 'character_creation' : 'session_error';
          state.patch({ phase, switching: false, isSaving: false, loadError: m.code });
        }
        this.finish(m.requestId, undefined, new Error(m.message));
        break;
      }
      case 'TICK_UPDATE': state.applyBundle(m, m.events, 'tick'); break;
      case 'COMMAND_RESULT': state.applyBundle(m, m.result.events); this.finish(m.requestId, m.result); break;
      case 'OFFLINE_PROGRESS': state.reportProgress(m); break;
      case 'OFFLINE_SUMMARY': state.finishOffline(m.summary); break;
      case 'SAVE_SNAPSHOT': {
        const epoch = this.epoch;
        state.patch({ isSaving: true });
        this.writes = this.writes.then(() => this.persist(m, epoch));
        break;
      }
    }
  }

  private async persist(m: Extract<WorkerMessage, { type: 'SAVE_SNAPSHOT' }>, epoch: number) {
    const slot = this.slot;
    if (this.epoch !== epoch || !slot || this.rescue) return;
    try {
      const saved = await this.storage.saveSlot(slot.slotId, m.envelope, slot);
      if (this.epoch !== epoch) return;
      this.slot = saved;
      state.patch({
        revision: m.envelope.revision,
        lastSavedAt: m.envelope.updatedAt,
        isSaving: false,
        saveFailed: false,
      });
      this.finish(m.requestId);
    } catch (error) {
      if (this.epoch !== epoch) return;
      this.finish(m.requestId, undefined, failure(error));
      if (error instanceof SaveConflictError) {
        // The losing write may predate later commands. Freeze input and wait for a matching
        // final snapshot before offering export. Keep the old one only as an explicit fallback.
        const requestId = this.id();
        this.rescue = { pendingId: requestId, envelope: m.envelope };
        state.patch({ phase: 'booting', isSaving: false, offlineSummary: null });
        for (const p of this.pending.values()) p.reject(error);
        this.pending.clear();
        this.post({ type: 'REQUEST_SAVE', requestId, reason: 'manual', nowMs: Date.now() });
        this.post({ type: 'RESET_SESSION', requestId: this.id() });
      } else {
        state.patch({ isSaving: false, saveFailed: true });
      }
    }
  }

  async createCharacter(options: { characterName: string; raceId: string; starterJobId: string }) {
    if (state.read().phase !== 'character_creation') return;
    state.patch({ phase: 'booting', loadError: null });
    await this.request({ type: 'NEW_GAME', ...options, requestId: this.id(), nowMs: Date.now() });
  }
  previewActions(commands: ActionQueries, receive: (results: ActionPreviews) => void) {
    if (!playing()) return;
    const requestId = this.id();
    this.post({ type: 'PREVIEW_ACTIONS', requestId, commands });
    this.previews.set(requestId, receive);
    return () => { this.previews.delete(requestId); };
  }

  async dispatch(command: GameCommand): Promise<CommandResult> {
    if (!playing()) return { ok: false, code: 'NOT_READY', events: [] };
    const result = await this.request({ type: 'DISPATCH', requestId: this.id(), command });
    if (!result) throw new Error('MISSING_COMMAND_RESULT');
    return result;
  }
  private async save(reason: SaveReason) {
    const epoch = this.epoch;
    state.patch({ isSaving: true });
    try {
      await this.request({ type: 'REQUEST_SAVE', reason, requestId: this.id(), nowMs: Date.now() });
    } catch (error) {
      if (epoch === this.epoch && state.read().phase === 'playing') state.patch({ isSaving: false, saveFailed: true });
      throw error;
    }
  }
  async saveNow() { if (playing() && !state.read().isSaving) await this.save('manual'); }
  async simulateOffline(durationMs: number) {
    if (!import.meta.env.DEV || !playing()) return;
    state.startOffline(durationMs);
    await this.request({ type: 'SIMULATE_OFFLINE', requestId: this.id(), durationMs, nowMs: Date.now() });
  }

  async resetCurrentSlot() {
    if (!['playing', 'corrupted_save'].includes(state.read().phase) || state.read().switching) return;
    const { slotId } = state.read();
    if (!this.slot && this.legacyRaw === undefined) return;
    state.patch({ switching: true });
    const epoch = this.epoch;
    await this.writes;
    if (this.epoch !== epoch || this.rescue) return;
    const expected = this.slot ?? { generation: 0, revision: null };
    const raw = this.legacyRaw;
    // Terminate even on same-slot resets. No queued message may land in the next generation.
    this.disconnect(true);
    const next = this.epoch;
    try {
      const cleared = await this.storage.deleteSlot(slotId, expected, raw);
      if (this.epoch !== next) return;
      this.connect();
      this.slot = cleared;
      state.reset('character_creation', slotId);
    } catch (error) {
      if (this.epoch === next) this.storageError(error);
    }
  }
}

export const gameRuntime = new GameRuntime();
if (import.meta.hot) import.meta.hot.dispose(() => gameRuntime.dispose());
