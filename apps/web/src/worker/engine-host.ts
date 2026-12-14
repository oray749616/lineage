import { inspectSave } from './inspect-save';
import { deserializeSave, GameEngine, MAX_OFFLINE_MS, serializeSave, TICK_MS } from '@lineage/engine';
import type { CombatSide, GameCommand, GameEvent, OfflineSummary, SaveEnvelope, UiSnapshot } from '@lineage/engine';
import type { GameDataRegistry } from '@lineage/game-data';
import { BACKGROUND_FAST_FORWARD_THRESHOLD_MS, GAME_VERSION, OFFLINE_SUMMARY_THRESHOLD_MS, SNAPSHOT_PUSH_INTERVAL_MS } from './protocol';
import type { AttackBeat, FullSnapshotBundle, WorkerMessage, WorkerRequest, WorkerSnapshotBundle } from './protocol';

interface HostOptions {
  registry: GameDataRegistry;
  now: () => number;
  postMessage: (message: WorkerMessage) => void;
  snapshotPushIntervalMs?: number;
}

function wallClock(ms: number) {
  if (!Number.isSafeInteger(ms) || ms < 0) throw new Error('Invalid wall clock');
  return ms;
}

const characterEvents = new Set<GameEvent['type']>([
  'CLASS_XP_GAINED', 'CLASS_XP_LOST', 'CLASS_LEVEL_UP', 'SP_CHANGED', 'JOB_PROMOTED',
  'SUBCLASS_ADDED', 'CLASS_SLOT_SWITCHED', 'SKILL_LEARNED', 'CERTIFICATION_CLAIMED', 'PLAYER_DEFEATED',
]);
const preferenceCommands = new Set<GameCommand['type']>([
  'SET_AUTO_HP_POTION', 'SET_AUTO_MP_POTION', 'SET_AUTO_CLEANSE_POTION', 'SET_AUTO_SHOTS', 'SET_SKILL_BAR', 'TOGGLE_SKILL',
]);

function advanceBeat(previous: AttackBeat | null, elapsedMs: number, intervalMs: number, tick: number): AttackBeat {
  if (!previous) {
    return { elapsedMs, fraction: Math.min(1, elapsedMs / intervalMs), cycleTick: tick };
  }
  if (elapsedMs === previous.elapsedMs) return previous;
  // Spread the unfilled part over the new remaining time when skill priority or speed changes.
  const remainingMs = intervalMs - previous.elapsedMs;
  const advancedMs = Math.max(0, elapsedMs - previous.elapsedMs);
  const share = remainingMs <= 0 ? 1 : Math.min(1, advancedMs / remainingMs);
  return { elapsedMs, fraction: previous.fraction + (1 - previous.fraction) * share, cycleTick: previous.cycleTick };
}

class Session {
  lastPush: number;
  private previousUi?: UiSnapshot;
  private meterTarget: string | null = null;
  private beats: Record<CombatSide, AttackBeat | null> = { player: null, monster: null };
  pending: GameEvent[] = [];
  characterDirty = true;
  questsDirty = true;

  constructor(readonly engine: GameEngine, readonly characterName: string, public revision: number, public clock: number) {
    this.lastPush = clock;
  }

  resetBeats() {
    this.beats = { player: null, monster: null };
  }

  markEvents(events: readonly GameEvent[]) {
    for (const e of events) {
      if (e.type === 'COMBAT_ACTION') this.beats[e.actor] = null;
      if (e.type === 'MONSTER_DEFEATED') this.resetBeats();
      if (characterEvents.has(e.type) || ((e.type === 'STATUS_EXPIRED' || e.type === 'STATUS_CLEANSED' || e.type === 'STATUS_APPLIED') && e.target === 'player')) this.characterDirty = true;
      if (e.type.startsWith('QUEST_')) this.questsDirty = true;
    }
  }

  snapshot(full: true): FullSnapshotBundle;
  snapshot(full?: false): WorkerSnapshotBundle;
  snapshot(full = false): WorkerSnapshotBundle {
    const ui = this.engine.getUiSnapshot();
    const combat = ui.combat;
    if (combat.monsterId !== this.meterTarget || !combat.monsterId || combat.respawnRemainingMs > 0) this.resetBeats();
    this.meterTarget = combat.monsterId;
    if (combat.monsterId && combat.respawnRemainingMs === 0) {
      this.beats.player = advanceBeat(this.beats.player, combat.playerActionMs, combat.playerActionIntervalMs, ui.tick);
      this.beats.monster = advanceBeat(this.beats.monster, combat.monsterActionMs, combat.monsterActionIntervalMs, ui.tick);
    }
    const { primaryStats, derivedStats, skills, ...frequent } = ui;
    const previous = this.previousUi;
    const bundle = {
      ui: full ? ui : {
        ...frequent,
        ...(previous?.primaryStats !== primaryStats ? { primaryStats, derivedStats } : {}),
        ...(previous?.skills !== skills ? { skills } : {}),
      },
      attackBeats: { ...this.beats },
      ...(full || ui.bankVersion !== previous?.bankVersion ? { inventory: this.engine.getInventorySnapshot() } : {}),
      ...(full || this.characterDirty ? { character: this.engine.getCharacterSnapshot() } : {}),
      ...(full || this.questsDirty ? { quests: this.engine.getQuestSnapshot() } : {}),
    };
    this.previousUi = ui;
    this.characterDirty = this.questsDirty = false;
    return bundle;
  }

  save() {
    const envelope = serializeSave(this.engine, { revision: this.revision + 1, updatedAt: this.clock, characterName: this.characterName, gameVersion: GAME_VERSION });
    this.revision = envelope.revision;
    return envelope;
  }
}

export class EngineWorkerHost {
  private session: Session | null = null;
  constructor(private readonly options: HostOptions) {}

  private forward(s: Session, ms: number, maxOfflineMs = MAX_OFFLINE_MS) {
    const cap = Math.max(0, Math.min(MAX_OFFLINE_MS, maxOfflineMs));
    const onProgress = (fraction: number) => this.options.postMessage({ type: 'OFFLINE_PROGRESS', fraction, requestedMs: ms, simulatedMs: Math.round(fraction * Math.min(ms, cap)) });
    onProgress(0);
    s.resetBeats();
    const summary = s.engine.fastForward(ms, { maxOfflineMs: cap, onProgress });
    s.characterDirty = s.questsDirty = true;
    return summary;
  }

  private publishTick(s: Session, scheduledAt = s.clock) {
    this.options.postMessage({ type: 'TICK_UPDATE', events: s.pending, ...s.snapshot() });
    s.pending = [];
    s.lastPush = scheduledAt;
  }

  private advance(s: Session, nowMs: number, saveCatchUp = true) {
    // A delayed message or backward clock change must not rewind the elapsed-time cursor.
    const next = Math.max(s.clock, wallClock(nowMs));
    const dt = next - s.clock;
    if (!dt) return;
    if (dt >= BACKGROUND_FAST_FORWARD_THRESHOLD_MS) {
      const summary = this.forward(s, dt);
      s.clock = next;
      this.publishTick(s);
      if (dt >= OFFLINE_SUMMARY_THRESHOLD_MS) {
        this.options.postMessage({ type: 'OFFLINE_SUMMARY', summary });
        if (saveCatchUp) this.options.postMessage({ type: 'SAVE_SNAPSHOT', reason: 'offline', envelope: s.save() });
      }
    } else {
      const events = s.engine.step(dt);
      for (const event of events) s.pending.push(event);
      s.markEvents(events);
      s.clock = next;
      const interval = this.options.snapshotPushIntervalMs ?? SNAPSHOT_PUSH_INTERVAL_MS;
      const sincePush = next - s.lastPush;
      if (sincePush >= interval) this.publishTick(s, interval > 0 ? next - sincePush % interval : next);
    }
  }

  tick(): number {
    this.handle({ type: 'SYNC_CLOCK', nowMs: this.options.now() });
    const interval = this.options.snapshotPushIntervalMs ?? SNAPSHOT_PUSH_INTERVAL_MS;
    if (!this.session || interval <= 0) return TICK_MS;
    const untilPush = this.session.lastPush + interval - this.options.now();
    return Math.max(1, Math.min(TICK_MS, untilPush));
  }

  private start(req: Extract<WorkerRequest, { type: 'LOAD_SAVE' | 'NEW_GAME' }>) {
    this.session = null; // A failed replacement must not keep saving the previous session over this slot.
    const time = wallClock(req.nowMs);
    const { registry, postMessage } = this.options;
    let s: Session;
    let offlineSummary: OfflineSummary | null = null;
    let envelope: SaveEnvelope | undefined;
    if (req.type === 'LOAD_SAVE') {
      let engine: GameEngine;
      try {
        engine = deserializeSave(req.envelope, registry);
      } catch (error) {
        postMessage({ type: 'SESSION_ERROR', requestId: req.requestId, code: 'SAVE_INVALID', message: String(error) });
        return;
      }
      const clock = Math.max(time, req.envelope.updatedAt);
      s = new Session(engine, req.envelope.summary.characterName.trim(), req.restoreRevision ?? req.envelope.revision, clock);
      const dt = clock - req.envelope.updatedAt;
      if (dt > 0) {
        const summary = this.forward(s, dt, req.maxOfflineMs);
        if (dt >= OFFLINE_SUMMARY_THRESHOLD_MS) offlineSummary = summary;
      }
      if (dt > 0 || req.restoreRevision !== undefined) envelope = s.save();
    } else {
      const name = req.characterName.trim();
      if (!name || name.length > 24) {
        postMessage({ type: 'SESSION_ERROR', requestId: req.requestId, code: 'INVALID_NAME', message: 'INVALID_NAME' });
        return;
      }
      s = new Session(new GameEngine(registry, { raceId: req.raceId, starterJobId: req.starterJobId, seed: req.seed ?? time }), name, 0, time);
      envelope = s.save();
    }
    this.session = s;
    postMessage({ type: 'SESSION_LOADED', requestId: req.requestId, characterName: s.characterName, revision: s.revision, offlineSummary, ...s.snapshot(true) });
    if (envelope) postMessage({ type: 'SAVE_SNAPSHOT', requestId: req.requestId, reason: req.type === 'LOAD_SAVE' ? 'offline' : 'init', envelope });
  }

  handle(req: WorkerRequest) {
    const requestId = ('requestId' in req && req.requestId) || req.type;
    const { postMessage } = this.options;
    if (req.type === 'INSPECT_SAVE') {
      try {
        postMessage({ type: 'SAVE_INSPECTED', requestId, result: inspectSave(req.input, this.options.registry) });
      } catch (error) {
        postMessage({ type: 'SAVE_INSPECTED', requestId, result: { error: error instanceof Error ? error.message : 'SAVE_INVALID' } });
      }
      return;
    }
    try {
      if (req.type === 'RESET_SESSION') { this.session = null; return; }
      if (req.type === 'NEW_GAME' || req.type === 'LOAD_SAVE') { this.start(req); return; }
      const s = this.session;
      if (!s) {
        if (req.type !== 'SYNC_CLOCK') postMessage({ type: 'SESSION_ERROR', requestId, code: 'NOT_READY', message: 'NOT_READY' });
        return;
      }
      switch (req.type) {
        case 'SYNC_CLOCK': this.advance(s, req.nowMs); break;
        case 'PREVIEW_ACTIONS': {
          const previews = Object.fromEntries(Object.entries(req.commands).map(([key, command]) =>
            [key, s.engine.getActionAvailability(command)]));
          postMessage({ type: 'ACTION_PREVIEWS', requestId, previews });
          break;
        }
        case 'DISPATCH': {
          this.advance(s, this.options.now()); // Don't apply a new activity to time elapsed before the command.
          if (s.pending.length) this.publishTick(s, s.lastPush);
          const result = s.engine.dispatch(req.command);
          s.markEvents(result.events);
          if (result.ok && preferenceCommands.has(req.command.type)) s.characterDirty = true;
          postMessage({ type: 'COMMAND_RESULT', requestId, result, ...s.snapshot() });
          break;
        }
        case 'REQUEST_SAVE':
          this.advance(s, req.nowMs, false);
          postMessage({ type: 'SAVE_SNAPSHOT', reason: req.reason, requestId: req.requestId, envelope: s.save() });
          break;
        case 'SIMULATE_OFFLINE': {
          this.advance(s, req.nowMs, false);
          const summary = this.forward(s, req.durationMs, req.maxOfflineMs);
          this.publishTick(s);
          postMessage({ type: 'OFFLINE_SUMMARY', summary });
          postMessage({ type: 'SAVE_SNAPSHOT', reason: 'offline', requestId, envelope: s.save() });
          break;
        }
      }
    } catch (error) {
      this.session = null;
      postMessage({ type: 'SESSION_ERROR', requestId, code: 'SESSION_FAILED', message: error instanceof Error ? error.message : String(error) });
    }
  }
}
