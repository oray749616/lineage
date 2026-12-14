import { Button, Chip, Separator } from '@heroui/react';
import { Attributes } from '../components/CharacterStatus';
import { EquipmentSlotSchema } from '@lineage/game-data';
import { ActivityProgress, activityTarget } from '../components/ActivityProgress';
import { StatusDetails } from '../components/StatusDetails';
import { QuestTracker } from '../components/QuestTracker';
import { equippedOwner, getCoreGameData } from '../data/game-data';
import { useGameLocale } from '../i18n';
import { runCommand } from '../runtime/ui-actions';
import { gameStoreActions, useGameStore, useGameStoreShallow } from '../store/game-store';

function ActivityHeader() {
  const { t, entityName, entityDesc } = useGameLocale();
  const kind = useGameStore((s) => s.ui?.activeActivity?.kind);
  const target = useGameStore(activityTarget);
  const zone = target && kind === 'combat' && getCoreGameData().registry.monsters.get(target)?.zoneId;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Chip size="sm" color={kind ? 'accent' : 'default'} variant="soft">
            {t(kind ?? 'idle')}
          </Chip>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
            {zone && `${entityName(zone)} · `}
            {target ? entityName(target) : t('islandIdleHint')}
          </h1>
          <p className="mt-1.5 text-sm text-muted">{target ? entityDesc(target) : t('idleNote')}</p>
        </div>
        <div className="flex gap-2">
          {kind && (
            <Button size="sm" variant="secondary" onPress={() => void runCommand({ type: 'STOP_ACTION' })}>
              {t('stop')}
            </Button>
          )}
          <Button size="sm" onPress={() => gameStoreActions.openWindow(kind ?? 'combat')}>
            {t(kind ? 'details' : 'chooseTarget')}
          </Button>
        </div>
      </div>
      <ActivityProgress />
    </div>
  );
}

function Metrics() {
  const { t } = useGameLocale();
  const fields = ['gold', 'xp', 'sp', 'activeQuestCount'] as const;
  const values = useGameStoreShallow((s) => [s.ui?.gold, s.ui?.classXp, s.ui?.sp, s.ui?.activeQuestCount]);
  return (
    <dl className="grid grid-cols-2 gap-y-5 sm:grid-cols-4 sm:divide-x sm:divide-separator">
      {fields.map((field, index) => (
        <div key={field} className="sm:px-5 sm:first:pl-0">
          <dt className="text-xs text-muted">
            {t(field)} {['Adena', 'XP', 'SP'][index]}
          </dt>
          <dd className="mt-1.5 text-2xl font-semibold">{values[index]?.toLocaleString() ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

function AdventureSnapshot() {
  const { t, entityName } = useGameLocale();
  const inventory = useGameStore((s) => s.inventory);
  const loot = useGameStore((s) => s.recentEvents.findLast((e) => e.type === 'ITEM_ADDED'));
  return (
    <div>
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">{t('adventureSnapshot')}</h2>
        <Button size="sm" variant="tertiary" onPress={() => gameStoreActions.openWindow('quests')}>
          {t('allQuests')}
        </Button>
      </div>
      <div className="divide-y divide-separator text-sm">
        <div className="py-3">
          <QuestTracker />
        </div>
        {[
          [
            'equippedSlots',
            `${EquipmentSlotSchema.options.filter((slot) => inventory && equippedOwner(inventory.equipment, slot)).length} / ${EquipmentSlotSchema.options.length}`,
          ],
          ['bankKinds', Object.keys(inventory?.bank ?? {}).length],
        ].map(([key, value]) => (
          <button
            key={key}
            type="button"
            className="flex w-full justify-between py-3"
            onClick={() => gameStoreActions.openWindow('inventory')}
          >
            <span className="text-muted">{t(String(key))}</span>
            {value}
          </button>
        ))}
        <div className="flex justify-between py-3">
          <span className="text-muted">{t('recentItems')}</span>
          {loot?.type === 'ITEM_ADDED' ? `${entityName(loot.itemId)} ×${loot.quantity}` : '—'}
        </div>
      </div>
    </div>
  );
}

export function OverviewPage() {
  return (
    <section className="space-y-9">
      <ActivityHeader />
      <StatusDetails />
      <Separator />
      <Metrics />
      <Separator />
      <div className="grid gap-8 md:grid-cols-[7fr_5fr] md:gap-10">
        <Attributes />
        <AdventureSnapshot />
      </div>
    </section>
  );
}
