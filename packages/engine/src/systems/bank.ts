import type { EmitEvent, EngineState } from '../contracts';

/** 背包与仓库数量辅助模块：所有修改均通过安全整数预检与 bankVersion 递增保证原子一致性。 */
export type ItemAmount = { readonly itemId: string; readonly qty: number };

/** 查询背包中指定物品的堆叠数量（不含已穿戴装备）。 */
export function getItemQty(state: EngineState, itemId: string): number {
  return state.bank[itemId] ?? 0;
}

/** 查询玩家持有的物品总数（背包堆叠 + 装备栏已穿戴，双手/连体装仅存主槽不会重复计数）。 */
export function getOwnedItemQty(state: EngineState, itemId: string): number {
  let total = getItemQty(state, itemId);
  for (const equippedId of Object.values(state.equipment)) {
    if (equippedId === itemId) total += 1;
  }
  return total;
}

function assertQuantity(quantity: number): void {
  if (!Number.isSafeInteger(quantity) || quantity < 1) throw new RangeError('Quantity must be a positive safe integer');
}

function touchBank(state: EngineState): void {
  assertQuantity(state.bankVersion + 1);
  state.bankVersion++;
}

/**
 * 原子容量预检：在真正修改背包前模拟先扣 reductions、再加 additions，
 * 确保全部堆叠数量与 bankVersion 均不超出安全整数上限（Number.MAX_SAFE_INTEGER）。
 */
export function canAddItems(
  state: EngineState,
  additions: readonly ItemAmount[],
  extraVersionTouches = 0,
  reductions: readonly ItemAmount[] = [],
): boolean {
  if (!Number.isSafeInteger(state.bankVersion + extraVersionTouches + additions.length)) return false;
  const projected = new Map<string, number>();
  for (const { itemId, qty } of reductions) {
    assertQuantity(qty);
    const current = projected.get(itemId) ?? getItemQty(state, itemId);
    const next = current - qty;
    if (next < 0) return false;
    projected.set(itemId, next);
  }
  for (const { itemId, qty } of additions) {
    assertQuantity(qty);
    const current = projected.get(itemId) ?? getItemQty(state, itemId);
    const next = current + qty;
    if (!Number.isSafeInteger(next)) return false;
    projected.set(itemId, next);
  }
  return true;
}

/** 向背包增加指定数量物品，递增 bankVersion 并派发 ITEM_ADDED 事件。 */
export function addItem(state: EngineState, itemId: string, quantity: number, emit: EmitEvent): void {
  assertQuantity(quantity);
  const next = getItemQty(state, itemId) + quantity;
  assertQuantity(next);
  touchBank(state);
  state.bank[itemId] = next;
  emit({ type: 'ITEM_ADDED', itemId, quantity });
}

/** 从背包扣减指定数量物品（不足返回 false），清零时删除键并派发 ITEM_REMOVED 事件。 */
export function removeItem(state: EngineState, itemId: string, quantity: number, emit: EmitEvent): boolean {
  assertQuantity(quantity);
  const next = getItemQty(state, itemId) - quantity;
  if (next < 0) return false;
  touchBank(state);
  if (next === 0) delete state.bank[itemId];
  else state.bank[itemId] = next;
  emit({ type: 'ITEM_REMOVED', itemId, quantity });
  return true;
}

/** 汇总去重校验背包是否满足配方所需的全部原料数量（支持 inputs 中重复出现同一 itemId）。 */
export function hasAllInputs(state: EngineState, inputs: readonly ItemAmount[]): boolean {
  const totals = new Map<string, number>();
  for (const { itemId, qty } of inputs) {
    assertQuantity(qty);
    const total = (totals.get(itemId) ?? 0) + qty;
    if (total > getItemQty(state, itemId)) return false;
    totals.set(itemId, total);
  }
  return true;
}
