import { Button, Chip, Separator, Tooltip } from '@heroui/react';
import { WarningCircleIcon } from '@phosphor-icons/react';
import { EquipmentSlotSchema, PrimaryStatSchema } from '@lineage/game-data';
import { ActivityProgress, activityTarget } from '../components/ActivityProgress';
import { SmoothProgressBar } from '../components/SmoothProgressBar';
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
          <Button size="sm" onPress={() => gameStoreActions.setActiveNav(kind ?? 'combat')}>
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

function Attributes() {
  const { t } = useGameLocale();
  const stats = useGameStoreShallow((s) => s.ui?.primaryStats);
  const derived = useGameStoreShallow((s) => s.ui?.derivedStats);
  return (
    <div className="min-w-0">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">{t('primary')}</h2>
        <Button size="sm" variant="tertiary" onPress={() => gameStoreActions.setActiveNav('character')}>
          {t('careerPath')} →
        </Button>
      </div>
      <dl className="grid grid-cols-2 gap-x-6">
        {PrimaryStatSchema.options.map((stat) => (
          <div key={stat} className="flex justify-between border-b border-separator py-3 text-sm">
            <dt className="flex items-center gap-1 text-muted">
              {t(`stat.${stat}`)} {t(stat)}
              <Tooltip delay={200}>
                <Tooltip.Trigger
                  aria-label={t('statInfo', { stat: t(`stat.${stat}`) })}
                  className="inline-flex cursor-default rounded-sm"
                >
                  <WarningCircleIcon aria-hidden size={14} />
                </Tooltip.Trigger>
                <Tooltip.Content showArrow className="max-w-64">
                  <Tooltip.Arrow />
                  {t(`statEffect.${stat}`)}
                </Tooltip.Content>
              </Tooltip>
            </dt>
            <dd>{stats?.[stat] ?? '—'}</dd>
          </div>
        ))}
      </dl>
      <h2 className="mt-6 text-sm font-semibold">{t('derived')}</h2>
      <dl className="grid grid-cols-2 gap-x-6">
        {(['pAtk', 'mAtk', 'pDef', 'mDef', 'atkSpd', 'castSpd'] as const).map((stat) => (
          <div key={stat} className="flex justify-between border-b border-separator py-3 text-sm">
            <dt className="text-muted">{t(stat)}</dt>
            <dd>{derived?.[stat].toLocaleString(undefined, { maximumFractionDigits: 1 })}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function AdventureSnapshot() {
  const { t, entityName } = useGameLocale();
  const inventory = useGameStore((s) => s.inventory);
  const active = useGameStore((s) => s.quests?.active);
  const loot = useGameStore((s) => s.recentEvents.findLast((e) => e.type === 'ITEM_ADDED'));
  const firstQuest = Object.values(active ?? {})[0];
  const goal = firstQuest && getCoreGameData().registry.quests.get(firstQuest.questId)?.objectives[0];
  return (
    <div>
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">{t('adventureSnapshot')}</h2>
        <Button size="sm" variant="tertiary" onPress={() => gameStoreActions.setActiveNav('quests')}>
          {t('allQuests')}
        </Button>
      </div>
      <div className="divide-y divide-separator text-sm">
        <div className="space-y-2 py-3">
          {firstQuest && goal ? (
            <>
              <div className="flex justify-between">
                {entityName(firstQuest.questId)}{' '}
                <span>
                  {firstQuest.progress[0]} / {goal.qty}
                </span>
              </div>
              <SmoothProgressBar
                label={entityName(firstQuest.questId)}
                size="sm"
                value={(firstQuest.progress[0] ?? 0) / goal.qty}
              />
            </>
          ) : (
            <p className="text-muted">{t('noQuests')}</p>
          )}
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
            onClick={() => gameStoreActions.setActiveNav('inventory')}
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
