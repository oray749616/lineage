import { useMemo, useState } from 'react';
import type { PreviewCommand } from '@lineage/engine';
import { ActionButton } from '../components/ActionButton';
import { Button, Chip, Surface, Tabs } from '@heroui/react';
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
import { PageHeading } from '../components/PageLayout';
import { Paperdoll } from '../components/Paperdoll';
import { SmoothProgressBar } from '../components/SmoothProgressBar';
import { equippedOwner, getCoreGameData } from '../data/game-data';
import { useGameLocale } from '../i18n';
import { runCommand, useActionPreviews } from '../runtime/ui-actions';
import { gameStoreActions, useGameStore, useGameStoreShallow } from '../store/game-store';

const leftSlots = ['helmet', 'chest', 'legs', 'gloves', 'boots'] as const;
const rightSlots = ['earring1', 'earring2', 'necklace', 'ring1', 'ring2'] as const;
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
const pageSize = 40;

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

function DollStats() {
  const { t } = useGameLocale();
  const stats = useGameStoreShallow((s) => [
    s.ui?.derivedStats.pAtk,
    s.ui?.derivedStats.pDef,
    s.ui?.derivedStats.mDef,
  ]);
  return (
    <dl className="grid grid-cols-3 divide-x divide-separator rounded-xl bg-surface-secondary py-2 text-center">
      {['shortPAtk', 'shortPDef', 'shortMDef'].map((key, i) => (
        <div key={key}>
          <dt className="text-xs text-muted">{t(key)}</dt>
          <dd className="text-sm font-semibold">{Math.round(stats[i] ?? 0)}</dd>
        </div>
      ))}
    </dl>
  );
}

function InventoryGold() {
  const gold = useGameStore((s) => s.ui?.gold ?? 0);
  return (
    <span className="flex items-center gap-1.5">
      <CoinsIcon aria-hidden className="text-warning" />
      {gold.toLocaleString()} Adena
    </span>
  );
}

function SlotButton({
  label,
  selected,
  filled,
  select,
  activate,
  children,
}: {
  label: string;
  selected: boolean;
  filled: boolean;
  select: () => void;
  activate?: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={selected}
      onClick={select}
      onDoubleClick={activate}
      className={`relative grid aspect-square w-full place-items-center rounded-xl border hover:border-muted
      ${selected ? 'border-accent bg-accent-soft text-accent' : filled ? 'border-border bg-surface' : 'border-transparent bg-surface-secondary text-muted'}`}
    >
      {children}
    </button>
  );
}

export function InventoryPage() {
  const { t, entityName, entityDesc } = useGameLocale();
  const inventory = useGameStore((s) => s.inventory);
  const [name, jobId, level] = useGameStoreShallow(
    (s) => [s.characterName, s.ui?.activeJobId, s.ui?.characterLevel] as const,
  );
  const { items, armorSets } = getCoreGameData().registry;
  const [selection, select] = useState<Selection>({ slot: 'weapon' });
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
  const selectedSlot = 'slot' in selection ? selection.slot : undefined;
  const owner = selectedSlot && occupiedBy(selectedSlot);
  const itemId =
    'itemId' in selection && bank[selection.itemId] ? selection.itemId : owner && equipment[owner];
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
        label={label}
        filled={!!id}
        selected={selectedSlot === slot}
        select={() => select({ slot })}
        activate={() => {
          if (mainSlot) void unequip(mainSlot);
        }}
      >
        <Icon aria-hidden size={24} weight="duotone" />
      </SlotButton>
    );
  }

  const DetailIcon = item ? itemIcon(item) : selectedSlot ? slotIcons[selectedSlot] : PackageIcon;
  const equippedItems = Object.values(equipment);
  return (
    <section className="space-y-5">
      <PageHeading
        title={t('inventoryFull')}
        description={t('inventoryHint', { count: slots.filter(occupiedBy).length, total: slots.length })}
      >
        <div className="flex flex-wrap items-center gap-2">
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
          <Button size="sm" variant="secondary" onPress={() => gameStoreActions.setActiveNav('shop')}>
            {t('bagShop')}
          </Button>
        </div>
      </PageHeading>
      <div className="grid items-start gap-8 md:grid-cols-[320px_minmax(0,1fr)] md:gap-y-4">
        <div className="space-y-3 md:row-start-2">
          <div className="grid grid-cols-[56px_minmax(0,1fr)_56px] gap-3">
            <div className="space-y-2">{leftSlots.map(renderSlot)}</div>
            <Surface
              variant="secondary"
              className="flex min-w-0 flex-col items-center justify-between overflow-hidden rounded-2xl px-2 py-4 text-center"
            >
              <span className="text-xs text-muted">{jobId && entityName(jobId)}</span>
              <Paperdoll />
              <span className="max-w-full truncate text-xs font-medium">
                Lv.{level} · {name}
              </span>
            </Surface>
            <div className="space-y-2">{rightSlots.map(renderSlot)}</div>
          </div>
          <div className="grid grid-cols-[56px_minmax(0,1fr)_56px] items-center gap-3">
            {renderSlot('weapon')}
            <DollStats />
            {renderSlot('shield')}
          </div>
        </div>
        <Tabs
          variant="secondary"
          className="grid grid-cols-[auto_1fr] items-center md:col-start-2 md:row-span-2 md:row-start-1 md:grid-rows-subgrid md:gap-y-4 md:self-stretch"
          selectedKey={category}
          onSelectionChange={(key) => {
            setCategory(String(key));
            setPage(0);
            select({ slot: 'weapon' });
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
            <span>
              {visible.length} / {pageSize}
            </span>
            <Button
              size="sm"
              variant="tertiary"
              onPress={() => {
                setSorted(true);
                setPage(0);
              }}
            >
              {t('sortBag')}
            </Button>
          </div>
          <Tabs.Panel id={category} className="col-span-2 space-y-3 md:mt-0 md:self-start md:pt-0">
            <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-8">
              {visible.map(([id, count]) => {
                const candidate = items.get(id)!;
                const Icon = itemIcon(candidate);
                return (
                  <SlotButton
                    key={id}
                    label={`${entityName(id)} ×${count}`}
                    selected={'itemId' in selection && selection.itemId === id}
                    filled
                    select={() => select({ itemId: id })}
                    activate={() => {
                      if (candidate.equipSlot) void equip(candidate.id);
                    }}
                  >
                    <Icon aria-hidden size={22} weight="duotone" />
                    <span className="absolute right-1 bottom-0.5 max-w-full truncate rounded bg-overlay px-1 text-xs">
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
              <InventoryGold />
              <div className="flex items-center gap-2">
                {lastPage > 0 && (
                  <>
                    <Button
                      size="sm"
                      variant="tertiary"
                      isDisabled={!currentPage}
                      onPress={() => setPage(currentPage - 1)}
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
                      onPress={() => setPage(currentPage + 1)}
                    >
                      {t('nextPage')}
                    </Button>
                  </>
                )}
                <SmoothProgressBar
                  className="w-16"
                  size="sm"
                  label={t('pageOccupancy')}
                  value={visible.length / pageSize}
                />
                <span title={t('pageOccupancy')}>{((visible.length / pageSize) * 100).toFixed(1)}%</span>
              </div>
            </div>
          </Tabs.Panel>
        </Tabs>
      </div>
      <Surface
        variant="secondary"
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4"
      >
        <div className="flex min-w-0 items-center gap-3">
          <DetailIcon aria-hidden size={28} className="shrink-0 text-accent" />
          <div>
            <h2 className="text-sm font-semibold">
              {item
                ? entityName(item.id)
                : selectedSlot
                  ? `${t(selectedSlot)} · ${t('emptySlot')}`
                  : t('selectItem')}
            </h2>
            <p className="text-xs text-muted">
              {item
                ? [item.grade, selectedSlot && t(selectedSlot), entityDesc(item.id)]
                    .filter(Boolean)
                    .join(' · ')
                : t('emptySlotHint')}
            </p>
            {item &&
              item.modifiers?.map((mod, index) => (
                <span key={index} className="mr-2 text-xs">
                  {t(mod.stat, { defaultValue: mod.stat })}{' '}
                  {mod.op === 'mult' ? '×' : mod.value >= 0 ? '+' : ''}
                  {mod.op === 'addPct' || (mod.op === 'flat' && mod.stat === 'pCritRate')
                    ? `${(mod.value * 100).toLocaleString()}%`
                    : mod.value}
                </span>
              ))}
          </div>
        </div>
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
            <Button size="sm" variant="secondary" onPress={() => gameStoreActions.setActiveNav('shop')}>
              {t('bagShop')}
            </Button>
          )
        )}
      </Surface>
    </section>
  );
}
