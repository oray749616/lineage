import type { CheckedSave } from './inspect-save';
import type { ActionAvailability, PreviewCommand, CharacterSnapshot, CombatSide, CommandResult, GameCommand, GameEvent, InventorySnapshot, OfflineSummary, QuestSnapshot, SaveEnvelope, UiSnapshot } from '@lineage/engine';

export const OFFLINE_SUMMARY_THRESHOLD_MS = 60_000;
export const BACKGROUND_FAST_FORWARD_THRESHOLD_MS = 5_000;
export const SNAPSHOT_PUSH_INTERVAL_MS = 100;
export const GAME_VERSION = '0.1.0';
export type SaveReason = 'autosave' | 'manual' | 'visibility' | 'init' | 'offline';
export interface AttackBeat { elapsedMs: number; fraction: number; cycleTick: number }
export type AttackBeats = Readonly<Record<CombatSide, AttackBeat | null>>;
type LowFrequencyFields = 'primaryStats' | 'derivedStats' | 'skills';
export type UiUpdate = Omit<UiSnapshot, LowFrequencyFields> & Partial<Pick<UiSnapshot, LowFrequencyFields>>;
export interface WorkerSnapshotBundle { ui: UiUpdate; attackBeats: AttackBeats; inventory?: InventorySnapshot; character?: CharacterSnapshot; quests?: QuestSnapshot }
export type FullSnapshotBundle = Required<WorkerSnapshotBundle> & { ui: UiSnapshot };
export type ActionQueries = Readonly<Record<string, PreviewCommand>>;
export type ActionPreviews = Readonly<Record<string, ActionAvailability>>;
export type WorkerRequest =
  | { type: 'INSPECT_SAVE'; requestId: string; input: SaveEnvelope | string }
  | { type: 'PREVIEW_ACTIONS'; requestId: string; commands: ActionQueries }
  | { type: 'NEW_GAME'; requestId: string; characterName: string; raceId: string; starterJobId: string; seed?: number; nowMs: number }
  | { type: 'LOAD_SAVE'; requestId: string; envelope: SaveEnvelope; nowMs: number; maxOfflineMs?: number; restoreRevision?: number }
  | { type: 'SIMULATE_OFFLINE'; requestId: string; durationMs: number; nowMs: number; maxOfflineMs?: number }
  | { type: 'DISPATCH'; requestId: string; command: GameCommand }
  | { type: 'REQUEST_SAVE'; requestId?: string; nowMs: number; reason: SaveReason }
  | { type: 'SYNC_CLOCK'; nowMs: number }
  | { type: 'RESET_SESSION'; requestId: string };
export type WorkerMessage =
  | { type: 'SAVE_INSPECTED'; requestId: string; result: CheckedSave | { error: string } }
  | { type: 'ACTION_PREVIEWS'; requestId: string; previews: ActionPreviews }
  | { type: 'READY'; gameVersion: string }
  | ({ type: 'SESSION_LOADED'; requestId: string; characterName: string; revision: number; offlineSummary: OfflineSummary | null } & FullSnapshotBundle)
  | { type: 'SESSION_ERROR'; requestId: string; code: string; message: string }
  | ({ type: 'TICK_UPDATE'; events: GameEvent[] } & WorkerSnapshotBundle)
  | ({ type: 'COMMAND_RESULT'; requestId: string; result: CommandResult } & WorkerSnapshotBundle)
  | { type: 'OFFLINE_PROGRESS'; fraction: number; requestedMs: number; simulatedMs: number }
  | { type: 'OFFLINE_SUMMARY'; summary: OfflineSummary }
  | { type: 'SAVE_SNAPSHOT'; requestId?: string; reason: SaveReason; envelope: SaveEnvelope };
