import type { InventorySnapshot } from '@lineage/engine';
import { EquipmentSlotSchema, loadCoreGameData, type EquipmentSlot } from '@lineage/game-data';

let data: ReturnType<typeof loadCoreGameData> | undefined;
export const getCoreGameData = () => (data ??= loadCoreGameData());
export const getPlayableRaces = () => [...getCoreGameData().registry.races.values()];
export function getStarterJobsForRace(id: string) {
  const { races, jobs } = getCoreGameData().registry;
  return (races.get(id)?.starterJobIds ?? []).map((jobId) => jobs.get(jobId)!);
}

/** Multi-slot gear is stored once, under the slot that owns it. */
export function equippedOwner(equipment: InventorySnapshot['equipment'], slot: EquipmentSlot) {
  const { items } = getCoreGameData().registry;
  return EquipmentSlotSchema.options.find((owner) => {
    const id = equipment[owner];
    return id && (owner === slot || items.get(id)?.occupiesSlots?.includes(slot));
  });
}

/** Progress follows definition order in QuestSnapshot. Keep the last objective visible until turn-in. */
export function currentObjective(questId: string, progress: readonly number[]) {
  const quest = getCoreGameData().registry.quests.get(questId);
  if (!quest) return;
  const next = quest.objectives.findIndex((goal, index) => (progress[index] ?? 0) < goal.qty);
  const index = next < 0 ? quest.objectives.length - 1 : next;
  return { goal: quest.objectives[index]!, count: progress[index] ?? 0 };
}
