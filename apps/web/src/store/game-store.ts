import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { useShallow } from 'zustand/react/shallow';
import type { CharacterSnapshot, GameEvent, InventorySnapshot, OfflineSummary, QuestSnapshot, UiSnapshot } from '@lineage/engine';
import { OFFLINE_SUMMARY_THRESHOLD_MS, type AttackBeats, type WorkerSnapshotBundle, type WorkerMessage } from '../worker/protocol';

export type AppPhase = 'booting' | 'character_creation' | 'playing' | 'fast_forwarding' | 'corrupted_save' | 'storage_error' | 'session_error' | 'save_conflict';
export type NavSectionId = 'overview' | 'combat' | 'character' | 'inventory' | 'gathering' | 'crafting' | 'shop' | 'quests' | 'settings';
export interface GameStoreState {
  phase: AppPhase; activeNav: NavSectionId; characterName: string; revision: number; lastSavedAt: number | null; isSaving: boolean;
  attackBeats: AttackBeats; ui: UiSnapshot | null; inventory: InventorySnapshot | null; character: CharacterSnapshot | null; quests: QuestSnapshot | null;
  offlineProgress: { fraction: number; requestedMs: number; simulatedMs: number }; offlineSummary: OfflineSummary | null;
  saveFailed: boolean; backupDates: readonly number[];
  loadError: string | null; recentEvents: readonly GameEvent[];
}
const initial = (): GameStoreState => ({ phase: 'booting', activeNav: 'overview', characterName: '', revision: 0, lastSavedAt: null, isSaving: false, attackBeats: { player: null, monster: null }, ui: null, inventory: null, character: null, quests: null, offlineProgress: { fraction: 0, requestedMs: 0, simulatedMs: 0 }, offlineSummary: null, saveFailed: false, backupDates: [], loadError: null, recentEvents: [] });
const store = createStore<GameStoreState>()(initial);
export const useGameStore = <T,>(selector: (s: GameStoreState) => T) => useStore(store, selector);
export const useGameStoreShallow = <T,>(selector: (s: GameStoreState) => T) => useStore(store, useShallow(selector));
export const gameStoreActions = {
  read: store.getState, patch: store.setState,
  setActiveNav: (activeNav: NavSectionId) => store.setState({ activeNav }),
  dismissOfflineSummary: () => store.setState({ offlineSummary: null }),
  reset: (phase: AppPhase) => store.setState({ ...initial(), phase }, true),
  startOffline: (requestedMs: number) => store.setState({ phase: 'fast_forwarding', offlineProgress: { fraction: 0, requestedMs, simulatedMs: 0 } }),
  reportProgress({ fraction, requestedMs, simulatedMs }: GameStoreState['offlineProgress']) {
    // Short background catch-ups do not emit a summary; leave an active shell visible.
    store.setState({ ...(requestedMs >= OFFLINE_SUMMARY_THRESHOLD_MS ? { phase: 'fast_forwarding' as const } : {}), offlineProgress: { fraction, requestedMs, simulatedMs } });
  },
  finishOffline: (offlineSummary: OfflineSummary) => store.setState({ phase: 'playing', offlineSummary }),
  applyBundle(bundle: WorkerSnapshotBundle, events: readonly GameEvent[] = []) {
    const { ui, attackBeats, character, inventory, quests } = bundle;
    store.setState(s => {
      const primaryStats = ui.primaryStats ?? s.ui?.primaryStats;
      const derivedStats = ui.derivedStats ?? s.ui?.derivedStats;
      const skills = ui.skills ?? s.ui?.skills;
      if (!primaryStats || !derivedStats || !skills) throw new Error('Missing initial snapshot');
      return {
        ui: { ...ui, primaryStats, derivedStats, skills },
        attackBeats,
        ...(character && { character }),
        ...(inventory && { inventory }),
        ...(quests && { quests }),
        ...(events.length > 0 ? { recentEvents: [...s.recentEvents, ...events].slice(-50) } : {}),
      };
    });
  },
  loaded(m: Extract<WorkerMessage, {type: 'SESSION_LOADED'}>) {
    this.applyBundle(m);
    store.setState({ phase: 'playing', characterName: m.characterName, revision: m.revision, offlineSummary: m.offlineSummary, loadError: null });
  },
};
