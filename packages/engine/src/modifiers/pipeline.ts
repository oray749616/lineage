import type { ModifierEntry, ModifierStat } from '@lineage/game-data';

type Bucket = { flat: number; addPct: number; mult: number };

/**
 * 统一属性修饰符管线（带脏标记缓存）：
 * 汇总公式：clamp((Base + ΣFlat) × (1 + ΣAddPct) × ΠMult, min, max)。
 * 仅在种族/职业/被动/装备变更时 markDirty 重建，Tick 内保持 O(1) 读取。
 */
export class ModifierPipeline {
  private dirty = true;
  private readonly buckets = new Map<ModifierStat, Bucket>();

  get needsRebuild(): boolean { return this.dirty; }
  markDirty(): void { this.dirty = true; }

  /** 按调用方提供的确定性顺序重建属性桶；未实现的 scope/condition 走 fail-closed 直接抛错。 */
  rebuild(entries: readonly ModifierEntry[]): void {
    if (!this.dirty) return;
    this.buckets.clear();
    for (const { stat, op, value, scope, condition } of entries) {
      if (scope !== undefined) throw new Error(`Unsupported modifier scope: ${scope}`);
      if (condition !== undefined) throw new Error(`Unsupported modifier condition: ${condition.type}`);
      const bucket = this.buckets.get(stat) ?? { flat: 0, addPct: 0, mult: 1 };
      if (op === 'mult') bucket.mult *= value;
      else bucket[op] += value;
      this.buckets.set(stat, bucket);
    }
    this.dirty = false;
  }

  /** 基于已缓存的属性桶计算单个属性的最终值并做边界钳制。 */
  computeStat(stat: ModifierStat, baseValue: number, clamp: { min?: number; max?: number } = {}): number {
    const bucket = this.buckets.get(stat);
    const value = bucket ? (baseValue + bucket.flat) * (1 + bucket.addPct) * bucket.mult : baseValue;
    if (!Number.isFinite(value)) throw new RangeError(`Non-finite stat: ${stat}`);
    return Math.min(clamp.max ?? Infinity, Math.max(clamp.min ?? -Infinity, value));
  }
}
