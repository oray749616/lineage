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
