import type { GameDataRegistry } from '@lineage/game-data';
import type { ActionPlan, EmitEvent, EngineState, GameCommand } from '../contracts';
import { addItem, canAddItems, getItemQty, removeItem } from './bank';
import { syncCollectQuests } from './quests';
import { meets } from './unlocks';

export function preparePurchase(
  state: EngineState, registry: GameDataRegistry, command: Extract<GameCommand, { type: 'BUY_ITEM' }>,
): ActionPlan {
  const shop = registry.shops.get(command.shopId);
  if (!shop) return { reason: 'UNKNOWN_SHOP' };
  const listing = shop.listings.find(({ itemId }) => itemId === command.itemId);
  if (!listing) return { reason: 'ITEM_NOT_FOR_SALE' };
  if (!Number.isSafeInteger(command.quantity) || command.quantity < 1) return { reason: 'INVALID_QUANTITY' };
  const missingConditions = listing.unlockConditions.filter(condition => !meets(state, condition));
  if (missingConditions.length) return { reason: 'ITEM_LOCKED', missingConditions };
  const cost = command.quantity * listing.buyPrice;
  const qty = command.quantity * listing.bundleQty;
  if (!Number.isSafeInteger(cost) || !Number.isSafeInteger(qty)) return { reason: 'CAPACITY_LIMIT' };
  if (state.gold < cost) return { reason: 'INSUFFICIENT_GOLD' };
  if (!canAddItems(state, [{ itemId: listing.itemId, qty }])) return { reason: 'CAPACITY_LIMIT' };
  return (emit) => {
    state.gold -= cost;
    emit({ type: 'GOLD_CHANGED', amount: -cost });
    addItem(state, listing.itemId, qty, emit);
    syncCollectQuests(state, registry, emit, listing.itemId);
  };
}

export function sellItem(
  state: EngineState, registry: GameDataRegistry, command: Extract<GameCommand, { type: 'SELL_ITEM' }>, emit: EmitEvent,
): string | null {
  const item = registry.items.get(command.itemId);
  if (!item) return 'UNKNOWN_ITEM';
  if (!Number.isSafeInteger(command.quantity) || command.quantity < 1) return 'INVALID_QUANTITY';
  const proceeds = item.sellPrice * command.quantity;
  if (!Number.isSafeInteger(state.gold + proceeds)) return 'GOLD_OVERFLOW';
  if (getItemQty(state, item.id) < command.quantity) return 'ITEM_NOT_OWNED';
  if (!Number.isSafeInteger(state.bankVersion + 1)) return 'CAPACITY_LIMIT';
  removeItem(state, item.id, command.quantity, emit);
  syncCollectQuests(state, registry, emit, item.id);
  if (proceeds > 0) {
    state.gold += proceeds;
    emit({ type: 'GOLD_CHANGED', amount: proceeds });
  }
  return null;
}
