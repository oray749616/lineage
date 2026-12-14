import type { Item } from '@lineage/game-data';
import { getCoreGameData } from '../data/game-data';
import { compareItems, modifierValue } from '../data/item-details';
import { useGameLocale } from '../i18n';

function Bonuses({ modifiers }: { modifiers: Item['modifiers'] }) {
  const { t } = useGameLocale();
  return modifiers?.map((mod, index) => (
    <span className="mr-2 inline-block" key={index}>{t(mod.stat)} {modifierValue(mod)}</span>
  ));
}

export function ItemDetails({ item, equipped }: { item: Item; equipped?: Item }) {
  const { t, entityName, entityDesc } = useGameLocale();
  const set = item.armorSetId && getCoreGameData().registry.armorSets.get(item.armorSetId);
  const kind = item.armorType ?? item.category;
  const slot = item.equipSlot;
  return (
    <div className="min-w-0 grow space-y-1.5 text-xs leading-5">
      <div className="flex items-baseline justify-between gap-2">
        <strong className="text-sm">{entityName(item.id)}</strong>
        <span>{item.grade ?? t('noGrade')}</span>
      </div>
      <p className="text-muted">{t(kind)}{slot && slot !== kind && ' · ' + t(slot)}</p>
      <p>{entityDesc(item.id)}</p>
      {equipped ? (
        <div className="border-t border-separator pt-1">
          <p className="text-muted">{t('itemComparison', { name: entityName(equipped.id) })}</p>
          {compareItems(item, equipped).map((row, i) => (
            <div key={i} className="flex justify-between gap-2">
              <span>{t(row.stat)} {row.previous} → {row.current}</span>
              <strong className={row.delta > 0 ? 'text-success' : row.delta < 0 ? 'text-danger' : ''}>
                {row.difference}
              </strong>
            </div>
          ))}
        </div>
      ) : <Bonuses modifiers={item.modifiers} />}
      {set && (
        <div className="border-t border-separator pt-1">
          <p className="text-muted">{entityName(set.id)} · {t('setEffect', { count: set.requiredItemIds.length })}</p>
          <Bonuses modifiers={set.setModifiers} />
          {set.optionalShieldId && (
            <p>{t('setShield', { name: entityName(set.optionalShieldId) })} <Bonuses modifiers={set.shieldModifiers} /></p>
          )}
        </div>
      )}
      <p className="text-muted">{t('unitPrice', { price: item.sellPrice })}</p>
    </div>
  );
}
