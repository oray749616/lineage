import type { GameDataRegistry, ModifierCondition, ModifierEntry, ModifierStat, WeaponType } from '@lineage/game-data';
import type { EngineState } from '../contracts';

export interface ModifierContext {
  readonly weaponType: WeaponType | null;
  readonly armorType: 'heavy' | 'light' | 'robe' | null;
  readonly shieldEquipped: boolean;
}

const EMPTY_CONTEXT: ModifierContext = { weaponType: null, armorType: null, shieldEquipped: false };

/** 护甲精通以胸甲为准；有独立腿甲时，其材质必须与胸甲一致。 */
export function buildModifierContext(state: EngineState, registry: GameDataRegistry): ModifierContext {
  const item = (slot: keyof EngineState['equipment']) => registry.items.get(state.equipment[slot] ?? '');
  const chest = item('chest')?.armorType;
  const legs = item('legs');
  return {
    weaponType: item('weapon')?.weaponType ?? null,
    armorType: (chest === 'heavy' || chest === 'light' || chest === 'robe') && (!legs || legs.armorType === chest) ? chest : null,
    shieldEquipped: item('shield')?.equipSlot === 'shield',
  };
}

function matchesCondition(condition: ModifierCondition, context: ModifierContext): boolean {
  switch (condition.type) {
    case 'WEAPON_TYPE': return context.weaponType !== null && condition.weaponTypes.includes(context.weaponType);
    case 'ARMOR_TYPE': return context.armorType === condition.armorType;
    case 'SHIELD_EQUIPPED': return context.shieldEquipped;
  }
}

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

  /** 按给定顺序汇总条件已满足的条目；scope 仍无条件拒绝。 */
  rebuild(entries: readonly ModifierEntry[], context: ModifierContext = EMPTY_CONTEXT): void {
    if (!this.dirty) return;
    this.buckets.clear();
    for (const { stat, op, value, scope, condition } of entries) {
      if (scope !== undefined) throw new Error(`Unsupported modifier scope: ${scope}`);
      if (condition && !matchesCondition(condition, context)) continue;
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
