import { useMemo } from 'react';
import type { PreviewCommand } from '@lineage/engine';
import { ActionButton } from '../components/ActionButton';
import { Button, Chip } from '@heroui/react';
import { ActionRow, PageHeading } from '../components/PageLayout';
import { activityTarget } from '../components/ActivityProgress';
import { SmoothProgressBar } from '../components/SmoothProgressBar';
import { getCoreGameData } from '../data/game-data';
import { useGameLocale } from '../i18n';
import { runCommand, useActionPreviews } from '../runtime/ui-actions';
import { gameStoreActions, useGameStore } from '../store/game-store';

export function ProductionPage({ kind }: { kind: 'gathering' | 'crafting' }) {
  const { t, entityName, skillName } = useGameLocale();
  const current = useGameStore(activityTarget);
  const { gatheringActions, craftingRecipes } = getCoreGameData().registry;
  const rows = useMemo(() => kind === 'gathering' ? [...gatheringActions.values()] : [...craftingRecipes.values()],
    [kind, gatheringActions, craftingRecipes]);
  const commands = useMemo(() => Object.fromEntries(rows.map(row => {
    const command: PreviewCommand = kind === 'gathering'
      ? { type: 'START_GATHERING', actionId: row.id }
      : { type: 'START_CRAFTING', recipeId: row.id };
    return [row.id, command];
  })), [rows, kind]);
  const previews = useActionPreviews(commands);
  return (
    <section className="space-y-6">
      <PageHeading title={t(`${kind}Full`)} description={t(`about.${kind}`)} />
      <ul className="divide-y divide-separator border-y border-separator">
        {rows.map((row) => {
          const costs =
            'inputs' in row ? row.inputs.map((input) => `${entityName(input.itemId)} ×${input.qty}`) : [];
          if ('goldCost' in row && row.goldCost) costs.push(`${t('gold')} ×${row.goldCost}`);
          const info = [
            `${skillName(row.skillId)} Lv.${row.requiredLevel}`,
            'zoneId' in row && row.zoneId && entityName(row.zoneId),
            `${row.baseIntervalMs / 1000}s`,
            costs.length > 0 && t('materials', { list: costs.join('、') }),
            `${entityName(row.outputItemId)} ×${row.outputQty}`,
          ]
            .filter(Boolean)
            .join(' · ');
          return (
            <ActionRow key={row.id} title={entityName(row.id)} description={info}>
              {row.id === current ? (
                <Button size="sm" variant="secondary" onPress={() => void runCommand({ type: 'STOP_ACTION' })}>
                  {t('stop')}
                </Button>
              ) : (
                <ActionButton preview={previews[row.id]} variant="outline" onPress={() => void runCommand(commands[row.id]!)}>
                  {t('start')}
                </ActionButton>
              )}
            </ActionRow>
          );
        })}
      </ul>
    </section>
  );
}

export function ShopPage() {
  const { t, entityName, entityDesc } = useGameLocale();
  const gold = useGameStore((s) => s.ui?.gold ?? 0);
  const { shops } = getCoreGameData().registry;
  const commands = useMemo(() => Object.fromEntries([...shops.values()].flatMap(shop =>
    shop.listings.map(({ itemId }) => [
      `${shop.id}/${itemId}`,
      { type: 'BUY_ITEM', shopId: shop.id, itemId, quantity: 1 } satisfies PreviewCommand,
    ]))), [shops]);
  const previews = useActionPreviews(commands);
  return (
    <section className="space-y-6">
      <PageHeading title={t('shopFull')}>
        <Chip size="sm" variant="soft">
          {t('gold')} {gold.toLocaleString()}
        </Chip>
      </PageHeading>
      {[...shops.values()].map((shop) => (
        <section key={shop.id}>
          <h2 className="mb-2 text-sm font-semibold">{entityName(shop.id)}</h2>
          <ul className="divide-y divide-separator border-y border-separator">
            {shop.listings.map((listing) => (
              <ActionRow
                key={listing.itemId}
                title={`${entityName(listing.itemId)} ×${listing.bundleQty}`}
                description={entityDesc(listing.itemId)}
              >
                <ActionButton
                  preview={previews[`${shop.id}/${listing.itemId}`]}
                  variant="secondary"
                  aria-label={t('buyListing', { name: entityName(listing.itemId), price: listing.buyPrice })}
                  onPress={() => void runCommand(commands[`${shop.id}/${listing.itemId}`]!)}
                >
                  {listing.buyPrice.toLocaleString()} {t('gold')}
                </ActionButton>
              </ActionRow>
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}

export function QuestsPage() {
  const { t, entityName, entityDesc, objectiveText } = useGameLocale();
  const trackedId = useGameStore(s => s.trackedQuestId);
  const quests = useGameStore((s) => s.quests);
  const { registry } = getCoreGameData();
  const commands = useMemo(() => Object.fromEntries([...registry.quests.keys()].map(questId => [
    questId,
    { type: quests?.active[questId] ? 'TURN_IN_QUEST' : 'ACCEPT_QUEST', questId } satisfies PreviewCommand,
  ])), [registry, quests]);
  const previews = useActionPreviews(commands);
  return (
    <section className="space-y-6">
      <PageHeading title={t('questsFull')} description={t('about.quests')} />
      <ul className="divide-y divide-separator border-y border-separator">
        {[...registry.quests.values()]
          .sort((a, b) => Number(!!quests?.active[b.id]) - Number(!!quests?.active[a.id]))
          .map((quest) => {
            const active = quests?.active[quest.id];
            const preview = previews[quest.id];
            return (
              <li key={quest.id} className="space-y-3 py-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-medium">{entityName(quest.id)}</h2>
                      {active && (trackedId === quest.id ? (
                        <Chip size="sm" color="accent" variant="soft">{t('trackingQuest')}</Chip>
                      ) : (
                        <Button size="sm" variant="tertiary" onPress={() => gameStoreActions.trackQuest(quest.id)}>
                          {t('trackQuest')}
                        </Button>
                      ))}
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      Lv.{quest.minLevel} · {entityDesc(quest.id)}
                    </p>
                  </div>
                  {preview && !preview.available && preview.reason === 'QUEST_ALREADY_COMPLETED' ? (
                    <span className="text-sm text-muted">{t('completed')}</span>
                  ) : (
                    <ActionButton
                      variant="secondary"
                      preview={preview}
                      onPress={() => void runCommand(commands[quest.id]!)}
                    >
                      {t(active ? 'turnIn' : 'acceptQuest')}
                    </ActionButton>
                  )}
                </div>
                {active &&
                  quest.objectives.map((goal, index) => {
                    const label = objectiveText(goal);
                    return (
                      <div key={goal.id} className="space-y-1.5">
                        <p className="flex justify-between text-xs text-muted">
                          {label}
                          <span>
                            {active.progress[index]} / {goal.qty}
                          </span>
                        </p>
                        <SmoothProgressBar
                          label={label}
                          value={(active.progress[index] ?? 0) / goal.qty}
                          size="sm"
                        />
                      </div>
                    );
                  })}
              </li>
            );
          })}
      </ul>
    </section>
  );
}
