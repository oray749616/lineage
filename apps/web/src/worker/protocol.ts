import type { CharacterSnapshot, CombatSide, CommandResult, GameCommand, GameEvent, InventorySnapshot, OfflineSummary, QuestSnapshot, SaveEnvelope, UiSnapshot } from '@lineage/engine';

export const OFFLINE_SUMMARY_THRESHOLD_MS = 60_000;
export const BACKGROUND_FAST_FORWARD_THRESHOLD_MS = 5_000;
export const SNAPSHOT_PUSH_INTERVAL_MS = 100;
export const GAME_VERSION = '0.1.0';
export type SaveReason = 'autosave' | 'manual' | 'visibility' | 'init' | 'offline';
export interface AttackBeat { elapsedMs: number; fraction: number; cycleTick: number }
export type AttackBeats = Readonly<Record<CombatSide, AttackBeat | null>>;
export interface WorkerSnapshotBundle { ui: UiSnapshot; attackBeats: AttackBeats; inventory?: InventorySnapshot; character?: CharacterSnapshot; quests?: QuestSnapshot }
export type WorkerRequest =
  | { type: 'NEW_GAME'; requestId: string; characterName: string; raceId: string; starterJobId: string; seed?: number; nowMs: number }
  | { type: 'LOAD_SAVE'; requestId: string; envelope: SaveEnvelope; nowMs: number; maxOfflineMs?: number; restoreRevision?: number }
  | { type: 'SIMULATE_OFFLINE'; requestId: string; durationMs: number; nowMs: number; maxOfflineMs?: number }
  | { type: 'DISPATCH'; requestId: string; command: GameCommand }
  | { type: 'REQUEST_SAVE'; requestId?: string; nowMs: number; reason: SaveReason }
  | { type: 'SYNC_CLOCK'; nowMs: number }
  | { type: 'RESET_SESSION'; requestId: string };
export type WorkerMessage =
  | { type: 'READY'; gameVersion: string }
  | ({ type: 'SESSION_LOADED'; requestId: string; characterName: string; revision: number; offlineSummary: OfflineSummary | null } & Required<WorkerSnapshotBundle>)
  | { type: 'SESSION_ERROR'; requestId: string; code: string; message: string }
  | ({ type: 'TICK_UPDATE'; events: GameEvent[] } & WorkerSnapshotBundle)
  | ({ type: 'COMMAND_RESULT'; requestId: string; result: CommandResult } & WorkerSnapshotBundle)
  | { type: 'OFFLINE_PROGRESS'; fraction: number; requestedMs: number; simulatedMs: number }
  | { type: 'OFFLINE_SUMMARY'; summary: OfflineSummary }
  | { type: 'SAVE_SNAPSHOT'; requestId?: string; reason: SaveReason; envelope: SaveEnvelope };
