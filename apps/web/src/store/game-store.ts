import type { SlotView } from '../storage/slot-library';
import type { WindowId } from './windows';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { useShallow } from 'zustand/react/shallow';
import type { CharacterSnapshot, GameEvent, InventorySnapshot, OfflineSummary, QuestSnapshot, UiSnapshot } from '@lineage/engine';
import { OFFLINE_SUMMARY_THRESHOLD_MS, type AttackBeats, type WorkerSnapshotBundle, type WorkerMessage } from '../worker/protocol';

export type AppPhase = 'booting' | 'slot_select' | 'backups' | 'character_creation' | 'playing' | 'fast_forwarding' | 'corrupted_save' | 'storage_error' | 'session_error' | 'save_conflict';
export interface GameStoreState {
  slotId: string; slots: SlotView[]; switching: boolean; hasRescue: boolean;
  phase: AppPhase; windows: readonly WindowId[]; trackedQuestId: string | null; characterName: string; revision: number; lastSavedAt: number | null; isSaving: boolean;
  attackBeats: AttackBeats; ui: UiSnapshot | null; inventory: InventorySnapshot | null; character: CharacterSnapshot | null; quests: QuestSnapshot | null;
  offlineProgress: { fraction: number; requestedMs: number; simulatedMs: number }; offlineSummary: OfflineSummary | null;
  saveFailed: boolean; backups: readonly { index: number; name: string; updatedAt: number }[];
  combatLog: readonly { id: string; event: GameEvent }[];
  loadError: string | null; recentEvents: readonly GameEvent[];
}
const initial = (): GameStoreState => ({
  phase: 'booting', slotId: '', slots: [], switching: false, hasRescue: false,
  characterName: '', revision: 0, lastSavedAt: null, isSaving: false, saveFailed: false, backups: [],
  windows: [], trackedQuestId: null, attackBeats: { player: null, monster: null },
  ui: null, inventory: null, character: null, quests: null,
  offlineProgress: { fraction: 0, requestedMs: 0, simulatedMs: 0 }, offlineSummary: null,
  loadError: null, recentEvents: [], combatLog: [],
});
const store = createStore<GameStoreState>()(initial);
export const useGameStore = <T,>(selector: (s: GameStoreState) => T) => useStore(store, selector);
export const useGameStoreShallow = <T,>(selector: (s: GameStoreState) => T) => useStore(store, useShallow(selector));
export const gameStoreActions = {
  read: store.getState, patch: store.setState,
  // Back to front. Window state belongs to this session, never to the simulation or save.
  openWindow(id: WindowId) {
    store.setState(s => s.windows.at(-1) === id ? s : {
      windows: [...s.windows.filter(key => key !== id), id],
    });
  },
  closeWindow(id = store.getState().windows.at(-1)) {
    if (id) store.setState(s => ({ windows: s.windows.filter(key => key !== id) }));
  },
  trackQuest(questId: string) {
    store.setState(s => s.quests?.active[questId] ? { trackedQuestId: questId } : s);
  },
  dismissOfflineSummary: () => store.setState({ offlineSummary: null }),
  reset: (phase: AppPhase, slotId = '') => store.setState({ ...initial(), phase, slotId }, true),
  startOffline: (requestedMs: number) => store.setState({ phase: 'fast_forwarding', offlineProgress: { fraction: 0, requestedMs, simulatedMs: 0 } }),
  reportProgress({ fraction, requestedMs, simulatedMs }: GameStoreState['offlineProgress']) {
    // Short background catch-ups do not emit a summary; leave an active shell visible.
    store.setState({ ...(requestedMs >= OFFLINE_SUMMARY_THRESHOLD_MS ? { phase: 'fast_forwarding' as const } : {}), offlineProgress: { fraction, requestedMs, simulatedMs } });
  },
  finishOffline: (offlineSummary: OfflineSummary) => store.setState({ phase: 'playing', offlineSummary }),
  applyBundle(bundle: WorkerSnapshotBundle, events: readonly GameEvent[] = [], source: 'command' | 'tick' = 'command') {
    const { ui, attackBeats, character, inventory, quests } = bundle;
    store.setState(s => {
      // Commands (e.g. purchases during combat) are not combat rewards. A fatal tick may end combat.
      const monster = s.ui?.combat.monsterId ?? ui.combat.monsterId;
      const combatLog = source === 'tick' && monster && events.length
        ? [...s.combatLog, ...events.map((event, index) => ({ id: `${ui.tick}:${index}`, event }))].slice(-50)
        : s.combatLog;
      const primaryStats = ui.primaryStats ?? s.ui?.primaryStats;
      const derivedStats = ui.derivedStats ?? s.ui?.derivedStats;
      const skills = ui.skills ?? s.ui?.skills;
      if (!primaryStats || !derivedStats || !skills) throw new Error('Missing initial snapshot');
      return {
        combatLog,
        ui: { ...ui, primaryStats, derivedStats, skills },
        attackBeats,
        ...(character && { character }),
        ...(inventory && { inventory }),
        ...(quests && {
          quests,
          // Tracking is a session preference. Only change it when the quest leaves the snapshot.
          trackedQuestId: s.trackedQuestId && quests.active[s.trackedQuestId]
            ? s.trackedQuestId
            : Object.keys(quests.active)[0] ?? null,
        }),
        ...(events.length > 0 ? { recentEvents: [...s.recentEvents, ...events].slice(-50) } : {}),
      };
    });
  },
  loaded(m: Extract<WorkerMessage, {type: 'SESSION_LOADED'}>) {
    this.applyBundle(m);
    store.setState({ phase: 'playing', recentEvents: [], combatLog: [], characterName: m.characterName, revision: m.revision, offlineSummary: m.offlineSummary, loadError: null });
  },
};
