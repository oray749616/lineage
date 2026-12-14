import type { CommandResult, GameCommand, SaveEnvelope } from '@lineage/engine';
import { gameStoreActions as state } from '../store/game-store';
import { IndexedDbAdapter } from '../storage/indexed-db-adapter';
import { CorruptedSaveError, DEFAULT_SLOT_ID, SaveConflictError, type StorageAdapter, type StoredSlot } from '../storage/storage-adapter';
import type { ActionPreviews, ActionQueries, SaveReason, WorkerMessage, WorkerRequest } from '../worker/protocol';

type Pending = { resolve: (result?: CommandResult) => void; reject: (reason: Error) => void };
const failure = (e: unknown) => e instanceof Error ? e : new Error(String(e));

class GameRuntime {
  private worker?: Worker;
  private storage?: StorageAdapter;
  private slot?: StoredSlot;
  private releaseLock?: () => void;
  private writes = Promise.resolve();
  private timer?: number;
  private seq = 0;
  private epoch = 0;
  private readonly pending = new Map<string, Pending>();
  private readonly previews = new Map<string, (results: ActionPreviews) => void>();
  private initTask?: Promise<void>;

  init() { return this.initTask ??= this.boot(); }

  private async acquireSlot() {
    // IndexedDB still checks the base revision on browsers without Web Locks.
    if (!navigator.locks) return;
    await new Promise<void>((resolve, reject) => {
      void navigator.locks.request(`lineage:slot:${DEFAULT_SLOT_ID}`, { ifAvailable: true }, lock => {
        if (!lock) throw new SaveConflictError('SAVE_CONFLICT');
        return new Promise<void>(release => {
          this.releaseLock = release;
          resolve();
        });
      }).catch(reject);
    });
  }

  private async boot() {
    state.reset('booting');
    try {
      await this.acquireSlot();
      this.storage = new IndexedDbAdapter();
      this.slot = await this.storage.loadSlot(DEFAULT_SLOT_ID);
    } catch (error) {
      this.storageError(error);
      if (!(error instanceof CorruptedSaveError)) return;
    }
    if (this.slot) {
      try {
        this.connect();
        if (this.slot.revision === null) state.reset('character_creation');
        else if (this.slot.envelope?.revision !== this.slot.revision) this.showCorruptedSave();
        else this.load(this.slot.envelope);
      } catch (error) {
        state.patch({ phase: 'session_error', loadError: failure(error).message });
      }
    }
    this.timer = window.setInterval(() => this.backgroundSave('autosave'), 30_000);
    document.addEventListener('visibilitychange', this.visibility);
    window.addEventListener('pagehide', this.pageHide);
  }

  private storageError(error: unknown) {
    let phase: 'save_conflict' | 'corrupted_save' | 'storage_error' = 'storage_error';
    if (error instanceof SaveConflictError) phase = 'save_conflict';
    if (error instanceof CorruptedSaveError) phase = 'corrupted_save';
    state.patch({ phase, loadError: failure(error).message, isSaving: false });
  }

  private showCorruptedSave() {
    const backupDates = this.slot?.backups.map(backup => backup?.updatedAt) ?? [];
    state.patch({ phase: 'corrupted_save', loadError: 'SAVE_INVALID', isSaving: false, backupDates });
  }

  private load(envelope: SaveEnvelope, restoreRevision?: number) {
    const nowMs = Date.now();
    state.startOffline(Math.max(0, nowMs - envelope.updatedAt));
    state.patch({ lastSavedAt: envelope.updatedAt, loadError: null });
    this.post({ type: 'LOAD_SAVE', requestId: this.id(), envelope, nowMs, restoreRevision });
  }

  restoreBackup(index: number) {
    const backup = this.slot?.backups[index];
    if (state.read().phase !== 'corrupted_save' || !backup || this.slot?.revision == null) return;
    this.load(backup, this.slot.revision);
  }

  private connect() {
    const worker = new Worker(new URL('../worker/engine.worker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      if (this.worker === worker) this.receive(event.data);
    };
    worker.onerror = event => {
      if (this.worker !== worker) return;
      this.disconnect();
      state.patch({ phase: 'session_error', loadError: event.message, isSaving: false });
    };
  }

  private disconnect() {
    this.epoch++;
    this.worker?.terminate();
    this.worker = undefined;
    for (const p of this.pending.values()) p.reject(new Error('SESSION_CLOSED'));
    this.pending.clear();
    this.previews.clear();
  }

  dispose() {
    this.disconnect();
    this.releaseLock?.();
    window.clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this.visibility);
    window.removeEventListener('pagehide', this.pageHide);
    this.initTask = undefined;
  }

  private visibility = () => {
    if (document.hidden) this.backgroundSave('visibility');
    else if (state.read().phase === 'playing') this.post({ type: 'SYNC_CLOCK', nowMs: Date.now() });
  };
  // pagehide is best effort; periodic checkpoints survive abrupt tab termination.
  private pageHide = () => this.backgroundSave('visibility');
  private backgroundSave(reason: SaveReason) {
    if (state.read().phase === 'playing' && !state.read().isSaving) void this.save(reason).catch(() => {});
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
        if (m.code === 'SAVE_INVALID') this.showCorruptedSave();
        else {
          const phase = m.code === 'INVALID_NAME' ? 'character_creation' : 'session_error';
          state.patch({ phase, isSaving: false, loadError: m.code });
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
    if (this.epoch !== epoch) return;
    try {
      if (!this.storage || !this.slot) throw new Error('STORAGE_UNAVAILABLE');
      this.slot = await this.storage.saveSlot(DEFAULT_SLOT_ID, m.envelope, this.slot);
      if (this.epoch !== epoch) return;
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
        this.disconnect();
        this.storageError(error);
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
    if (state.read().phase !== 'playing') return;
    const requestId = this.id();
    this.post({ type: 'PREVIEW_ACTIONS', requestId, commands });
    this.previews.set(requestId, receive);
    return () => { this.previews.delete(requestId); };
  }

  async dispatch(command: GameCommand): Promise<CommandResult> {
    if (state.read().phase !== 'playing') return { ok: false, code: 'NOT_READY', events: [] };
    const result = await this.request({ type: 'DISPATCH', requestId: this.id(), command });
    if (!result) throw new Error('MISSING_COMMAND_RESULT');
    return result;
  }
  private async save(reason: SaveReason) {
    state.patch({ isSaving: true });
    try {
      await this.request({ type: 'REQUEST_SAVE', reason, requestId: this.id(), nowMs: Date.now() });
    } catch (error) {
      if (state.read().phase === 'playing') state.patch({ isSaving: false, saveFailed: true });
      throw error;
    }
  }
  async saveNow() { if (state.read().phase === 'playing' && !state.read().isSaving) await this.save('manual'); }
  async simulateOffline(durationMs: number) {
    if (!import.meta.env.DEV || state.read().phase !== 'playing') return;
    state.startOffline(durationMs);
    await this.request({ type: 'SIMULATE_OFFLINE', requestId: this.id(), durationMs, nowMs: Date.now() });
  }

  async resetCurrentSlot() {
    if (!['playing', 'corrupted_save'].includes(state.read().phase)) return;
    state.reset('booting');
    this.disconnect();
    try {
      await this.writes;
      if (!this.storage) throw new Error('STORAGE_UNAVAILABLE');
      this.slot = await this.storage.deleteSlot(DEFAULT_SLOT_ID, this.slot ?? { generation: 0, revision: null });
    } catch (error) {
      this.storageError(error);
      throw error;
    }
    try {
      this.connect();
      state.reset('character_creation');
    } catch (error) {
      state.patch({ phase: 'session_error', loadError: failure(error).message });
    }
  }
}
export const gameRuntime = new GameRuntime();
if (import.meta.hot) import.meta.hot.dispose(() => gameRuntime.dispose());
