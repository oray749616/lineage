import { useMemo } from 'react';
import type { PreviewCommand } from '@lineage/engine';
import { ActionButton } from '../components/ActionButton';
import { Button, Chip } from '@heroui/react';
import { ActionRow, PageHeading } from '../components/PageLayout';
import { activityTarget } from '../components/ActivityProgress';
import { getCoreGameData } from '../data/game-data';
import { useGameLocale } from '../i18n';
import { runCommand, useActionPreviews } from '../runtime/ui-actions';
import { useGameStore } from '../store/game-store';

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
