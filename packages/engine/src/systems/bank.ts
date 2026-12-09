import type { EmitEvent, EngineState } from '../contracts';

export type ItemAmount = { readonly itemId: string; readonly qty: number };

export function getItemQty(state: EngineState, itemId: string): number {
  return state.bank[itemId] ?? 0;
}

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

export function addItem(state: EngineState, itemId: string, quantity: number, emit: EmitEvent): void {
  assertQuantity(quantity);
  const next = getItemQty(state, itemId) + quantity;
  assertQuantity(next);
  touchBank(state);
  state.bank[itemId] = next;
  emit({ type: 'ITEM_ADDED', itemId, quantity });
}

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
