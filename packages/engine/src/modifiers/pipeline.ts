import type { ModifierEntry, ModifierStat } from '@lineage/game-data';

type Bucket = { flat: number; addPct: number; mult: number };

export class ModifierPipeline {
  private dirty = true;
  private readonly buckets = new Map<ModifierStat, Bucket>();

  get needsRebuild(): boolean { return this.dirty; }
  markDirty(): void { this.dirty = true; }

  rebuild(entries: readonly ModifierEntry[]): void {
    if (!this.dirty) return;
    this.buckets.clear();
    for (const { stat, op, value, scope } of entries) {
      if (scope !== undefined) throw new Error(`Unsupported modifier scope: ${scope}`);
      const bucket = this.buckets.get(stat) ?? { flat: 0, addPct: 0, mult: 1 };
      if (op === 'mult') bucket.mult *= value;
      else bucket[op] += value;
      this.buckets.set(stat, bucket);
    }
    this.dirty = false;
  }

  computeStat(stat: ModifierStat, baseValue: number, clamp: { min?: number; max?: number } = {}): number {
    const bucket = this.buckets.get(stat);
    const value = bucket ? (baseValue + bucket.flat) * (1 + bucket.addPct) * bucket.mult : baseValue;
    if (!Number.isFinite(value)) throw new RangeError(`Non-finite stat: ${stat}`);
    return Math.min(clamp.max ?? Infinity, Math.max(clamp.min ?? -Infinity, value));
  }
}
