import { useState } from 'react';
import { Button, Surface, Switch, Tabs } from '@heroui/react';
import { HammerIcon, ShieldChevronIcon, SkullIcon, StorefrontIcon, SwordIcon, TreeIcon } from '@phosphor-icons/react';
import { PageHeading } from '../components/PageLayout';
import { SmoothProgressBar } from '../components/SmoothProgressBar';
import { ResourceMeter } from '../components/StatusDetails';
import { getCoreGameData } from '../data/game-data';
import { useGameLocale } from '../i18n';
import { runCommand } from '../runtime/ui-actions';
import { windowKeys } from '../store/windows';
import { gameStoreActions, useGameStore, useGameStoreShallow } from '../store/game-store';

function AttackMeter({ enemy = false }: { enemy?: boolean }) {
  const { t } = useGameLocale();
  const [fraction, cycleTick] = useGameStoreShallow(({ attackBeats }) => {
    const beat = attackBeats[enemy ? 'monster' : 'player'];
    return [beat?.fraction ?? 0, beat?.cycleTick ?? null] as const;
  });
  const label = t(enemy ? 'enemyAttack' : 'playerAttack');
  return (
    <div>
      <div className="mb-1.5 flex justify-between text-xs">
        <span className="text-muted">{label}</span>
        {Math.round(fraction * 100)}%
      </div>
      <SmoothProgressBar
        label={label}
        value={fraction}
        cycleTick={cycleTick}
        size="sm"
        variant={enemy ? 'amber' : 'primary'}
      />
    </div>
  );
}

function CombatPreferences() {
  const { t, entityName } = useGameLocale();
  const prefs = useGameStore((s) => s.character?.combatPreferences);
  const inventory = useGameStore((s) => s.inventory);
  if (!prefs || !inventory) return null;
  const { usableSoulshotIds, hpPotionIds, bank } = inventory;
  const shot = prefs.autoSoulshotId ?? usableSoulshotIds[0];
  const potion = prefs.autoHpPotionId ?? hpPotionIds[0];
  return (
    <div className="flex flex-wrap gap-4">
      <Switch
        size="sm"
        isSelected={!!prefs.autoSoulshotId}
        isDisabled={!shot}
        onChange={(on) =>
          void runCommand({
            type: 'SET_AUTO_SHOTS',
            soulshotItemId: on && shot ? shot : null,
            spiritshotItemId: prefs.autoSpiritshotId,
          })
        }
      >
        <Switch.Content className="whitespace-normal">
          <Switch.Control>
            <Switch.Thumb />
          </Switch.Control>
          {t('autoShots')}
          {shot && ` · ${entityName(shot)} ×${bank[shot] ?? 0}`}
          {shot && !usableSoulshotIds.includes(shot) && ` · ${t('shotUnavailable')}`}
          {!shot && ` · ${t('shotRequired')}`}
        </Switch.Content>
      </Switch>
      <Switch
        size="sm"
        isSelected={!!prefs.autoHpPotionId}
        isDisabled={!potion}
        onChange={(on) =>
          void runCommand({
            type: 'SET_AUTO_HP_POTION',
            itemId: on && potion ? potion : null,
            thresholdPct: prefs.autoHpThresholdPct,
          })
        }
      >
        <Switch.Content className="whitespace-normal">
          <Switch.Control>
            <Switch.Thumb />
          </Switch.Control>
          {t('autoPotion', { percent: Math.round(prefs.autoHpThresholdPct * 100) })}
        </Switch.Content>
      </Switch>
    </div>
  );
}

// Preserve existing entrances until town services are available in the scene.
const services = [['gathering', TreeIcon], ['crafting', HammerIcon], ['shop', StorefrontIcon]] as const;

export function ActivityWindow() {
  const { t } = useGameLocale();
  const windows = useGameStore(s => s.windows);
  return (
    <div className="space-y-5">
      <nav aria-label={t('world')} className="grid grid-cols-3 gap-2">
        {services.map(([id, Icon]) => (
          <Button
            id={`launch-${id}`}
            key={id}
            size="sm"
            className="w-full min-w-0"
            aria-keyshortcuts={windowKeys[id]}
            variant={windows.includes(id) ? 'primary' : 'secondary'}
            onPress={() => gameStoreActions.openWindow(id)}
          >
            <Icon aria-hidden />
            {t(id)}
          </Button>
        ))}
      </nav>
      <CombatPage />
    </div>
  );
}

function CombatPage() {
  const { t, entityName } = useGameLocale();
  const { monsters, dropTables } = getCoreGameData().registry;
  const currentId = useGameStore((s) => s.ui?.combat.monsterId);
  const current = currentId && monsters.get(currentId);
  const zones = [...new Set([...monsters.values()].map((m) => m.zoneId))];
  const [zone, setZone] = useState(() => (current && current.zoneId) || zones[0]!);
  const list = [...monsters.values()].filter((m) => m.zoneId === zone);
  const [name, job, level] = useGameStoreShallow(
    (s) => [s.characterName, s.ui?.activeJobId, s.ui?.characterLevel] as const,
  );
  return (
    <Tabs
      variant="secondary"
      selectedKey={zone}
      onSelectionChange={(id) => setZone(String(id))}
      className="grid min-w-0 grid-cols-1 items-center gap-6 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] sm:gap-y-8"
    >
      <PageHeading title={t('combatFull')} description={entityName(zone)} />
      <Tabs.ListContainer>
        <Tabs.List aria-label={t('region')}>
          {zones.map((id) => (
            <Tabs.Tab key={id} id={id} className="whitespace-nowrap">
              {entityName(id)}
              <Tabs.Indicator />
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </Tabs.ListContainer>
      <Surface variant="secondary" className="col-span-full space-y-6 rounded-3xl p-5 sm:p-6">
        <div className="grid items-center gap-4 sm:grid-cols-[1fr_auto_1fr]">
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <ShieldChevronIcon aria-hidden size={28} className="text-accent" />
              <div>
                <h2 className="font-semibold">{name}</h2>
                <p className="text-xs text-muted">
                  Lv.{level} · {job && entityName(job)}
                </p>
              </div>
            </div>
            <ResourceMeter kind="hp" />
            <AttackMeter key={currentId} />
          </div>
          <SwordIcon aria-hidden size={22} className="mx-auto text-muted" />
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <SkullIcon aria-hidden size={28} className="text-danger" />
              <div>
                <h2 className="font-semibold">{current ? entityName(current.id) : t('noTarget')}</h2>
                <p className="text-xs text-muted">
                  {current ? `Lv.${current.combatLevel} · ${entityName(current.zoneId)}` : t('chooseTarget')}
                </p>
              </div>
            </div>
            <ResourceMeter kind="monsterHp" />
            <AttackMeter key={currentId} enemy />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-separator pt-4">
          <CombatPreferences />
          {current && (
            <Button size="sm" variant="secondary" onPress={() => void runCommand({ type: 'STOP_ACTION' })}>
              {t('stopCombat')}
            </Button>
          )}
        </div>
      </Surface>
      <Tabs.Panel id={zone} className="col-span-full">
        <h2 className="text-sm font-semibold">{t('monsterList')}</h2>
        <ul className="divide-y divide-separator">
          {list.map((monster) => {
            const drops = dropTables
              .get(monster.dropTableId)
              ?.entries.flatMap((e) => (e.itemId ? [entityName(e.itemId)] : []));
            return (
              <li key={monster.id}>
                <button
                  type="button"
                  className="flex w-full flex-wrap items-center justify-between gap-3 rounded-xl px-2 py-4 text-left hover:bg-surface-secondary"
                  aria-pressed={currentId === monster.id}
                  onClick={() => void runCommand({ type: 'START_COMBAT', monsterId: monster.id })}
                >
                  <span>
                    <span className="block text-sm font-medium">{entityName(monster.id)}</span>
                    <span className="text-xs text-muted">
                      Lv.{monster.combatLevel} · {drops?.join('、')}
                    </span>
                  </span>
                  <span className="flex gap-4 text-xs text-muted">
                    <span>XP {monster.xpReward}</span>
                    <span>
                      {t('gold')} {monster.goldRange.join('–')}
                    </span>
                    {t(currentId === monster.id ? 'currentTarget' : 'hunt')}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </Tabs.Panel>
    </Tabs>
  );
}
