import type { CommandResult, GameCommand } from '@lineage/engine';
import { gameStoreActions as state } from '../store/game-store';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { DEFAULT_SLOT_ID, type StorageAdapter } from '../storage/storage-adapter';
import type { SaveReason, WorkerMessage, WorkerRequest } from '../worker/protocol';

type Pending = { resolve: (result?: CommandResult) => void; reject: (reason: Error) => void };
const failure = (e: unknown) => e instanceof Error ? e : new Error(String(e));

class GameRuntime {
  private worker?: Worker;
  private storage?: StorageAdapter;
  private timer?: number;
  private seq = 0;
  private epoch = 0;
  private readonly pending = new Map<string, Pending>();
  private initTask?: Promise<void>;

  init() { return this.initTask ??= this.boot(); }
  private async boot() {
    state.reset('booting');
    try {
      this.connect();
      this.storage = new LocalStorageAdapter();
      const envelope = await this.storage.loadSlot(DEFAULT_SLOT_ID);
      if (envelope) {
        const nowMs = Date.now();
        state.startOffline(Math.max(0, nowMs - envelope.updatedAt));
        state.patch({ lastSavedAt: envelope.updatedAt });
        this.post({ type: 'LOAD_SAVE', requestId: this.id(), envelope, nowMs });
      } else state.reset('character_creation');
    } catch (err) { state.patch({ phase: 'corrupted_save', loadError: failure(err).message }); }
    this.timer = window.setInterval(() => this.backgroundSave('autosave'), 30_000);
    document.addEventListener('visibilitychange', this.visibility);
    window.addEventListener('pagehide', this.pageHide);
  }
  private connect() {
    const worker = new Worker(new URL('../worker/engine.worker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    worker.onmessage = (event: MessageEvent<WorkerMessage>) => { if (this.worker === worker) void this.receive(event.data); };
    worker.onerror = event => {
      if (this.worker !== worker) return;
      this.disconnect();
      state.patch({ phase: 'corrupted_save', loadError: event.message, isSaving: false });
    };
  }
  private disconnect() {
    this.epoch++;
    this.worker?.terminate();
    this.worker = undefined;
    for (const p of this.pending.values()) p.reject(new Error('SESSION_CLOSED'));
    this.pending.clear();
  }
  dispose() {
    this.disconnect();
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
  private async receive(m: WorkerMessage) {
    switch (m.type) {
      case 'READY': break;
      case 'SESSION_LOADED': state.loaded(m); this.finish(m.requestId); break;
      case 'SESSION_ERROR': {
        // A failed restore/terminated engine must never resume autosaving an old slot.
        const phase = state.read().phase === 'booting' || m.code === 'INVALID_NAME' ? 'character_creation' : 'corrupted_save';
        state.patch({ phase, isSaving: false, loadError: `${m.code}: ${m.message}` });
        this.finish(m.requestId, undefined, new Error(m.message)); break;
      }
      case 'TICK_UPDATE': state.applyBundle(m, m.events); break;
      case 'COMMAND_RESULT': state.applyBundle(m, m.result.events); this.finish(m.requestId, m.result); break;
      case 'OFFLINE_PROGRESS': state.reportProgress(m); break;
      case 'OFFLINE_SUMMARY': state.finishOffline(m.summary); break;
      case 'SAVE_SNAPSHOT': {
        const generation = this.epoch;
        try {
          if (!this.storage) throw new Error('STORAGE_UNAVAILABLE');
          await this.storage.saveSlot(DEFAULT_SLOT_ID, m.envelope);
          if (this.epoch !== generation) return;
          state.patch({ revision: m.envelope.revision, lastSavedAt: m.envelope.updatedAt, isSaving: false, loadError: null });
          this.finish(m.requestId);
        } catch (err) {
          if (this.epoch !== generation) return;
          state.patch({ loadError: failure(err).message, isSaving: false, phase: 'playing' });
          this.finish(m.requestId, undefined, failure(err));
        }
      }
    }
  }
  async createCharacter(options: { characterName: string; raceId: string; starterJobId: string }) {
    if (state.read().phase !== 'character_creation') return;
    state.patch({ phase: 'booting', loadError: null });
    await this.request({ type: 'NEW_GAME', ...options, requestId: this.id(), nowMs: Date.now() });
  }
  async dispatch(command: GameCommand): Promise<CommandResult> {
    if (state.read().phase !== 'playing') return { ok: false, code: 'NOT_READY', events: [] };
    const result = await this.request({ type: 'DISPATCH', requestId: this.id(), command });
    if (!result) throw new Error('MISSING_COMMAND_RESULT');
    return result;
  }
  private async save(reason: SaveReason) {
    state.patch({ isSaving: true });
    await this.request({ type: 'REQUEST_SAVE', reason, requestId: this.id(), nowMs: Date.now() });
  }
  async saveNow() { if (state.read().phase === 'playing') await this.save('manual'); }
  async simulateOffline(durationMs: number) {
    if (!import.meta.env.DEV || state.read().phase !== 'playing') return;
    state.startOffline(durationMs);
    await this.request({ type: 'SIMULATE_OFFLINE', requestId: this.id(), durationMs, nowMs: Date.now() });
  }
  async resetCurrentSlot() {
    try {
      if (!this.storage) throw new Error('STORAGE_UNAVAILABLE');
      this.worker?.postMessage({ type: 'RESET_SESSION', requestId: this.id() } satisfies WorkerRequest);
      this.disconnect(); // Late save messages from the old character cannot resurrect a cleared slot.
      await this.storage.deleteSlot(DEFAULT_SLOT_ID);
      this.connect(); state.reset('character_creation');
    } catch (err) { state.patch({ phase: 'corrupted_save', loadError: failure(err).message }); throw err; }
  }
}
export const gameRuntime = new GameRuntime();
if (import.meta.hot) import.meta.hot.dispose(() => gameRuntime.dispose());
