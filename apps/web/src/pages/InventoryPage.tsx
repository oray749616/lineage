import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PreviewCommand } from '@lineage/engine';
import { ActionButton } from '../components/ActionButton';
import { Button, Chip, CloseButton, Surface, Tabs, Tooltip } from '@heroui/react';
import { EquipmentSlotSchema, isSlotCompatible, type EquipmentSlot, type Item } from '@lineage/game-data';
import {
  BootIcon,
  CircleIcon,
  CoinsIcon,
  CrownIcon,
  DiamondIcon,
  DropIcon,
  FlaskIcon,
  MedalIcon,
  HandPalmIcon,
  PackageIcon,
  PantsIcon,
  ScrollIcon,
  ShieldIcon,
  SparkleIcon,
  SwordIcon,
  TShirtIcon,
} from '@phosphor-icons/react';
import { useMediaQuery } from '../components/useMediaQuery';
import { ItemDetails } from '../components/ItemDetails';
import { equippedOwner, getCoreGameData } from '../data/game-data';
import { useGameLocale } from '../i18n';
import { runCommand, useActionPreviews } from '../runtime/ui-actions';
import { gameStoreActions, useGameStore } from '../store/game-store';

const leftSlots = [null, 'helmet', null, 'weapon', 'chest', 'shield', 'gloves', 'legs', 'boots'] as const;
const rightSlots = [null, 'necklace', null, 'earring1', null, 'earring2', 'ring1', null, 'ring2'] as const;
const slotIcons = {
  helmet: CrownIcon,
  chest: TShirtIcon,
  legs: PantsIcon,
  gloves: HandPalmIcon,
  boots: BootIcon,
  weapon: SwordIcon,
  shield: ShieldIcon,
  necklace: MedalIcon,
  earring1: DropIcon,
  earring2: DropIcon,
  ring1: CircleIcon,
  ring2: CircleIcon,
};
type Selection = { slot: EquipmentSlot } | { itemId: string };
const pageSize = 28;

function itemIcon(item: Item) {
  if (item.equipSlot) {
    const slot = EquipmentSlotSchema.options.find((slot) => isSlotCompatible(item.equipSlot!, slot));
    if (slot) return slotIcons[slot];
  }
  switch (item.category) {
    case 'quest':
      return ScrollIcon;
    case 'consumable':
      return FlaskIcon;
    case 'soulshot':
    case 'spiritshot':
      return SparkleIcon;
    case 'material':
      return DiamondIcon;
    default:
      return PackageIcon;
  }
}

function InventoryGold() {
  const { t } = useGameLocale();
  const gold = useGameStore((s) => s.ui?.gold ?? 0);
  return (
    <span className="flex items-center gap-1.5">
      <CoinsIcon aria-hidden className="text-warning" />
      {gold.toLocaleString()} {t('gold')}
    </span>
  );
}

function SlotButton({
  label,
  selected,
  tooltip,
  item,
  equipped,
  select,
  activate,
  children,
}: {
  label: string;
  selected: boolean;
  tooltip: { shortScreen: boolean; open: boolean; setOpen: (open: boolean) => void };
  item?: Item;
  equipped?: Item;
  select: () => void;
  activate?: () => void;
  children: React.ReactNode;
}) {
  const { shortScreen, open, setOpen } = tooltip;
  const props = {
    'aria-label': label,
    'aria-pressed': selected,
    onClick: select,
    onDoubleClick: activate,
    className: `relative grid aspect-square w-full cursor-pointer place-items-center rounded-lg border hover:border-muted focus-visible:outline-2 focus-visible:outline-focus
      ${selected ? 'border-accent bg-accent-soft text-accent' : item ? 'border-border bg-surface text-accent' : 'border-transparent bg-surface-secondary text-muted'}`,
  };
  if (!item) return <button type="button" title={label} {...props}>{children}</button>;
  return (
    <Tooltip isOpen={open} onOpenChange={setOpen} delay={0} closeDelay={0}>
      <Tooltip.Trigger<'button'>
        render={button => <button type="button" {...button} />}
        {...props}
        onPointerMove={event => {
          // After a shortcut, pointerenter can precede the switch out of keyboard modality.
          if (!open && event.pointerType === 'mouse' && !event.buttons) setOpen(true);
        }}
      >
        {children}
      </Tooltip.Trigger>
      <Tooltip.Content placement={shortScreen ? 'left' : 'top start'} offset={8}
        className="item-tooltip w-64 max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain p-3">
        <ItemDetails item={item} equipped={equipped} />
      </Tooltip.Content>
    </Tooltip>
  );
}

export function InventoryPage() {
  const { t, entityName } = useGameLocale();
  const shortScreen = useMediaQuery('(height < 40rem) and (width >= 36rem)');
  const [tooltipKey, setTooltipKey] = useState<string>();
  function tooltipFor(key: string) {
    return {
      shortScreen,
      open: tooltipKey === key,
      setOpen: (open: boolean) => setTooltipKey(current => open ? key : current === key ? undefined : current),
    };
  }
  const inventory = useGameStore((s) => s.inventory);
  const { items, armorSets } = getCoreGameData().registry;
  const [selection, select] = useState<Selection>();
  const details = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (selection && window.matchMedia('(pointer: coarse)').matches) {
      details.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [selection]);
  const [category, setCategory] = useState('general');
  const [sorted, setSorted] = useState(false);
  const [page, setPage] = useState(0);
  const commands = useMemo(() => {
    const queries: Record<string, PreviewCommand> = {};
    if (!inventory) return queries;
    for (const slot of EquipmentSlotSchema.options) {
      if (inventory.equipment[slot]) queries[slot] = { type: 'UNEQUIP_SLOT', slot };
    }
    for (const itemId of Object.keys(inventory.bank)) {
      const equipSlot = items.get(itemId)?.equipSlot;
      if (!equipSlot) continue;
      for (const slot of EquipmentSlotSchema.options) {
        if (isSlotCompatible(equipSlot, slot)) queries[`${itemId}/${slot}`] = { type: 'EQUIP_ITEM', slot, itemId };
      }
    }
    return queries;
  }, [inventory, items]);
  const previews = useActionPreviews(commands);
  if (!inventory) return null;
  const { bank, equipment } = inventory;
  const slots = EquipmentSlotSchema.options;
  const occupiedBy = (slot: EquipmentSlot) => equippedOwner(equipment, slot);
  const selectedSlot = selection && 'slot' in selection ? selection.slot : undefined;
  const owner = selectedSlot && occupiedBy(selectedSlot);
  const itemId =
    selection && 'itemId' in selection && bank[selection.itemId] ? selection.itemId : owner && equipment[owner];
  const item = itemId && items.get(itemId);
  function bagEntries(contents: Readonly<Record<string, number>>, tab: string) {
    const entries = Object.entries(contents).filter(
      ([id]) => (items.get(id)?.category === 'quest') === (tab === 'quest'),
    );
    if (sorted) entries.sort(([a], [b]) => entityName(a).localeCompare(entityName(b), 'zh-CN'));
    return entries;
  }
  const entries = bagEntries(bank, category);
  const lastPage = Math.max(0, Math.ceil(entries.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  const visible = entries.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const candidates = selectedSlot && !owner
    ? Object.keys(bank).filter(id => commands[`${id}/${selectedSlot}`])
    : [];
  const match = candidates.find(id => previews[`${id}/${selectedSlot}`]?.available) ?? candidates[0];

  function equipTarget(id: string) {
    const compatible = slots.filter(slot => commands[`${id}/${slot}`]);
    return compatible.find(slot => !occupiedBy(slot)) ?? compatible[0];
  }

  function comparison(id: string) {
    const slot = equipTarget(id);
    const main = slot && occupiedBy(slot);
    const current = main && equipment[main];
    return current ? items.get(current) : undefined;
  }

  async function equip(id: string, slot = equipTarget(id)) {
    if (!slot) return;
    const key = `${id}/${slot}`;
    if (previews[key]?.available && await runCommand(commands[key]!)) select({ slot });
  }

  async function unequip(slot: EquipmentSlot) {
    const id = equipment[slot];
    if (id && previews[slot]?.available && await runCommand(commands[slot]!)) {
      select({ itemId: id });
      setCategory('general');
      const updated = gameStoreActions.read().inventory;
      const index = bagEntries(updated?.bank ?? {}, 'general').findIndex(([itemId]) => itemId === id);
      setPage(Math.floor(Math.max(index, 0) / pageSize));
    }
  }

  function renderSlot(slot: EquipmentSlot) {
    const mainSlot = occupiedBy(slot);
    const id = mainSlot && equipment[mainSlot];
    const Icon = id ? itemIcon(items.get(id)!) : slotIcons[slot];
    const label = `${t(slot)} · ${id ? entityName(id) : t('emptySlot')}`;
    return (
      <SlotButton
        key={slot}
        tooltip={tooltipFor(slot)}
        label={label}
        item={id ? items.get(id) : undefined}
        selected={selectedSlot === slot}
        select={() => select({ slot })}
        activate={() => {
          if (mainSlot) void unequip(mainSlot);
        }}
      >
        <Icon aria-hidden size={20} weight="duotone" />
      </SlotButton>
    );
  }

  const equippedItems = Object.values(equipment);
  return (
    <section className="mx-auto max-w-96 space-y-3">
      <div className="grid grid-cols-2 divide-x divide-separator">
        {[leftSlots, rightSlots].map((group, index) => (
          <section key={index} className="first:pr-3 last:pl-3">
            <h3 className="mb-1 text-xs font-medium text-muted"
              title={t('inventoryHint', { count: slots.filter(occupiedBy).length, total: slots.length })}>
              {t(index ? 'jewelry' : 'equippedSlots')}
            </h3>
            <div className="grid grid-cols-3 gap-1">
              {group.map((slot, i) => slot ? renderSlot(slot) : <span aria-hidden key={i} />)}
            </div>
          </section>
        ))}
      </div>
      <div className="flex flex-wrap gap-1 empty:hidden">
        {[...armorSets.values()].map((set) => {
          const count = set.requiredItemIds.filter((id) => equippedItems.includes(id)).length;
          return (
            count > 0 && (
              <Chip
                key={set.id}
                color={count === set.requiredItemIds.length ? 'success' : 'default'}
                variant="soft"
                size="sm"
              >
                {entityName(set.id)} {count}/{set.requiredItemIds.length}
              </Chip>
            )
          );
        })}
      </div>
      <Tabs
        variant="secondary"
        className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center"
        selectedKey={category}
        onSelectionChange={(key) => {
          setCategory(String(key));
          setPage(0);
          select(undefined);
        }}
      >
        <Tabs.ListContainer>
          <Tabs.List aria-label={t('inventory')}>
            {['general', 'quest'].map((id) => (
              <Tabs.Tab key={id} id={id}>
                {t(id)}
                <Tabs.Indicator />
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </Tabs.ListContainer>
        <div className="flex items-center justify-self-end gap-2 text-xs text-muted">
          <span title={t('bagCount', { count: entries.length })}>
            {t('bagPage', { count: visible.length, size: pageSize })}
          </span>
        </div>
        <Tabs.Panel id={category} className="col-span-2 space-y-3">
          <div className="grid grid-cols-7 gap-1">
            {visible.map(([id, count]) => {
              const candidate = items.get(id)!;
              const Icon = itemIcon(candidate);
              return (
                <SlotButton
                  key={id}
                  tooltip={tooltipFor(id)}
                  label={`${entityName(id)} ×${count}`}
                  selected={!!selection && 'itemId' in selection && selection.itemId === id}
                  item={candidate}
                  equipped={comparison(id)}
                  select={() => select({ itemId: id })}
                  activate={() => {
                    if (candidate.equipSlot) void equip(candidate.id);
                  }}
                >
                  <Icon aria-hidden size={20} weight="duotone" />
                  <span className="absolute right-0 bottom-0 max-w-full truncate rounded bg-overlay px-0.5 text-[10px] leading-3">
                    {count.toLocaleString()}
                  </span>
                </SlotButton>
              );
            })}
            {Array.from({ length: pageSize - visible.length }, (_, index) => (
              <span
                key={index}
                aria-hidden
                className="aspect-square rounded-xl bg-surface-secondary opacity-55"
              />
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-separator pt-3 text-xs">
            <div className="flex items-center gap-2">
              {lastPage > 0 && (
                <>
                  <Button
                    size="sm"
                    variant="tertiary"
                    isDisabled={!currentPage}
                    onPress={() => { select(undefined); setPage(currentPage - 1); }}
                  >
                    {t('prev')}
                  </Button>
                  <span>
                    {currentPage + 1}/{lastPage + 1}
                  </span>
                  <Button
                    size="sm"
                    variant="tertiary"
                    isDisabled={currentPage === lastPage}
                    onPress={() => { select(undefined); setPage(currentPage + 1); }}
                  >
                    {t('nextPage')}
                  </Button>
                </>
              )}
              <InventoryGold />
            </div>
            <div className="flex gap-1">
              <Button size="sm" variant="tertiary" onPress={() => gameStoreActions.openWindow('shop')}>
                {t('shop')}
              </Button>
              <Button size="sm" variant="secondary" onPress={() => {
                select(undefined);
                setSorted(true);
                setPage(0);
              }}>
                {t('sortBag')}
              </Button>
            </div>
          </div>
        </Tabs.Panel>
      </Tabs>
      {selection && (item || selectedSlot) && (
        <div ref={details} className="contents pointer-coarse:block pointer-coarse:space-y-2">
          {item && (
            <Surface variant="secondary" className="rounded-xl p-3">
              <ItemDetails item={item} equipped={owner ? undefined : comparison(item.id)} />
            </Surface>
          )}
          <div className="sticky bottom-0 flex pointer-coarse:static flex-wrap items-center justify-end gap-2 border-t border-separator bg-overlay py-2">
            <strong className="grow text-sm">{item ? entityName(item.id) : selectedSlot && t(selectedSlot)}</strong>
            {owner ? (
              <ActionButton preview={previews[owner]} variant="danger-soft" onPress={() => void unequip(owner)}>
                {t('unequip')}
              </ActionButton>
            ) : item && item.equipSlot ? (
              <ActionButton preview={previews[`${item.id}/${equipTarget(item.id)}`]} onPress={() => void equip(item.id)}>
                {t('equip')}
              </ActionButton>
            ) : item && item.category === 'consumable' ? (
              <Button size="sm" onPress={() => void runCommand({ type: 'USE_CONSUMABLE', itemId: item.id })}>
                {t('useOne')}
              </Button>
            ) : match ? (
              <ActionButton preview={previews[`${match}/${selectedSlot}`]} onPress={() => void equip(match, selectedSlot)}>
                {t('equip')} · {entityName(match)}
              </ActionButton>
            ) : (
              !item && (
                <Button size="sm" variant="secondary" onPress={() => gameStoreActions.openWindow('shop')}>
                  {t('bagShop')}
                </Button>
              )
            )}
            <CloseButton aria-label={t('dismissItem')} onPress={() => select(undefined)} />
          </div>
        </div>
      )}
    </section>
  );
}
